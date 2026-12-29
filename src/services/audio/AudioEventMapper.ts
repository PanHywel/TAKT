import type { WorkoutEvent } from '../../core/events/WorkoutEvent';

export type AudioCueKind =
  | 'ready-ending'
  | 'work-start'
  | 'rest-start'
  | 'countdown'
  | 'segment-completed'
  | 'workout-completed';

export type AudioPriority = 0 | 1 | 2;

export interface AudioCue {
  /** 直接沿用 Runtime 的稳定事件 ID。 */
  readonly eventId: string;
  readonly sessionId: string;
  readonly segmentId: string;
  readonly segmentIndex: number;
  readonly kind: AudioCueKind;
  readonly priority: AudioPriority;
  readonly countdownSeconds?: 1 | 2 | 3;
  readonly displayName?: string;
  readonly round: number | null;
}

export const AUDIO_CUE_PRIORITY: Readonly<Record<AudioCueKind, AudioPriority>> = {
  'workout-completed': 0,
  'work-start': 0,
  'rest-start': 1,
  'ready-ending': 1,
  'segment-completed': 2,
  countdown: 2,
};

function mapCueKind(type: WorkoutEvent['type']): AudioCueKind {
  switch (type) {
    case 'READY_ENDING':
      return 'ready-ending';
    case 'WORK_STARTED':
      return 'work-start';
    case 'REST_STARTED':
      return 'rest-start';
    case 'LAST_THREE_SECONDS':
      return 'countdown';
    case 'SEGMENT_COMPLETED':
      return 'segment-completed';
    case 'WORKOUT_COMPLETED':
      return 'workout-completed';
  }
}

export function mapWorkoutEventToAudioCue(event: WorkoutEvent): AudioCue {
  const kind = mapCueKind(event.type);
  const displayName = event.label ?? event.task;
  return {
    eventId: event.id,
    sessionId: event.sessionId,
    segmentId: event.segmentId,
    segmentIndex: event.segmentIndex,
    kind,
    priority: AUDIO_CUE_PRIORITY[kind],
    ...(event.type === 'LAST_THREE_SECONDS' ? { countdownSeconds: event.secondsRemaining } : {}),
    ...(displayName !== undefined ? { displayName } : {}),
    round: event.round,
  };
}
