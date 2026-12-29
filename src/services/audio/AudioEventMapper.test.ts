import { describe, expect, it } from 'vitest';

import type { WorkoutEvent } from '../../core/events/WorkoutEvent';
import { AUDIO_CUE_PRIORITY, mapWorkoutEventToAudioCue } from './AudioEventMapper';
import { resolveVoicePhrase } from './VoicePhrases';

function event<T extends WorkoutEvent['type']>(
  type: T,
  overrides: Partial<Extract<WorkoutEvent, { type: T }>> = {},
): Extract<WorkoutEvent, { type: T }> {
  return {
    id: `sess-1:${type.toLowerCase()}:seg-1`,
    sessionId: 'sess-1',
    segmentId: 'seg-1',
    segmentIndex: 0,
    phase: 'work',
    round: 1,
    type,
    ...overrides,
  } as Extract<WorkoutEvent, { type: T }>;
}

describe('AudioEventMapper', () => {
  it('映射全部 Runtime 事件并保持稳定事件 ID 不变', () => {
    const ready = event('READY_ENDING', { phase: 'ready', round: null });
    const work = event('WORK_STARTED', { label: '深蹲' });
    const rest = event('REST_STARTED', { phase: 'rest' });
    const countdown = event('LAST_THREE_SECONDS', { secondsRemaining: 3 });
    const completed = event('SEGMENT_COMPLETED');
    const workout = event('WORKOUT_COMPLETED', { phase: 'work', round: null });

    expect(mapWorkoutEventToAudioCue(ready)).toMatchObject({
      eventId: ready.id,
      kind: 'ready-ending',
      priority: AUDIO_CUE_PRIORITY['ready-ending'],
    });
    expect(mapWorkoutEventToAudioCue(work)).toEqual({
      eventId: work.id,
      sessionId: 'sess-1',
      segmentId: 'seg-1',
      segmentIndex: 0,
      kind: 'work-start',
      priority: 0,
      displayName: '深蹲',
      round: 1,
    });
    expect(mapWorkoutEventToAudioCue(rest)).toMatchObject({
      eventId: rest.id,
      kind: 'rest-start',
      priority: 1,
    });
    expect(mapWorkoutEventToAudioCue(countdown)).toMatchObject({
      eventId: countdown.id,
      kind: 'countdown',
      priority: 2,
      countdownSeconds: 3,
    });
    expect(mapWorkoutEventToAudioCue(completed)).toMatchObject({
      eventId: completed.id,
      kind: 'segment-completed',
      priority: 2,
    });
    expect(mapWorkoutEventToAudioCue(workout)).toMatchObject({
      eventId: workout.id,
      kind: 'workout-completed',
      priority: 0,
    });
  });

  it('使用 label 或 task 作为可选动作名称', () => {
    const withTask = event('WORK_STARTED', { task: '10 波比跳' });
    expect(mapWorkoutEventToAudioCue(withTask).displayName).toBe('10 波比跳');
    const noName = event('REST_STARTED', { phase: 'rest' });
    expect(mapWorkoutEventToAudioCue(noName).displayName).toBeUndefined();
  });

  it('优先级符合 P0/P1/P2 设计', () => {
    expect(AUDIO_CUE_PRIORITY).toEqual({
      'workout-completed': 0,
      'work-start': 0,
      'rest-start': 1,
      'ready-ending': 1,
      'segment-completed': 2,
      countdown: 2,
    });
  });
});

describe('VoicePhrases', () => {
  it('支持中文与英文简洁短语', () => {
    expect(resolveVoicePhrase('ready', 'zh-CN')).toBe('准备开始');
    expect(resolveVoicePhrase('work', 'zh-CN')).toBe('运动');
    expect(resolveVoicePhrase('rest', 'zh-CN')).toBe('休息');
    expect(resolveVoicePhrase('countdown-3', 'zh-CN')).toBe('三');
    expect(resolveVoicePhrase('countdown-2', 'zh-CN')).toBe('二');
    expect(resolveVoicePhrase('countdown-1', 'zh-CN')).toBe('一');
    expect(resolveVoicePhrase('last-round', 'zh-CN')).toBe('最后一轮');
    expect(resolveVoicePhrase('workout-complete', 'zh-CN')).toBe('训练完成');

    expect(resolveVoicePhrase('ready', 'en-US')).toBe('Get ready');
    expect(resolveVoicePhrase('work', 'en-US')).toBe('Work');
    expect(resolveVoicePhrase('rest', 'en-US')).toBe('Rest');
    expect(resolveVoicePhrase('countdown-3', 'en-US')).toBe('Three');
    expect(resolveVoicePhrase('last-round', 'en-US')).toBe('Last round');
    expect(resolveVoicePhrase('workout-complete', 'en-US')).toBe('Workout complete');
  });
});
