import type { TimelinePhase, TimelineSegment } from '../timer/timeline/TimelineSegment';

/** READY 阶段结束前多久触发 READY_ENDING。 */
export const READY_ENDING_LEAD_MS = 3_000;

export type CountdownSeconds = 1 | 2 | 3;

export type WorkoutEventType =
  | 'READY_ENDING'
  | 'WORK_STARTED'
  | 'REST_STARTED'
  | 'LAST_THREE_SECONDS'
  | 'SEGMENT_COMPLETED'
  | 'WORKOUT_COMPLETED';

export interface WorkoutEventBase {
  readonly id: string;
  readonly sessionId: string;
  readonly segmentIndex: number;
  readonly segmentId: string;
  readonly phase: TimelinePhase;
  readonly round: number | null;
  readonly task?: string;
  readonly label?: string;
}

export type WorkoutEvent =
  | (WorkoutEventBase & { readonly type: 'READY_ENDING' })
  | (WorkoutEventBase & { readonly type: 'WORK_STARTED' })
  | (WorkoutEventBase & { readonly type: 'REST_STARTED' })
  | (WorkoutEventBase & {
      readonly type: 'LAST_THREE_SECONDS';
      readonly secondsRemaining: CountdownSeconds;
    })
  | (WorkoutEventBase & { readonly type: 'SEGMENT_COMPLETED' })
  | (WorkoutEventBase & { readonly type: 'WORKOUT_COMPLETED' });

export interface PlannedSegmentEvent {
  readonly triggerElapsedMs: number;
  readonly order: number;
  readonly event: WorkoutEvent;
}

function segmentMetadata(
  sessionId: string,
  segment: TimelineSegment,
  segmentIndex: number,
): Omit<WorkoutEventBase, 'id'> {
  return {
    sessionId,
    segmentIndex,
    segmentId: segment.id,
    phase: segment.phase,
    round: segment.round,
    ...(segment.task !== undefined ? { task: segment.task } : {}),
    ...(segment.label !== undefined ? { label: segment.label } : {}),
  };
}

export function workStartedEventId(sessionId: string, segmentId: string): string {
  return `${sessionId}:work-start:${segmentId}`;
}

export function restStartedEventId(sessionId: string, segmentId: string): string {
  return `${sessionId}:rest-start:${segmentId}`;
}

export function readyEndingEventId(sessionId: string, segmentId: string): string {
  return `${sessionId}:ready-ending:${segmentId}`;
}

export function countdownEventId(
  sessionId: string,
  segmentId: string,
  seconds: CountdownSeconds,
): string {
  return `${sessionId}:countdown:${segmentId}:${seconds}`;
}

export function segmentCompletedEventId(sessionId: string, segmentId: string): string {
  return `${sessionId}:segment-complete:${segmentId}`;
}

export function workoutCompletedEventId(sessionId: string): string {
  return `${sessionId}:workout-complete`;
}

/** 返回某片段所有可能的逻辑事件 ID（用于 PREVIOUS 回退后重新执行阶段时清理去重记录）。 */
export function getSegmentEventIds(sessionId: string, segment: TimelineSegment): readonly string[] {
  const ids = [
    segmentCompletedEventId(sessionId, segment.id),
    countdownEventId(sessionId, segment.id, 3),
    countdownEventId(sessionId, segment.id, 2),
    countdownEventId(sessionId, segment.id, 1),
  ];
  if (segment.phase === 'work') {
    ids.push(workStartedEventId(sessionId, segment.id));
  } else if (segment.phase === 'rest') {
    ids.push(restStartedEventId(sessionId, segment.id));
  } else {
    ids.push(readyEndingEventId(sessionId, segment.id));
  }
  return ids;
}

export function createSegmentCompletedEvent(
  sessionId: string,
  segment: TimelineSegment,
  segmentIndex: number,
): WorkoutEvent {
  return {
    id: segmentCompletedEventId(sessionId, segment.id),
    type: 'SEGMENT_COMPLETED',
    ...segmentMetadata(sessionId, segment, segmentIndex),
  };
}

export function createWorkoutCompletedEvent(
  sessionId: string,
  segment: TimelineSegment,
  segmentIndex: number,
): WorkoutEvent {
  return {
    id: workoutCompletedEventId(sessionId),
    type: 'WORKOUT_COMPLETED',
    ...segmentMetadata(sessionId, segment, segmentIndex),
  };
}

/**
 * 生成片段内全部逻辑事件及其触发偏移（相对当前片段有效起始时间）。
 * 触发时间依赖片段的有效时长（含 ADJUST_TIME 调整），由调用方结合运行进度筛选。
 */
export function planSegmentEvents(
  sessionId: string,
  segment: TimelineSegment,
  segmentIndex: number,
  segmentDurationMs: number,
): readonly PlannedSegmentEvent[] {
  const metadata = segmentMetadata(sessionId, segment, segmentIndex);
  const planned: PlannedSegmentEvent[] = [];

  if (segment.phase === 'work') {
    planned.push({
      triggerElapsedMs: 0,
      order: 0,
      event: {
        id: workStartedEventId(sessionId, segment.id),
        type: 'WORK_STARTED',
        ...metadata,
      },
    });
  } else if (segment.phase === 'rest') {
    planned.push({
      triggerElapsedMs: 0,
      order: 0,
      event: {
        id: restStartedEventId(sessionId, segment.id),
        type: 'REST_STARTED',
        ...metadata,
      },
    });
  } else {
    planned.push({
      triggerElapsedMs: Math.max(0, segmentDurationMs - READY_ENDING_LEAD_MS),
      order: 1,
      event: {
        id: readyEndingEventId(sessionId, segment.id),
        type: 'READY_ENDING',
        ...metadata,
      },
    });
  }

  for (const seconds of [3, 2, 1] as const) {
    const triggerElapsedMs = segmentDurationMs - seconds * 1_000;
    if (triggerElapsedMs >= 0 && triggerElapsedMs < segmentDurationMs) {
      planned.push({
        triggerElapsedMs,
        order: 10,
        event: {
          id: countdownEventId(sessionId, segment.id, seconds),
          type: 'LAST_THREE_SECONDS',
          secondsRemaining: seconds,
          ...metadata,
        },
      });
    }
  }

  planned.push({
    triggerElapsedMs: segmentDurationMs,
    order: 20,
    event: createSegmentCompletedEvent(sessionId, segment, segmentIndex),
  });

  planned.sort((a, b) => {
    if (a.triggerElapsedMs !== b.triggerElapsedMs) {
      return a.triggerElapsedMs - b.triggerElapsedMs;
    }
    return a.order - b.order;
  });

  return planned;
}
