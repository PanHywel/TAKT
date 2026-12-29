import { describe, expect, it } from 'vitest';

import type { WorkoutEvent } from '../../core/events/WorkoutEvent';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import { createWorkoutRuntime } from '../../core/timer/engine/WorkoutRuntime';
import {
  FakeAudioContextController,
  FakeAudioRenderer,
  FakeSpeechSynthesisAdapter,
  flushMicrotasks,
} from '../../tests/fakeAudioDependencies';
import { AudioEngine } from './AudioEngine';
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from './AudioSettings';
import type { AudioCueKind } from './AudioEventMapper';
import { getAudioTheme } from './AudioTheme';
import { AudioError } from './AudioError';

function makeEvent(
  type: WorkoutEvent['type'],
  overrides: {
    id?: string;
    sessionId?: string;
    phase?: 'ready' | 'work' | 'rest';
    round?: number | null;
    label?: string;
    task?: string;
    secondsRemaining?: 1 | 2 | 3;
  } = {},
): WorkoutEvent {
  const base = {
    id: overrides.id ?? `sess-1:${type.toLowerCase()}:seg-1`,
    sessionId: overrides.sessionId ?? 'sess-1',
    segmentId: 'seg-1',
    segmentIndex: 0,
    phase: overrides.phase ?? 'work',
    round: overrides.round === undefined ? 1 : overrides.round,
    ...(overrides.label !== undefined ? { label: overrides.label } : {}),
    ...(overrides.task !== undefined ? { task: overrides.task } : {}),
  };
  if (type === 'LAST_THREE_SECONDS') {
    return { ...base, type, secondsRemaining: overrides.secondsRemaining ?? 3 };
  }
  return { ...base, type } as WorkoutEvent;
}

function setup(options: { settings?: Partial<AudioSettings> } = {}) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: 0 });
  const renderer = new FakeAudioRenderer();
  const speechAdapter = new FakeSpeechSynthesisAdapter();
  const audioContext = new FakeAudioContextController();
  audioContext.setState('running');
  const errors: AudioError[] = [];
  const engine = new AudioEngine({
    renderer,
    speechAdapter,
    audioContext,
    clock,
    settings: { ...DEFAULT_AUDIO_SETTINGS, ...options.settings },
    onError: (error) => errors.push(error),
  });
  return { engine, renderer, speechAdapter, audioContext, clock, errors };
}

describe('AudioEngine 事件映射与主题', () => {
  it.each([
    ['READY_ENDING', 'ready-ending', { phase: 'ready' as const, round: null }],
    ['WORK_STARTED', 'work-start', {}],
    ['REST_STARTED', 'rest-start', { phase: 'rest' as const }],
    ['LAST_THREE_SECONDS', 'countdown', { secondsRemaining: 2 as const }],
    ['SEGMENT_COMPLETED', 'segment-completed', {}],
    ['WORKOUT_COMPLETED', 'workout-completed', {}],
  ])('将 %s 映射到主题音色并沿用 Runtime 事件 ID', (eventType, cueKind, overrides) => {
    const { engine, renderer } = setup();
    const event = makeEvent(eventType as WorkoutEvent['type'], overrides);
    engine.handleEvent(event);
    expect(renderer.plays).toHaveLength(1);
    expect(renderer.plays[0]?.id).toBe(event.id);
    expect(renderer.plays[0]?.pattern).toEqual(
      getAudioTheme('tactical').patterns[cueKind as AudioCueKind],
    );
    expect(renderer.plays[0]?.volume).toBe(0.8);
  });

  it('设置更新后立即切换主题与音量', () => {
    const { engine, renderer } = setup();
    engine.updateSettings({ soundTheme: 'classic', soundVolume: 0.35 });
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'event-1' }));
    expect(renderer.plays[0]?.pattern).toEqual(getAudioTheme('classic').patterns['work-start']);
    expect(renderer.plays[0]?.volume).toBe(0.35);
    expect(engine.getSettings().soundTheme).toBe('classic');
  });

  it('音效开关关闭后立即停止当前音效并忽略后续事件', () => {
    const { engine, renderer } = setup();
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'event-1' }));
    expect(engine.getStatus().activeTone).toBe(true);

    engine.updateSettings({ soundEnabled: false });
    expect(renderer.playbacks[0]?.stopCount).toBeGreaterThan(0);
    expect(engine.getStatus().activeTone).toBe(false);
    expect(engine.getStatus().queuedTones).toBe(0);

    engine.handleEvent(makeEvent('REST_STARTED', { id: 'event-2', phase: 'rest' }));
    expect(renderer.plays).toHaveLength(1);
  });

  it('Renderer 不可用时仍保持独立能力状态', () => {
    const { engine, renderer } = setup();
    renderer.available = false;
    engine.handleEvent(makeEvent('WORK_STARTED'));
    expect(renderer.plays).toEqual([]);
    expect(engine.getStatus()).toMatchObject({
      audioUnlocked: true,
      tonesPlayable: false,
    });
  });
});

