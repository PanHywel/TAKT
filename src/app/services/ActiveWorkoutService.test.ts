import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import type { MediaSessionAdapter } from '../../platform/media-session/MediaSessionAdapter';
import type {
  WakeLockAdapter,
  WakeLockSentinelLike,
} from '../../platform/wake-lock/WakeLockAdapter';
import { ScreenWakeLockController } from '../../platform/wake-lock/ScreenWakeLockController';
import { AudioEngine } from '../../services/audio/AudioEngine';
import { DEFAULT_AUDIO_SETTINGS } from '../../services/audio/AudioSettings';
import { SessionOwnershipRegistry } from '../../services/runtime/SessionOwnershipRegistry';
import { TaktDatabase } from '../../services/storage/TaktDatabase';
import { TaktStorage } from '../../services/storage/TaktStorage';
import {
  FakeAudioContextController,
  FakeAudioRenderer,
  FakeSpeechSynthesisAdapter,
} from '../../tests/fakeAudioDependencies';
import {
  FakeFrameScheduler,
  FakePageLifecycle,
  flushMicrotasks,
} from '../../tests/fakeDriverDependencies';
import { ActiveWorkoutService } from './ActiveWorkoutService';

class FakeWakeLockSentinel implements WakeLockSentinelLike {
  released = false;
  releaseCalls = 0;
  private readonly listeners = new Set<() => void>();
  async release(): Promise<void> {
    this.releaseCalls += 1;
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
}

class FakeWakeLockAdapter implements WakeLockAdapter {
  supported = true;
  requestCount = 0;
  readonly sentinels: FakeWakeLockSentinel[] = [];
  isSupported(): boolean {
    return this.supported;
  }
  async request(): Promise<WakeLockSentinelLike> {
    this.requestCount += 1;
    const sentinel = new FakeWakeLockSentinel();
    this.sentinels.push(sentinel);
    return sentinel;
  }
}

class FakeMediaSessionAdapter implements MediaSessionAdapter {
  supported = true;
  metadata: unknown = null;
  playbackState = 'none';
  handlers: Record<string, (() => void) | undefined> = {};

  isSupported(): boolean {
    return this.supported;
  }
  setMetadata(metadata: unknown): void {
    this.metadata = metadata;
  }
  setPlaybackState(state: 'none' | 'paused' | 'playing'): void {
    this.playbackState = state;
  }
  setActionHandlers(handlers: Record<string, (() => void) | undefined>): void {
    this.handlers = handlers;
  }
}

const WALL = 1_700_000_000_000;
const opened: TaktDatabase[] = [];
let counter = 0;

const protocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000, label: '深蹲' },
    { phase: 'rest', durationMs: 5_000 },
    { phase: 'work', durationMs: 10_000, label: '俯卧撑' },
  ],
};

async function createStorage(): Promise<TaktStorage> {
  counter += 1;
  const db = new TaktDatabase(`active-workout-test-${counter}`);
  opened.push(db);
  const storage = new TaktStorage(db);
  await storage.initialize(WALL);
  return storage;
}

