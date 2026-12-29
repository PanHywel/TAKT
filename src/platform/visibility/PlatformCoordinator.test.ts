import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import { SessionOwnershipRegistry } from '../../services/runtime/SessionOwnershipRegistry';
import { createWorkoutRuntimeDriver } from '../../services/runtime/WorkoutRuntimeDriver';
import {
  FakeFrameScheduler,
  FakePageLifecycle,
  RecordingRuntimeStorage,
} from '../../tests/fakeDriverDependencies';
import type { WakeLockAdapter, WakeLockSentinelLike } from '../wake-lock/WakeLockAdapter';
import { ScreenWakeLockController } from '../wake-lock/ScreenWakeLockController';
import { PlatformCoordinator } from './PlatformCoordinator';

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

class FakeAudioVisibility {
  visibleCalls = 0;
  reject = false;

  async handlePageVisible(): Promise<void> {
    this.visibleCalls += 1;
    if (this.reject) {
      throw new Error('audio visible failed');
    }
  }
}

const protocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000 },
    { phase: 'rest', durationMs: 5_000 },
  ],
};

function setup() {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: 1_700_000_000_000 });
  const frameScheduler = new FakeFrameScheduler();
  const lifecycle = new FakePageLifecycle();
  const storage = new RecordingRuntimeStorage();
  const driver = createWorkoutRuntimeDriver({
    sessionId: 'session-1',
    workoutPlanId: 'plan-1',
    protocol,
    clock,
    lifecycle,
    frameScheduler,
    storage,
    ownership: new SessionOwnershipRegistry(),
    manageLifecycle: false,
  });
  driver.start();
  const wakeLockAdapter = new FakeWakeLockAdapter();
  const wakeLock = new ScreenWakeLockController({ adapter: wakeLockAdapter });
  const audio = new FakeAudioVisibility();
  const coordinator = new PlatformCoordinator({
    lifecycle,
    driver,
    audioEngine: audio,
    wakeLock,
  });
  return {
    clock,
    frameScheduler,
    lifecycle,
    storage,
    driver,
    wakeLockAdapter,
    wakeLock,
    audio,
    coordinator,
  };
}

describe('PlatformCoordinator', () => {
  it('统一管理 Wake Lock：开始运行时申请，暂停/结束释放', async () => {
    const { driver, wakeLockAdapter, wakeLock, coordinator, lifecycle } = setup();
    coordinator.start();
    coordinator.start();
    expect(lifecycle.listenerCount()).toBe(1);
    expect(wakeLock.getStatus()).toBe('released');

    driver.dispatch({ type: 'START' });
    await Promise.resolve();
    expect(wakeLockAdapter.requestCount).toBe(1);
    expect(wakeLock.getStatus()).toBe('active');

    driver.dispatch({ type: 'PAUSE' });
    await Promise.resolve();
    expect(wakeLockAdapter.sentinels[0]?.releaseCalls).toBe(1);
    expect(wakeLock.getStatus()).toBe('released');

    driver.dispatch({ type: 'RESUME' });
    await Promise.resolve();
    expect(wakeLockAdapter.requestCount).toBe(2);
    expect(wakeLock.getStatus()).toBe('active');

    driver.dispatch({ type: 'CANCEL' });
    await Promise.resolve();
    expect(wakeLockAdapter.sentinels[1]?.releaseCalls).toBe(1);
    expect(wakeLock.getStatus()).toBe('released');
    coordinator.stop();
  });

  it('隐藏时停止驱动并释放 Wake Lock，pageshow 时重新计算、恢复音频检查与常亮', async () => {
    const {
      driver,
      clock,
      frameScheduler,
      lifecycle,
      audio,
      wakeLockAdapter,
      wakeLock,
      coordinator,
    } = setup();
    coordinator.start();
    driver.dispatch({ type: 'START' });
    await Promise.resolve();
    expect(frameScheduler.pendingCount()).toBe(1);
    expect(wakeLockAdapter.requestCount).toBe(1);

    clock.advance(2_000);
    lifecycle.setVisible(false);
    await Promise.resolve();
    expect(frameScheduler.pendingCount()).toBe(0);
    expect(wakeLockAdapter.sentinels[0]?.releaseCalls).toBe(1);
    expect(wakeLock.getStatus()).toBe('released');
    expect(audio.visibleCalls).toBe(0);

    clock.advance(5_000);
    lifecycle.visible = true;
    lifecycle.emit('pageshow');
    await Promise.resolve();
    expect(driver.getSession().currentRemainingMs).toBe(3_000);
    expect(frameScheduler.pendingCount()).toBe(1);
    expect(audio.visibleCalls).toBe(1);
    expect(wakeLockAdapter.requestCount).toBe(2);
    expect(wakeLock.getStatus()).toBe('active');

    coordinator.stop();
  });

  it('audio visible 检查失败不影响 Runtime 与 Wake Lock', async () => {
    const { driver, clock, lifecycle, audio, wakeLock, coordinator } = setup();
    audio.reject = true;
    coordinator.start();
    driver.dispatch({ type: 'START' });
    await Promise.resolve();
    clock.advance(1_000);
    lifecycle.setVisible(false);
    lifecycle.setVisible(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(audio.visibleCalls).toBe(1);
    expect(driver.getSession().currentRemainingMs).toBe(9_000);
    expect(wakeLock.getStatus()).toBe('active');
    coordinator.stop();
  });

  it('stop 释放 Wake Lock、取消订阅且后续页面事件不再驱动', async () => {
    const { driver, clock, frameScheduler, lifecycle, audio, wakeLockAdapter, coordinator } =
      setup();
    coordinator.start();
    driver.dispatch({ type: 'START' });
    await Promise.resolve();
    expect(wakeLockAdapter.requestCount).toBe(1);

    coordinator.stop();
    await Promise.resolve();
    expect(lifecycle.listenerCount()).toBe(0);
    expect(wakeLockAdapter.sentinels[0]?.releaseCalls).toBe(1);

    const pendingBefore = frameScheduler.pendingCount();
    clock.advance(2_000);
    lifecycle.setVisible(false);
    lifecycle.setVisible(true);
    lifecycle.emit('pageshow');
    await Promise.resolve();
    expect(frameScheduler.pendingCount()).toBe(pendingBefore);
    expect(audio.visibleCalls).toBe(0);
    driver.stop();
  });
});