describe('AudioEngine 队列、优先级与失败隔离', () => {
  it('同一事件 ID 重复投递只播放一次', () => {
    const { engine, renderer } = setup();
    const event = makeEvent('WORK_STARTED');
    engine.handleEvent(event);
    engine.handleEvent(event);
    expect(renderer.plays).toHaveLength(1);
  });

  it('高优先级事件打断低优先级当前音效并清理低优先级待播', () => {
    const { engine, renderer } = setup();
    engine.handleEvent(makeEvent('SEGMENT_COMPLETED', { id: 'seg' }));
    engine.handleEvent(makeEvent('LAST_THREE_SECONDS', { id: 'count', secondsRemaining: 3 }));
    engine.handleEvent(makeEvent('REST_STARTED', { id: 'rest', phase: 'rest' }));

    expect(renderer.plays.map((play) => play.id)).toEqual(['seg', 'rest']);
    expect(renderer.playbacks[0]?.stopCount).toBeGreaterThan(0);
    expect(renderer.playbacks[0]?.settled).toBe(true);
    expect(engine.getStatus().activeTone).toBe(true);
  });

  it('同优先级/低优先级事件排队播放，互不重叠', async () => {
    const { engine, renderer } = setup();
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work' }));
    engine.handleEvent(makeEvent('REST_STARTED', { id: 'rest', phase: 'rest' }));
    engine.handleEvent(makeEvent('LAST_THREE_SECONDS', { id: 'count', secondsRemaining: 1 }));
    expect(renderer.plays.map((play) => play.id)).toEqual(['work']);

    renderer.playbacks[0]?.complete();
    await flushMicrotasks();
    expect(renderer.plays.map((play) => play.id)).toEqual(['work', 'rest']);

    renderer.playbacks[1]?.complete();
    await flushMicrotasks();
    expect(renderer.plays.map((play) => play.id)).toEqual(['work', 'rest', 'count']);
  });

  it('等待播放的低优先级音效过期后不补播', async () => {
    const { engine, renderer, clock } = setup();
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work' }));
    engine.handleEvent(makeEvent('LAST_THREE_SECONDS', { id: 'count', secondsRemaining: 1 }));
    clock.advance(2_000);
    renderer.playbacks[0]?.complete();
    await flushMicrotasks();
    expect(renderer.plays.map((play) => play.id)).toEqual(['work']);
    expect(engine.getStatus().queuedTones).toBe(0);
  });

  it('音效同步抛错被隔离并报告，后续事件仍可播放', () => {
    const { engine, renderer, errors } = setup();
    renderer.throwOnPlay = new Error('audio node failed');
    expect(() => engine.handleEvent(makeEvent('WORK_STARTED', { id: 'a' }))).not.toThrow();
    expect(errors[0]?.code).toBe('AUDIO_PLAYBACK_FAILED');
    expect(engine.getStatus().activeTone).toBe(false);

    renderer.throwOnPlay = null;
    engine.handleEvent(makeEvent('REST_STARTED', { id: 'b', phase: 'rest' }));
    expect(renderer.plays.map((play) => play.id)).toEqual(['b']);
  });

  it('音效异步失败被隔离并报告，队列继续下一项', async () => {
    const { engine, renderer, errors } = setup();
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'a' }));
    engine.handleEvent(makeEvent('LAST_THREE_SECONDS', { id: 'b', secondsRemaining: 1 }));
    renderer.playbacks[0]?.fail(new Error('decode failed'));
    await flushMicrotasks();
    expect(errors[0]?.code).toBe('AUDIO_PLAYBACK_FAILED');
    expect(renderer.plays.map((play) => play.id)).toEqual(['a', 'b']);
  });

  it('音频失败不影响 Runtime 计时状态', () => {
    const clock = new FakeClock({ monotonicMs: 0, wallMs: 0 });
    const renderer = new FakeAudioRenderer();
    renderer.throwOnPlay = new Error('no audio device');
    const speechAdapter = new FakeSpeechSynthesisAdapter();
    speechAdapter.supported = false;
    const context = new FakeAudioContextController();
    context.setState('running');
    const errors: AudioError[] = [];
    const engine = new AudioEngine({
      renderer,
      speechAdapter,
      audioContext: context,
      clock,
      settings: { ...DEFAULT_AUDIO_SETTINGS, voiceEnabled: true },
      onError: (error) => errors.push(error),
    });
    const runtime = createWorkoutRuntime({
      sessionId: 'sess-1',
      workoutPlanId: 'plan-1',
      protocol: {
        kind: 'custom',
        prepareMs: 0,
        steps: [{ phase: 'work', durationMs: 10_000 }],
      },
      clock,
    });
    const detach = engine.attach(runtime);

    const start = runtime.dispatch({ type: 'START' });
    expect(start.ok).toBe(true);
    clock.advance(1_000);
    const session = runtime.update();
    expect(session).toMatchObject({
      status: 'running',
      segmentIndex: 0,
      currentRemainingMs: 9_000,
    });
    expect(errors.some((error) => error.code === 'AUDIO_PLAYBACK_FAILED')).toBe(true);
    detach();
  });
});
