import { describe, expect, it } from 'vitest';

import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import type { PlatformError } from '../../platform/capabilities/PlatformError';
import {
  PwaUpdateManager,
  type PwaAdapter,
  type PwaRegistrationCallbacks,
  type PwaSessionSource,
} from './PwaUpdateManager';

class FakePwaAdapter implements PwaAdapter {
  supported = true;
  callbacks: PwaRegistrationCallbacks | null = null;
  startCalls = 0;
  stopCalls = 0;
  updateCalls = 0;
  updateError: Error | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  start(callbacks: PwaRegistrationCallbacks): () => void {
    this.startCalls += 1;
    this.callbacks = callbacks;
    return () => {
      this.stopCalls += 1;
      this.callbacks = null;
    };
  }

  async updateNow(): Promise<void> {
    this.updateCalls += 1;
    if (this.updateError) {
      throw this.updateError;
    }
  }

  triggerNeedRefresh(): void {
    this.callbacks?.onNeedRefresh();
  }

  triggerOfflineReady(): void {
    this.callbacks?.onOfflineReady();
  }

  triggerRegisterError(error: Error): void {
    this.callbacks?.onRegisterError(error);
  }
}

function makeSession(status: WorkoutSession['status']): WorkoutSession {
  return {
    sessionId: 'sess-1',
    workoutPlanId: 'plan-1',
    protocolKind: 'custom',
    status,
    segmentIndex: status === 'idle' ? -1 : 0,
    startedAtWallMs: status === 'idle' ? null : 1_000,
    pausedAtWallMs: null,
    totalPausedMs: 0,
    segmentAnchorMonotonicMs: null,
    segmentElapsedAtAnchorMs: 0,
    currentSegmentDurationMs: 0,
    currentRemainingMs: 0,
    completedSegments: [],
    amrapProgress: null,
    processedEventIds: [],
  };
}

class FakeSessionSource implements PwaSessionSource {
  private session = makeSession('idle');
  private readonly listeners = new Set<(session: WorkoutSession) => void>();

  getSession(): WorkoutSession {
    return this.session;
  }

  addSessionStatusListener(listener: (session: WorkoutSession) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setStatus(status: WorkoutSession['status']): void {
    this.session = makeSession(status);
    for (const listener of [...this.listeners]) {
      listener(this.session);
    }
  }

  listenerCount(): number {
    return this.listeners.size;
  }
}

function setup() {
  const adapter = new FakePwaAdapter();
  const source = new FakeSessionSource();
  const errors: PlatformError[] = [];
  const events: string[] = [];
  const manager = new PwaUpdateManager({
    adapter,
    driver: source,
    onUpdateAvailable: (deferred) => events.push(`available:${deferred}`),
    onUpdateReadyAfterWorkout: () => events.push('ready-after-workout'),
    onOfflineReady: () => events.push('offline-ready'),
    onError: (error) => errors.push(error),
  });
  return { manager, adapter, source, errors, events };
}

describe('PwaUpdateManager', () => {
  it('不支持的浏览器保持禁用且不注册 Service Worker', async () => {
    const { manager, adapter } = setup();
    adapter.supported = false;
    manager.start();
    expect(manager.getState()).toMatchObject({
      supported: false,
      updateAvailable: false,
    });
    expect(adapter.startCalls).toBe(0);
    expect(await manager.applyUpdate()).toBe(false);
  });

  it('重复 start 幂等，offlineReady 与注册错误正确上报', () => {
    const { manager, adapter, errors, events } = setup();
    manager.start();
    manager.start();
    expect(adapter.startCalls).toBe(1);
    expect(manager.getState().supported).toBe(true);

    adapter.triggerOfflineReady();
    expect(manager.getState().offlineReady).toBe(true);
    expect(events).toContain('offline-ready');

    adapter.triggerRegisterError(new Error('SW registration failed'));
    expect(errors[0]?.code).toBe('PWA_REGISTER_FAILED');
  });

  it('空闲时发现更新可立即应用，应用后清除待更新状态', async () => {
    const { manager, adapter, events } = setup();
    manager.start();
    adapter.triggerNeedRefresh();
    expect(manager.getState()).toMatchObject({
      updateAvailable: true,
      deferredByActiveWorkout: false,
    });
    expect(events).toEqual(['available:false']);

    expect(await manager.applyUpdate()).toBe(true);
    expect(adapter.updateCalls).toBe(1);
    expect(manager.getState().updateAvailable).toBe(false);
    expect(await manager.applyUpdate()).toBe(false);
    expect(adapter.updateCalls).toBe(1);
  });

  it('训练进行中延迟激活，训练结束后提示用户更新', async () => {
    const { manager, adapter, source, events } = setup();
    manager.start();
    source.setStatus('running');
    adapter.triggerNeedRefresh();
    expect(manager.getState()).toMatchObject({
      updateAvailable: true,
      deferredByActiveWorkout: true,
    });
    expect(events).toEqual(['available:true']);
    expect(await manager.applyUpdate()).toBe(false);
    expect(adapter.updateCalls).toBe(0);

    source.setStatus('paused');
    expect(await manager.applyUpdate()).toBe(false);
    expect(adapter.updateCalls).toBe(0);

    source.setStatus('complete');
    expect(manager.getState().deferredByActiveWorkout).toBe(false);
    expect(events).toEqual(['available:true', 'ready-after-workout']);
    expect(await manager.applyUpdate()).toBe(true);
    expect(adapter.updateCalls).toBe(1);
  });

  it('updateNow 失败被报告且保留待更新状态', async () => {
    const { manager, adapter, errors } = setup();
    manager.start();
    adapter.triggerNeedRefresh();
    adapter.updateError = new Error('activation failed');

    expect(await manager.applyUpdate()).toBe(false);
    expect(errors[0]?.code).toBe('PWA_UPDATE_FAILED');
    expect(manager.getState().updateAvailable).toBe(true);
  });

  it('stop 取消适配器与状态订阅，后续状态变化不再触发提示', () => {
    const { manager, adapter, source } = setup();
    manager.start();
    expect(source.listenerCount()).toBe(1);
    manager.stop();
    expect(adapter.stopCalls).toBe(1);
    expect(source.listenerCount()).toBe(0);
  });

  it('启动后 attachDriver 可让更新在训练期间延迟、结束后可应用', async () => {
    const adapter = new FakePwaAdapter();
    const source = new FakeSessionSource();
    const manager = new PwaUpdateManager({ adapter });
    manager.start();
    source.setStatus('running');
    manager.attachDriver(source);
    adapter.triggerNeedRefresh();
    expect(manager.getState().deferredByActiveWorkout).toBe(true);
    expect(await manager.applyUpdate()).toBe(false);

    source.setStatus('paused');
    expect(await manager.applyUpdate()).toBe(false);

    source.setStatus('complete');
    expect(manager.getState().deferredByActiveWorkout).toBe(false);
    expect(await manager.applyUpdate()).toBe(true);
  });
});