function createService(
  storage: TaktStorage,
  clock = new FakeClock({ monotonicMs: 0, wallMs: WALL }),
  shared?: {
    wakeAdapter?: FakeWakeLockAdapter;
    media?: FakeMediaSessionAdapter;
    lifecycle?: FakePageLifecycle;
    frameScheduler?: FakeFrameScheduler;
    ownership?: SessionOwnershipRegistry;
    renderer?: FakeAudioRenderer;
    speech?: FakeSpeechSynthesisAdapter;
    audioContext?: FakeAudioContextController;
  },
) {
  const lifecycle = shared?.lifecycle ?? new FakePageLifecycle();
  const frameScheduler = shared?.frameScheduler ?? new FakeFrameScheduler();
  const ownership = shared?.ownership ?? new SessionOwnershipRegistry();
  const renderer = shared?.renderer ?? new FakeAudioRenderer();
  const speech = shared?.speech ?? new FakeSpeechSynthesisAdapter();
  const context = shared?.audioContext ?? new FakeAudioContextController();
  if (!shared?.audioContext) {
    context.setState('running');
  }
  const audioEngine = new AudioEngine({
    renderer,
    speechAdapter: speech,
    audioContext: context,
    clock,
    settings: { ...DEFAULT_AUDIO_SETTINGS, voiceEnabled: true, voiceLanguage: 'zh-CN' },
  });
  const wakeAdapter = shared?.wakeAdapter ?? new FakeWakeLockAdapter();
  const wakeLock = new ScreenWakeLockController({ adapter: wakeAdapter });
  const media = shared?.media ?? new FakeMediaSessionAdapter();
  const errors: string[] = [];
  const service = new ActiveWorkoutService({
    storage,
    clock,
    lifecycle,
    frameScheduler,
    ownership,
    audioEngine,
    wakeLock,
    mediaSessionAdapter: media,
    onError: (message) => errors.push(message),
  });
  return {
    service,
    clock,
    lifecycle,
    frameScheduler,
    ownership,
    renderer,
    speech,
    wakeAdapter,
    wakeLock,
    media,
    audioEngine,
    errors,
  };
}

afterEach(async () => {
  while (opened.length > 0) {
    const db = opened.pop();
    if (db) {
      db.close();
      await db.delete();
    }
  }
});

describe('ActiveWorkoutService 完整训练闭环', () => {
  it('开始 → 暂停 → 继续 → 跳过 → 回退 → 调整 → 完成 → 总结 → 释放资源', async () => {
    const storage = await createStorage();
    const env = createService(storage);
    await env.service.checkRecoverableSession();
    expect(env.service.getSnapshot()).toEqual({ status: 'idle' });

    const start = await env.service.startWorkout({
      planId: 'plan-1',
      planName: '腿部间歇',
      protocol,
    });
    expect(start?.ok).toBe(true);
    await flushMicrotasks();
    let state = env.service.getSnapshot();
    expect(state.status).toBe('active');
    if (state.status !== 'active') {
      return;
    }
    expect(state.session).toMatchObject({
      status: 'running',
      segmentIndex: 0,
      currentRemainingMs: 10_000,
    });
    expect(env.wakeAdapter.requestCount).toBe(1);
    expect(env.media.playbackState).toBe('playing');
    expect(env.media.metadata).toMatchObject({ title: '腿部间歇' });
    expect(env.renderer.plays.length).toBeGreaterThanOrEqual(1);
    expect(env.speech.spoken.some((item) => item.text === '运动')).toBe(true);

    env.clock.advance(2_000);
    env.frameScheduler.runNextFrame();
    state = env.service.getSnapshot();
    if (state.status === 'active') {
      expect(state.session.currentRemainingMs).toBe(8_000);
    }

    env.service.dispatch({ type: 'PAUSE' });
    await flushMicrotasks();
    state = env.service.getSnapshot();
    if (state.status === 'active') {
      expect(state.session.status).toBe('paused');
    }
    expect(env.media.playbackState).toBe('paused');
    expect(env.wakeAdapter.sentinels[0]?.releaseCalls).toBe(1);

    env.service.dispatch({ type: 'RESUME' });
    await flushMicrotasks();
    expect(env.media.playbackState).toBe('playing');
    expect(env.wakeAdapter.requestCount).toBe(2);

    env.service.dispatch({ type: 'SKIP' });
    state = env.service.getSnapshot();
    if (state.status === 'active') {
      expect(state.session.segmentIndex).toBe(1);
    }
    env.service.dispatch({ type: 'PREVIOUS' });
    state = env.service.getSnapshot();
    if (state.status === 'active') {
      expect(state.session.segmentIndex).toBe(0);
    }
    env.service.dispatch({ type: 'ADJUST_TIME', deltaMs: 5_000 });
    state = env.service.getSnapshot();
    if (state.status === 'active') {
      expect(state.session.currentSegmentDurationMs).toBe(15_000);
    }

    env.clock.advance(30_000);
    env.frameScheduler.runNextFrame();
    await flushMicrotasks();
    state = env.service.getSnapshot();
    expect(state.status).toBe('summary');
    if (state.status === 'summary') {
      expect(state.summary).toMatchObject({
        planName: '腿部间歇',
        status: 'complete',
        plannedDurationMs: 25_000,
        completedStages: 3,
      });
      expect(state.summary.effectiveTrainingMs).toBe(30_000);
    }
    expect(env.media.playbackState).toBe('none');
    expect(env.wakeLock.getStatus()).toBe('released');
    if (state.status === 'summary') {
      await env.service.getActiveDriver()?.flushPersistence();
      const stored = await storage.getSessionRecord(state.summary.sessionId);
      expect(stored).toMatchObject({
        planName: '腿部间歇',
        status: 'complete',
      });
      expect(stored?.summary).toMatchObject({
        planName: '腿部间歇',
        effectiveTrainingMs: 30_000,
        completedStages: 3,
      });
    }

    env.service.dismissSummary();
    expect(env.service.getSnapshot()).toEqual({ status: 'idle' });
    expect(env.ownership.isOwned(state.status === 'summary' ? state.summary.sessionId : '')).toBe(
      false,
    );
    expect(env.lifecycle.listenerCount()).toBe(0);
  });

  it('连续开始新训练会释放旧 Driver，不产生重复 Driver', async () => {
    const storage = await createStorage();
    const env = createService(storage);
    await env.service.startWorkout({ planId: 'p1', planName: '第一次', protocol });
    const firstDriver = env.service.getActiveDriver();
    expect(firstDriver?.isStarted()).toBe(true);

    await env.service.startWorkout({ planId: 'p2', planName: '第二次', protocol });
    expect(firstDriver?.isStarted()).toBe(false);
    const secondDriver = env.service.getActiveDriver();
    expect(secondDriver).not.toBe(firstDriver);
    expect(secondDriver?.isStarted()).toBe(true);
    const state = env.service.getSnapshot();
    if (state.status === 'active') {
      expect(state.context.planName).toBe('第二次');
    }
    env.service.releaseActiveResources();
  });
});

