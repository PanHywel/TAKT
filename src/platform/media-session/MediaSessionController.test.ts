import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import {
  FakeFrameScheduler,
  FakePageLifecycle,
  RecordingRuntimeStorage,
} from '../../tests/fakeDriverDependencies';
import { SessionOwnershipRegistry } from '../../services/runtime/SessionOwnershipRegistry';
import { createWorkoutRuntimeDriver } from '../../services/runtime/WorkoutRuntimeDriver';
import {
  MediaSessionController,
  type MediaSessionActionHandlers,
  type MediaSessionAdapter,
  type MediaSessionMetadata,
  type MediaSessionPlaybackState,
} from './MediaSessionController';

class FakeMediaSessionAdapter implements MediaSessionAdapter {
  supported = true;
  metadata: MediaSessionMetadata | null = null;
  metadataCalls = 0;
  playbackState: MediaSessionPlaybackState = 'none';
  playbackStateCalls = 0;
  handlers: MediaSessionActionHandlers = {};
  handlerCalls = 0;

  isSupported(): boolean {
    return this.supported;
  }

  setMetadata(metadata: MediaSessionMetadata | null): void {
    this.metadataCalls += 1;
    this.metadata = metadata;
  }

  setPlaybackState(state: MediaSessionPlaybackState): void {
    this.playbackStateCalls += 1;
    this.playbackState = state;
  }

  setActionHandlers(handlers: MediaSessionActionHandlers): void {
    this.handlerCalls += 1;
    this.handlers = handlers;
  }
}

const protocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000 },
    { phase: 'rest', durationMs: 5_000 },
    { phase: 'work', durationMs: 10_000 },
  ],
};

function setupDriver(protocolOverride: WorkoutProtocol = protocol) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: 1_700_000_000_000 });
  const frameScheduler = new FakeFrameScheduler();
  const lifecycle = new FakePageLifecycle();
  const driver = createWorkoutRuntimeDriver({
    sessionId: 'session-1',
    workoutPlanId: 'plan-1',
    protocol: protocolOverride,
    clock,
    lifecycle,
    frameScheduler,
    storage: new RecordingRuntimeStorage(),
    ownership: new SessionOwnershipRegistry(),
  });
  driver.start();
  return { driver, clock, frameScheduler };
}

describe('MediaSessionController', () => {
  it('浏览器不支持时禁用且不注册处理器', () => {
    const { driver } = setupDriver();
    const adapter = new FakeMediaSessionAdapter();
    adapter.supported = false;
    const controller = new MediaSessionController({ adapter, driver });

    controller.start();
    expect(controller.isEnabled()).toBe(false);
    expect(adapter.handlerCalls).toBe(0);
    expect(adapter.metadataCalls).toBe(0);
    expect(adapter.playbackStateCalls).toBe(0);
    expect(() => controller.stop()).not.toThrow();
  });

  it('映射播放、暂停、停止、跳过、回退到 Runtime 命令并同步播放状态', () => {
    const { driver } = setupDriver();
    const adapter = new FakeMediaSessionAdapter();
    const controller = new MediaSessionController({ adapter, driver });
    controller.start();
    expect(controller.isEnabled()).toBe(true);
    expect(adapter.metadata).toEqual({
      title: 'TAKT',
      artist: 'CONTROL YOUR RHYTHM.',
    });
    expect(adapter.playbackState).toBe('none');
    expect(Object.keys(adapter.handlers).sort()).toEqual([
      'nexttrack',
      'pause',
      'play',
      'previoustrack',
      'stop',
    ]);

    driver.dispatch({ type: 'START' });
    expect(adapter.playbackState).toBe('playing');

    adapter.handlers.pause?.();
    expect(driver.getSession().status).toBe('paused');
    expect(adapter.playbackState).toBe('paused');

    adapter.handlers.play?.();
    expect(driver.getSession().status).toBe('running');
    expect(adapter.playbackState).toBe('playing');

    adapter.handlers.nexttrack?.();
    expect(driver.getSession().segmentIndex).toBe(1);

    adapter.handlers.previoustrack?.();
    expect(driver.getSession().segmentIndex).toBe(0);

    adapter.handlers.stop?.();
    expect(driver.getSession().status).toBe('cancelled');
    expect(adapter.playbackState).toBe('none');
  });

  it('支持自定义 metadata 并在训练结束时更新为 none', async () => {
    const shortProtocol: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [{ phase: 'work', durationMs: 1_000 }],
    };
    const { driver, clock, frameScheduler } = setupDriver(shortProtocol);
    const adapter = new FakeMediaSessionAdapter();
    const controller = new MediaSessionController({
      adapter,
      driver,
      metadata: { title: '腿部训练', artist: 'TAKT' },
    });
    controller.start();
    expect(adapter.metadata).toEqual({ title: '腿部训练', artist: 'TAKT' });

    driver.dispatch({ type: 'START' });
    expect(adapter.playbackState).toBe('playing');
    clock.advance(1_000);
    frameScheduler.runNextFrame();
    expect(driver.getSession().status).toBe('complete');
    expect(adapter.playbackState).toBe('none');
  });

  it('stop 清理处理器、metadata 与状态并取消状态订阅', () => {
    const { driver } = setupDriver();
    const adapter = new FakeMediaSessionAdapter();
    const controller = new MediaSessionController({ adapter, driver });
    controller.start();
    driver.dispatch({ type: 'START' });

    controller.stop();
    expect(adapter.handlers).toEqual({});
    expect(adapter.metadata).toBeNull();
    expect(adapter.playbackState).toBe('none');
    expect(controller.isEnabled()).toBe(false);
    const stateCallsAfterStop = adapter.playbackStateCalls;

    driver.dispatch({ type: 'PAUSE' });
    expect(adapter.playbackStateCalls).toBe(stateCallsAfterStop);
    expect(adapter.playbackState).toBe('none');
  });

  it('重复 start 幂等，不会重复注册', () => {
    const { driver } = setupDriver();
    const adapter = new FakeMediaSessionAdapter();
    const controller = new MediaSessionController({ adapter, driver });
    controller.start();
    const handlerCalls = adapter.handlerCalls;
    const metadataCalls = adapter.metadataCalls;
    controller.start();
    expect(adapter.handlerCalls).toBe(handlerCalls);
    expect(adapter.metadataCalls).toBe(metadataCalls);
    controller.stop();
  });
});
