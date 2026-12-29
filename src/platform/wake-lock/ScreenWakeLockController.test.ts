import { describe, expect, it } from 'vitest';

import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import type { PlatformError } from '../capabilities/PlatformError';
import { ScreenWakeLockController, type WakeLockStatus } from './ScreenWakeLockController';
import type { WakeLockAdapter, WakeLockSentinelLike } from './WakeLockAdapter';

class FakeWakeLockSentinel implements WakeLockSentinelLike {
  released = false;
  releaseCalls = 0;
  private readonly listeners = new Set<() => void>();
  releaseError: Error | null = null;

  async release(): Promise<void> {
    this.releaseCalls += 1;
    if (this.releaseError) {
      throw this.releaseError;
    }
    this.released = true;
  }

  addEventListener(type: 'release', listener: () => void): void {
    if (type === 'release') {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: 'release', listener: () => void): void {
    if (type === 'release') {
      this.listeners.delete(listener);
    }
  }

  simulateSystemRelease(): void {
    this.released = true;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

class FakeWakeLockAdapter implements WakeLockAdapter {
  supported = true;
  requestCount = 0;
  failNext: Error | null = null;
  readonly sentinels: FakeWakeLockSentinel[] = [];
  manualPending = false;
  private pendingResolvers: Array<{
    resolve: (sentinel: FakeWakeLockSentinel) => void;
    reject: (error: Error) => void;
  }> = [];

  isSupported(): boolean {
    return this.supported;
  }

  request(): Promise<WakeLockSentinelLike> {
    this.requestCount += 1;
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      return Promise.reject(error);
    }
    const sentinel = new FakeWakeLockSentinel();
    this.sentinels.push(sentinel);
    if (!this.manualPending) {
      return Promise.resolve(sentinel);
    }
    return new Promise<WakeLockSentinelLike>((resolve, reject) => {
      this.pendingResolvers.push({ resolve, reject });
    });
  }

  resolveNextPending(): void {
    const pending = this.pendingResolvers.shift();
    const sentinel = this.sentinels.at(-1);
    if (pending && sentinel) {
      pending.resolve(sentinel);
    }
  }
}

function session(status: WorkoutSession['status']): WorkoutSession {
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

function setup() {
  const adapter = new FakeWakeLockAdapter();
  const errors: PlatformError[] = [];
  const statuses: WakeLockStatus[] = [];
  const controller = new ScreenWakeLockController({
    adapter,
    onError: (error) => errors.push(error),
    onStatusChange: (status) => statuses.push(status),
  });
  return { controller, adapter, errors, statuses };
}

describe('ScreenWakeLockController', () => {
  it('不支持的浏览器安全降级为 unsupported', async () => {
    const adapter = new FakeWakeLockAdapter();
    adapter.supported = false;
    const controller = new ScreenWakeLockController({ adapter });
    expect(controller.isSupported()).toBe(false);
    expect(controller.getStatus()).toBe('unsupported');
    await controller.syncWithSession(session('running'), true);
    expect(adapter.requestCount).toBe(0);
    expect(controller.getStatus()).toBe('unsupported');
  });

  it('仅 running 且页面可见时申请，暂停/完成/取消或隐藏时释放', async () => {
    const { controller, adapter } = setup();
    await controller.syncWithSession(session('idle'), true);
    expect(adapter.requestCount).toBe(0);

    await controller.syncWithSession(session('running'), true);
    expect(adapter.requestCount).toBe(1);
    expect(controller.getStatus()).toBe('active');
    const first = adapter.sentinels[0];

    await controller.syncWithSession(session('paused'), true);
    expect(first?.releaseCalls).toBe(1);
    expect(controller.getStatus()).toBe('released');

    await controller.syncWithSession(session('running'), true);
    expect(adapter.requestCount).toBe(2);
    expect(controller.getStatus()).toBe('active');
    const second = adapter.sentinels[1];

    await controller.syncWithSession(session('complete'), true);
    expect(second?.releaseCalls).toBe(1);
    expect(controller.getStatus()).toBe('released');

    await controller.syncWithSession(session('cancelled'), true);
    expect(controller.getStatus()).toBe('released');
  });

  it('页面隐藏释放，重新可见且 running 时重新申请', async () => {
    const { controller, adapter } = setup();
    await controller.syncWithSession(session('running'), true);
    const first = adapter.sentinels[0];
    await controller.syncWithSession(session('running'), false);
    expect(first?.releaseCalls).toBe(1);
    expect(controller.getStatus()).toBe('released');

    await controller.syncWithSession(session('running'), true);
    expect(adapter.requestCount).toBe(2);
    expect(controller.getStatus()).toBe('active');
  });

  it('处理系统撤销 release 事件，后续同步可重新申请', async () => {
    const { controller, adapter } = setup();
    await controller.syncWithSession(session('running'), true);
    const first = adapter.sentinels[0];
    first?.simulateSystemRelease();
    expect(controller.getStatus()).toBe('released');

    await controller.syncWithSession(session('running'), true);
    expect(adapter.requestCount).toBe(2);
    expect(controller.getStatus()).toBe('active');
    expect(adapter.sentinels[1]).not.toBe(first);
  });

  it('申请失败报告 WAKE_LOCK_REQUEST_FAILED 且不抛出', async () => {
    const { controller, adapter, errors } = setup();
    adapter.failNext = new Error('denied');
    await expect(controller.syncWithSession(session('running'), true)).resolves.toBeUndefined();
    expect(controller.getStatus()).toBe('error');
    expect(errors[0]?.code).toBe('WAKE_LOCK_REQUEST_FAILED');
  });

  it('释放失败被报告但仍进入 released 状态', async () => {
    const { controller, adapter, errors } = setup();
    await controller.syncWithSession(session('running'), true);
    const first = adapter.sentinels[0];
    if (first) {
      first.releaseError = new Error('release failed');
    }
    await controller.release();
    expect(errors[0]?.code).toBe('WAKE_LOCK_RELEASE_FAILED');
    expect(controller.getStatus()).toBe('released');
  });

  it('请求尚未完成时释放，待请求返回后立即释放该 sentinel', async () => {
    const { controller, adapter } = setup();
    adapter.manualPending = true;
    const syncPromise = controller.syncWithSession(session('running'), true);
    expect(controller.getStatus()).toBe('requesting');

    await controller.release();
    adapter.resolveNextPending();
    await syncPromise;
    const sentinel = adapter.sentinels[0];
    expect(sentinel?.releaseCalls).toBe(1);
    expect(controller.getStatus()).toBe('released');
  });
});
