import { describe, expect, it } from 'vitest';

import type { WorkoutEvent } from '../../core/events/WorkoutEvent';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import {
  FakeAudioContextController,
  FakeAudioRenderer,
  FakeSpeechSynthesisAdapter,
  flushMicrotasks,
} from '../../tests/fakeAudioDependencies';
import { AudioEngine } from './AudioEngine';
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from './AudioSettings';
import { getAudioTheme } from './AudioTheme';
import type { AudioError } from './AudioError';

function makeEvent(
  type: WorkoutEvent['type'],
  overrides: {
    id?: string;
    sessionId?: string;
    phase?: 'ready' | 'work' | 'rest';
    round?: number | null;
    label?: string;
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

const voiceSettings: Partial<AudioSettings> = {
  voiceEnabled: true,
  voiceLanguage: 'en-US',
  voiceVolume: 0.5,
  voiceRate: 1.2,
  announceExerciseNames: true,
  announceCountdown: true,
  soundEnabled: true,
};

describe('AudioEngine 语音播报', () => {
  it('按事件映射简洁短句，并遵循语言/音量/语速配置', () => {
    const { engine, speechAdapter, renderer } = setup({ settings: voiceSettings });
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work' }));
    expect(renderer.plays[0]?.id).toBe('work');
    expect(speechAdapter.spoken[0]).toEqual({
      text: 'Work',
      language: 'en-US',
      volume: 0.5,
      rate: 1.2,
    });
    expect(renderer.playbacks[0]?.settled).toBe(false);
  });

  it.each([
    ['READY_ENDING', 'Get ready', { phase: 'ready' as const, round: null }],
    ['WORK_STARTED', 'Work', {}],
    ['REST_STARTED', 'Rest', { phase: 'rest' as const }],
    ['LAST_THREE_SECONDS', 'Two', { secondsRemaining: 2 as const }],
    ['WORKOUT_COMPLETED', 'Workout complete', {}],
  ])('为 %s 生成语音短句', (eventType, expectedText, overrides) => {
    const { engine, speechAdapter } = setup({
      settings: { ...voiceSettings, soundEnabled: false },
    });
    engine.handleEvent(makeEvent(eventType as WorkoutEvent['type'], overrides));
    expect(speechAdapter.spoken[0]?.text).toBe(expectedText);
  });

  it('支持中文语音短句', () => {
    const { engine, speechAdapter } = setup({
      settings: { voiceEnabled: true, voiceLanguage: 'zh-CN', soundEnabled: false },
    });
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'zh-work' }));
    expect(speechAdapter.spoken[0]?.text).toBe('运动');
  });

  it('动作名称播报开关与倒数语音开关生效', async () => {
    const { engine, speechAdapter } = setup({ settings: voiceSettings });
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work', label: '深蹲' }));
    expect(speechAdapter.spoken[0]?.text).toBe('Work');
    speechAdapter.playbacks[0]?.complete();
    await flushMicrotasks();
    expect(speechAdapter.spoken[1]?.text).toBe('深蹲');

    const withoutExercise = setup({
      settings: { ...voiceSettings, announceExerciseNames: false },
    });
    withoutExercise.engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work-2', label: '深蹲' }));
    expect(withoutExercise.speechAdapter.spoken).toHaveLength(1);

    const noCountdown = setup({
      settings: { ...voiceSettings, announceCountdown: false },
    });
    noCountdown.engine.handleEvent(
      makeEvent('LAST_THREE_SECONDS', { id: 'count', secondsRemaining: 1 }),
    );
    expect(noCountdown.speechAdapter.spoken).toHaveLength(0);
  });

  it('SpeechSynthesis 不可用时安全降级且不影响提示音', () => {
    const { engine, speechAdapter, renderer, errors } = setup({ settings: voiceSettings });
    speechAdapter.supported = false;
    expect(engine.getStatus().speechAvailable).toBe(false);
    expect(() => engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work' }))).not.toThrow();
    expect(renderer.plays).toHaveLength(1);
    expect(errors.some((error) => error.code === 'SPEECH_UNAVAILABLE')).toBe(true);
  });

  it('语音播放失败不影响提示音与后续语音', async () => {
    const { engine, speechAdapter, renderer, errors } = setup({ settings: voiceSettings });
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work' }));
    speechAdapter.playbacks[0]?.fail(new Error('voice failed'));
    await flushMicrotasks();
    expect(errors[0]?.code).toBe('SPEECH_PLAYBACK_FAILED');
    expect(renderer.playbacks[0]?.settled).toBe(false);
    expect(engine.getStatus().activeTone).toBe(true);
  });

  it('关闭语音后立即停止当前与待播语音', () => {
    const { engine, speechAdapter } = setup({ settings: voiceSettings });
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work', label: '深蹲' }));
    expect(engine.getStatus()).toMatchObject({
      speechSpeaking: true,
      queuedSpeech: 1,
    });

    engine.updateSettings({ voiceEnabled: false });
    expect(speechAdapter.playbacks[0]?.cancelled).toBe(true);
    expect(engine.getStatus()).toMatchObject({
      voiceEnabled: false,
      speechSpeaking: false,
      queuedSpeech: 0,
    });
    engine.handleEvent(makeEvent('REST_STARTED', { id: 'rest', phase: 'rest' }));
    expect(speechAdapter.spoken).toHaveLength(1);
  });

  it('新 Session 开始时清理上一训练遗留语音与待播音效', () => {
    const { engine, speechAdapter, renderer } = setup({ settings: voiceSettings });
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'a-work', sessionId: 'session-a' }));
    expect(speechAdapter.spoken).toHaveLength(1);
    expect(renderer.plays).toHaveLength(1);

    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'b-work', sessionId: 'session-b' }));
    expect(renderer.playbacks[0]?.settled).toBe(true);
    expect(speechAdapter.playbacks[0]?.cancelled).toBe(true);
    expect(renderer.plays.map((play) => play.id)).toEqual(['a-work', 'b-work']);
    expect(speechAdapter.spoken).toHaveLength(2);
  });

  it('快速静音立即停止提示音与语音，再次事件不再播放', () => {
    const { engine, speechAdapter, renderer } = setup({ settings: voiceSettings });
    engine.handleEvent(makeEvent('WORK_STARTED', { id: 'work', label: '深蹲' }));
    engine.setMuted(true);
    expect(renderer.playbacks[0]?.settled).toBe(true);
    expect(speechAdapter.playbacks[0]?.cancelled).toBe(true);
    expect(engine.getStatus()).toMatchObject({
      muted: true,
      activeTone: false,
      speechSpeaking: false,
      queuedTones: 0,
      queuedSpeech: 0,
    });

    engine.handleEvent(makeEvent('REST_STARTED', { id: 'rest', phase: 'rest' }));
    expect(renderer.plays).toHaveLength(1);
    expect(speechAdapter.spoken).toHaveLength(1);

    engine.setMuted(false);
    engine.handleEvent(makeEvent('REST_STARTED', { id: 'rest-2', phase: 'rest' }));
    expect(renderer.plays).toHaveLength(2);
    expect(speechAdapter.spoken).toHaveLength(2);
  });

  it('支持最后一轮播报、语音试听与提示音试听', () => {
    const { engine, speechAdapter, renderer } = setup({
      settings: { voiceEnabled: true, soundEnabled: false, voiceLanguage: 'zh-CN' },
    });
    engine.announceLastRound();
    expect(speechAdapter.spoken[0]?.text).toBe('最后一轮');

    engine.updateSettings({ voiceEnabled: false });
    engine.previewVoice();
    expect(speechAdapter.spoken.at(-1)?.text).toBe('准备开始');

    engine.previewSound('work-start');
    expect(renderer.plays).toHaveLength(1);
    expect(renderer.plays[0]?.pattern).toEqual(getAudioTheme('tactical').patterns['work-start']);

    const mutedSetup = setup({ settings: { soundEnabled: false, voiceEnabled: false } });
    mutedSetup.engine.setMuted(true);
    mutedSetup.engine.previewSound();
    mutedSetup.engine.previewVoice();
    expect(mutedSetup.renderer.plays).toHaveLength(0);
    expect(mutedSetup.speechAdapter.spoken).toHaveLength(0);
  });
});