describe('ActiveWorkoutService 生命周期与持久化', () => {
  it('页面隐藏停止驱动并释放 Wake Lock，重新可见立即重算并恢复', async () => {
    const storage = await createStorage();
    const env = createService(storage);
    await env.service.startWorkout({ planId: 'p1', planName: '生命周期', protocol });
    await flushMicrotasks();
    expect(env.frameScheduler.pendingCount()).toBe(1);

    env.clock.advance(2_000);
    env.lifecycle.setVisible(false);
    await flushMicrotasks();
    expect(env.frameScheduler.pendingCount()).toBe(0);
    expect(env.wakeAdapter.sentinels[0]?.releaseCalls).toBe(1);

    env.clock.advance(3_000);
    env.lifecycle.setVisible(true);
    await flushMicrotasks();
    const state = env.service.getSnapshot();
    if (state.status === 'active') {
      expect(state.session.currentRemainingMs).toBe(5_000);
    }
    expect(env.frameScheduler.pendingCount()).toBe(1);
    expect(env.wakeAdapter.requestCount).toBe(2);
    env.service.releaseActiveResources();
  });

  it('页面重载后可检测到未完成训练，继续恢复并重算进度', async () => {
    const storage = await createStorage();
    await storage.createPlan({ id: 'plan-1', name: '已保存计划', protocol }, WALL);
    const first = createService(storage);
    await first.service.startWorkout({ planId: 'plan-1', planName: '已保存计划', protocol });
    first.clock.advance(2_000);
    await first.service.getActiveDriver()?.saveNow();
    await first.service.getActiveDriver()?.flushPersistence();
    first.service.releaseActiveResources();

    const newClock = new FakeClock({ monotonicMs: 50, wallMs: WALL + 5_000 });
    const second = createService(storage, newClock);
    await second.service.checkRecoverableSession();
    const restorable = second.service.getSnapshot();
    expect(restorable.status).toBe('restorable');
    if (restorable.status !== 'restorable') {
      return;
    }
    expect(restorable.info.protocolKind).toBe('custom');
    expect(await second.service.resumeWorkout()).toBe(true);
    await flushMicrotasks();
    const active = second.service.getSnapshot();
    expect(active.status).toBe('active');
    if (active.status === 'active') {
      expect(active.session).toMatchObject({
        status: 'running',
        segmentIndex: 0,
        currentRemainingMs: 5_000,
      });
      expect(active.context.planName).toBe('已保存计划');
    }
    expect(second.wakeAdapter.requestCount).toBe(1);
    second.service.releaseActiveResources();
  });

  it('放弃恢复会清理活动快照并回到 idle', async () => {
    const storage = await createStorage();
    const first = createService(storage);
    await first.service.startWorkout({ planId: 'plan-1', planName: '放弃恢复', protocol });
    await first.service.getActiveDriver()?.saveNow();
    await first.service.getActiveDriver()?.flushPersistence();
    first.service.releaseActiveResources();

    const second = createService(storage);
    await second.service.checkRecoverableSession();
    expect(second.service.getSnapshot().status).toBe('restorable');
    await second.service.discardRecoverableSession();
    expect(second.service.getSnapshot()).toEqual({ status: 'idle' });
    expect(await storage.loadLatestSessionSnapshot()).toEqual({ status: 'none' });
  });

  it('IndexedDB 保存失败不影响 Runtime 计时并向服务层暴露错误', async () => {
    const storage = await createStorage();
    vi.spyOn(storage, 'saveActiveSession').mockRejectedValue(new Error('quota exceeded'));
    const env = createService(storage);
    await env.service.startWorkout({ planId: 'p1', planName: '保存失败', protocol });
    await env.service.getActiveDriver()?.flushPersistence();
    expect(env.errors.some((message) => message.includes('训练进度保存失败'))).toBe(true);

    env.clock.advance(1_000);
    env.frameScheduler.runNextFrame();
    const state = env.service.getSnapshot();
    expect(state.status).toBe('active');
    if (state.status === 'active') {
      expect(state.session.currentRemainingMs).toBe(9_000);
    }
    env.service.releaseActiveResources();
  });
});

class DeferredUnlockContext extends FakeAudioContextController {
  private releaseUnlock: (() => void) | null = null;

  override async unlock(): Promise<void> {
    this.unlockCalls += 1;
    await new Promise<void>((resolve) => {
      this.releaseUnlock = resolve;
    });
    this.setState('running');
  }

  release(): void {
    this.releaseUnlock?.();
  }
}

describe('ActiveWorkoutService 音频解锁顺序', () => {
  it('开始训练前等待音频解锁完成，避免开始事件在未 running 时被丢弃', async () => {
    const storage = await createStorage();
    const context = new DeferredUnlockContext();
    context.setState('suspended');
    const env = createService(storage, undefined, { audioContext: context });

    const startPromise = env.service.startWorkout({
      planId: 'unlock-test',
      planName: '解锁测试',
      protocol: { ...protocol, prepareMs: 0 },
    });
    await Promise.resolve();
    expect(context.unlockCalls).toBe(1);
    expect(env.renderer.plays).toHaveLength(0);

    context.release();
    const result = await startPromise;
    expect(result?.ok).toBe(true);
    expect(env.renderer.plays.length).toBeGreaterThan(0);
    env.service.releaseActiveResources();
  });
});
