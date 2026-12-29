import { describe, expect, it } from 'vitest';

import type { WorkoutEvent } from '../../core/events/WorkoutEvent';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import {
  FakeAudioContextController,
  FakeAudioRenderer,
  FakeSpeechSynthesisAdapter,
  flushMicrotasks,
} from '../../tests/fakeAudioDependencies';
import { FakePageLifecycle } from '../../tests/fakeDriverDependencies';
import { AudioEngine } from './AudioEngine';
import { DEFAULT_AUDIO_SETTINGS } from './AudioSettings';
import type { AudioContextState } from './AudioContextController';
import type { AudioError } from './AudioError';

function makeWorkEvent(id = 'work-event'): WorkoutEvent {
  return {
    id,
    type: 'WORK_STARTED',
    sessionId: 'sess-1',
    segmentId: 'seg-1',
    segmentIndex: 0,
    phase: 'work',
    round: 1,
  };
}

function setup(
  initialContextState: AudioContextState = 'uninitialized',
  lifecycle?: FakePageLifecycle,
) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: 0 });
  const renderer = new FakeAudioRenderer();
  const speechAdapter = new FakeSpeechSynthesisAdapter();
  const audioContext = new FakeAudioContextController();
  if (initialContextState !== 'uninitialized') {
    audioContext.setState(initialContextState);
  }
  const errors: AudioError[] = [];
  const engine = new AudioEngine({
    renderer,
    speechAdapter,
    audioContext,
    clock,
    settings: DEFAULT_AUDIO_SETTINGS,
    ...(lifecycle ? { lifecycle } : {}),
    onError: (error) => errors.push(error),
  });
  return { engine, renderer, speechAdapter, audioContext, clock, errors };
}

describe('AudioEngine 解锁与能力状态', () => {
  it('区分 AudioContext 解锁、提示音可播放与 SpeechSynthesis 可用状态', async () => {
    const { engine, renderer, speechAdapter } = setup('uninitialized');
    expect(engine.getStatus()).toMatchObject({
      contextState: 'uninitialized',
      audioUnlocked: false,
      tonesPlayable: false,
      speechAvailable: true,
    });

    expect(await engine.unlock()).toBe(true);
    expect(engine.getStatus()).toMatchObject({
      contextState: 'running',
      audioUnlocked: true,
      tonesPlayable: true,
      speechAvailable: true,
    });

    renderer.available = false;
    expect(engine.getStatus()).toMatchObject({
      audioUnlocked: true,
      tonesPlayable: false,
    });

    speechAdapter.supported = false;
    expect(engine.getStatus()).toMatchObject({
      audioUnlocked: true,
      speechAvailable: false,
    });
  });

  it('AudioContext 解锁失败时报告错误并安全降级，不阻止后续调用', async () => {
    const { engine, renderer, audioContext, errors } = setup('uninitialized');
    audioContext.unlockError = new Error('gesture required');
    expect(await engine.unlock()).toBe(false);
    expect(errors[0]?.code).toBe('AUDIO_UNLOCK_FAILED');
    expect(engine.getStatus()).toMatchObject({
      audioUnlocked: false,
      tonesPlayable: false,
    });

    expect(() => engine.handleEvent(makeWorkEvent())).not.toThrow();
    expect(renderer.plays).toEqual([]);

    audioContext.unlockError = null;
    expect(await engine.unlock()).toBe(true);
    engine.handleEvent(makeWorkEvent('work-event-2'));
    expect(renderer.plays[0]?.id).toBe('work-event-2');
  });

  it('AudioContext 不受支持时报告 AUDIO_CONTEXT_UNSUPPORTED', async () => {
    const { engine, audioContext, errors } = setup('uninitialized');
    audioContext.supported = false;
    expect(await engine.unlock()).toBe(false);
    expect(audioContext.unlockCalls).toBe(0);
    expect(errors[0]?.code).toBe('AUDIO_CONTEXT_UNSUPPORTED');
  });
});

describe('AudioEngine 语音预热', () => {
  it('unlock 时在用户手势中预热 SpeechSynthesis，且重复 unlock 仍可安全调用', async () => {
    const { engine, speechAdapter } = setup('suspended');
    expect(await engine.unlock()).toBe(true);
    expect(speechAdapter.primeCount).toBe(1);
    expect(await engine.unlock()).toBe(true);
    expect(speechAdapter.primeCount).toBe(2);
  });
});

describe('AudioEngine 中断与页面恢复', () => {
  it('AudioContext 中断时停止当前音效并更新状态，页面可见时尝试 resume', async () => {
    const { engine, renderer, audioContext, errors } = setup('running');
    engine.handleEvent(makeWorkEvent());
    expect(engine.getStatus().activeTone).toBe(true);

    audioContext.setState('interrupted');
    expect(engine.getStatus()).toMatchObject({
      contextState: 'interrupted',
      audioUnlocked: false,
      tonesPlayable: false,
      activeTone: false,
      queuedTones: 0,
    });
    expect(renderer.playbacks[0]?.settled).toBe(true);
    expect(errors.some((error) => error.code === 'AUDIO_INTERRUPTED')).toBe(true);

    engine.handleEvent(makeWorkEvent('while-interrupted'));
    expect(renderer.plays).toHaveLength(1);

    await engine.handlePageVisible();
    expect(audioContext.resumeCalls).toBe(1);
    expect(engine.getStatus()).toMatchObject({
      contextState: 'running',
      audioUnlocked: true,
      tonesPlayable: true,
    });
    engine.handleEvent(makeWorkEvent('after-resume'));
    expect(renderer.plays).toHaveLength(2);
  });

  it('resume 失败时报告错误且不抛出，状态保持未解锁', async () => {
    const { engine, audioContext, errors } = setup('suspended');
    audioContext.resumeError = new Error('blocked until gesture');
    await expect(engine.handlePageVisible()).resolves.toBeUndefined();
    expect(errors[0]?.code).toBe('AUDIO_RESUME_FAILED');
    expect(engine.getStatus()).toMatchObject({
      contextState: 'suspended',
      audioUnlocked: false,
    });
  });

  it('页面可见时不会在未解锁状态下自动创建/解锁 AudioContext', async () => {
    const { engine, audioContext } = setup('uninitialized');
    await engine.handlePageVisible();
    expect(audioContext.resumeCalls).toBe(0);
    expect(audioContext.unlockCalls).toBe(0);
    expect(engine.getStatus().contextState).toBe('uninitialized');
  });

  it('注入 PageLifecycle 时在页面重新可见后自动检查并恢复音频状态', async () => {
    const lifecycle = new FakePageLifecycle();
    const { engine, audioContext } = setup('suspended', lifecycle);
    lifecycle.emit('visible');
    await flushMicrotasks();
    expect(audioContext.resumeCalls).toBe(1);
    expect(engine.getStatus()).toMatchObject({
      contextState: 'running',
      audioUnlocked: true,
    });
    engine.dispose();
  });
});
