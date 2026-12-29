import type { WorkoutProtocol } from '../../domain/protocol/WorkoutProtocol';
import type { CompletedSegmentRecord, WorkoutSession } from '../../domain/session/WorkoutSession';
import { createWorkoutCompletedEvent, planSegmentEvents } from '../../events/WorkoutEvent';
import type { WorkoutEventListener } from '../../events/WorkoutEventScheduler';
import type { Clock } from '../clock/Clock';
import {
  createWorkoutRuntimeFromSession,
  type WorkoutRuntime,
  type WorkoutRuntimeOptions,
} from '../engine/WorkoutRuntime';
import type { TimelineSegment } from '../timeline/TimelineSegment';
import { generateTimeline } from '../timeline/generateTimeline';
import {
  DEFAULT_SNAPSHOT_MAX_AGE_MS,
  parseSessionSnapshot,
  type SessionSnapshot,
  type SnapshotParseFailureReason,
} from './SessionSnapshot';

export type RecoveryWarning = 'WALL_CLOCK_MOVED_BACKWARD' | 'WORKOUT_ENDED_DURING_ABSENCE';

export type RestoreFailureReason =
  SnapshotParseFailureReason | 'EXPIRED_SNAPSHOT' | 'INVALID_CLOCK' | 'INVALID_OPTIONS';

export type RestoreResult =
  | {
      readonly ok: true;
      readonly runtime: WorkoutRuntime;
      readonly session: WorkoutSession;
      readonly warnings: readonly RecoveryWarning[];
    }
  | {
      readonly ok: false;
      readonly reason: RestoreFailureReason;
      readonly errors: readonly string[];
    };

export interface RestoreOptions {
  readonly clock: Clock;
  readonly maxAgeMs?: number;
  readonly onEvent?: WorkoutEventListener;
  readonly eventStalenessToleranceMs?: number;
}

function recoveryCompletedRecord(
  segment: TimelineSegment,
  segmentIndex: number,
  actualDurationMs: number,
): CompletedSegmentRecord {
  return {
    segmentIndex,
    segmentId: segment.id,
    protocol: segment.protocol,
    phase: segment.phase,
    round: segment.round,
    ...(segment.task !== undefined ? { task: segment.task } : {}),
    ...(segment.label !== undefined ? { label: segment.label } : {}),
    ...(segment.exerciseId !== undefined ? { exerciseId: segment.exerciseId } : {}),
    actualDurationMs,
    completionType: 'elapsed',
  };
}

function markPastSegmentEvents(
  processedIds: Set<string>,
  sessionId: string,
  segment: TimelineSegment,
  segmentIndex: number,
  durationMs: number,
  elapsedMs: number,
): void {
  for (const planned of planSegmentEvents(sessionId, segment, segmentIndex, durationMs)) {
    if (planned.triggerElapsedMs <= elapsedMs) {
      processedIds.add(planned.event.id);
    }
  }
}

/**
 * 从可序列化快照恢复运行时。
 * 恢复过程不会派发任何过去事件，只会把它们标记为已处理；未来事件按正常规则派发。
 */
export function restoreWorkoutRuntime(input: unknown, options: RestoreOptions): RestoreResult {
  const parsed = parseSessionSnapshot(input);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason, errors: parsed.errors };
  }
  const snapshot = parsed.snapshot;
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_SNAPSHOT_MAX_AGE_MS;
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) {
    return {
      ok: false,
      reason: 'INVALID_OPTIONS',
      errors: ['maxAgeMs 必须是非负安全整数'],
    };
  }
  if (
    options.eventStalenessToleranceMs !== undefined &&
    (!Number.isSafeInteger(options.eventStalenessToleranceMs) ||
      options.eventStalenessToleranceMs < 0)
  ) {
    return {
      ok: false,
      reason: 'INVALID_OPTIONS',
      errors: ['eventStalenessToleranceMs 必须是非负安全整数'],
    };
  }

  const rawWallNow = options.clock.wallNow();
  const rawMonotonicNow = options.clock.monotonicNow();
  if (
    !Number.isFinite(rawWallNow) ||
    rawWallNow < 0 ||
    !Number.isFinite(rawMonotonicNow) ||
    rawMonotonicNow < 0
  ) {
    return {
      ok: false,
      reason: 'INVALID_CLOCK',
      errors: ['Clock.monotonicNow() 与 Clock.wallNow() 必须返回非负有限数字'],
    };
  }
  const nowWallMs = Math.floor(rawWallNow);
  if (nowWallMs - snapshot.savedAtWallMs > maxAgeMs) {
    return {
      ok: false,
      reason: 'EXPIRED_SNAPSHOT',
      errors: [`快照已过期（保存于 ${snapshot.savedAtWallMs}，当前 ${nowWallMs}）`],
    };
  }

  const timeline = generateTimeline(snapshot.protocol);
  const warnings: RecoveryWarning[] = [];
  const processedIds = new Set(snapshot.processedEventIds);

  if (snapshot.status === 'running') {
    if (snapshot.anchorWallMs === null) {
      return { ok: false, reason: 'INVALID_SNAPSHOT', errors: ['running 快照缺少 anchorWallMs'] };
    }
    let wallDeltaMs = nowWallMs - snapshot.anchorWallMs;
    if (wallDeltaMs < 0) {
      warnings.push('WALL_CLOCK_MOVED_BACKWARD');
      wallDeltaMs = 0;
    }
    let index = snapshot.segmentIndex;
    let elapsedMs = snapshot.segmentElapsedMs + wallDeltaMs;
    let durationMs = snapshot.currentSegmentDurationMs;
    const completed = [...snapshot.completedSegments];

    for (;;) {
      const segment = timeline[index];
      if (!segment) {
        return { ok: false, reason: 'INVALID_SNAPSHOT', errors: ['segmentIndex 超出时间轴范围'] };
      }
      if (elapsedMs >= durationMs) {
        markPastSegmentEvents(
          processedIds,
          snapshot.sessionId,
          segment,
          index,
          durationMs,
          durationMs,
        );
        completed.push(recoveryCompletedRecord(segment, index, durationMs));
        const overflowMs = elapsedMs - durationMs;
        if (index >= timeline.length - 1) {
          processedIds.add(createWorkoutCompletedEvent(snapshot.sessionId, segment, index).id);
          warnings.push('WORKOUT_ENDED_DURING_ABSENCE');
          const session: WorkoutSession = {
            sessionId: snapshot.sessionId,
            workoutPlanId: snapshot.workoutPlanId,
            protocolKind: snapshot.protocol.kind,
            status: 'complete',
            segmentIndex: index,
            startedAtWallMs: snapshot.startedAtWallMs,
            pausedAtWallMs: null,
            totalPausedMs: snapshot.totalPausedMs,
            segmentAnchorMonotonicMs: null,
            segmentElapsedAtAnchorMs: durationMs,
            currentSegmentDurationMs: durationMs,
            currentRemainingMs: 0,
            completedSegments: completed,
            amrapProgress: snapshot.amrapProgress,
            processedEventIds: [...processedIds],
          };
          const runtime = createWorkoutRuntimeFromSession(
            runtimeOptionsFromSnapshot(snapshot, options),
            session,
            null,
          );
          return { ok: true, runtime, session: runtime.getSession(), warnings };
        }
        index += 1;
        const nextSegment = timeline[index];
        if (!nextSegment) {
          return { ok: false, reason: 'INVALID_SNAPSHOT', errors: ['时间轴不完整'] };
        }
        durationMs = nextSegment.endMs - nextSegment.startMs;
        elapsedMs = overflowMs;
        continue;
      }

      markPastSegmentEvents(
        processedIds,
        snapshot.sessionId,
        segment,
        index,
        durationMs,
        elapsedMs,
      );
      const session: WorkoutSession = {
        sessionId: snapshot.sessionId,
        workoutPlanId: snapshot.workoutPlanId,
        protocolKind: snapshot.protocol.kind,
        status: 'running',
        segmentIndex: index,
        startedAtWallMs: snapshot.startedAtWallMs,
        pausedAtWallMs: null,
        totalPausedMs: snapshot.totalPausedMs,
        segmentAnchorMonotonicMs: rawMonotonicNow,
        segmentElapsedAtAnchorMs: elapsedMs,
        currentSegmentDurationMs: durationMs,
        currentRemainingMs: durationMs - elapsedMs,
        completedSegments: completed,
        amrapProgress: snapshot.amrapProgress,
        processedEventIds: [...processedIds],
      };
      const runtime = createWorkoutRuntimeFromSession(
        runtimeOptionsFromSnapshot(snapshot, options),
        session,
        null,
      );
      return { ok: true, runtime, session: runtime.getSession(), warnings };
    }
  }

  if (snapshot.pausedAtWallMs === null) {
    return { ok: false, reason: 'INVALID_SNAPSHOT', errors: ['paused 快照缺少 pausedAtWallMs'] };
  }
  if (nowWallMs < snapshot.pausedAtWallMs || nowWallMs < snapshot.savedAtWallMs) {
    warnings.push('WALL_CLOCK_MOVED_BACKWARD');
  }
  const segment = timeline[snapshot.segmentIndex];
  if (!segment) {
    return { ok: false, reason: 'INVALID_SNAPSHOT', errors: ['segmentIndex 超出时间轴范围'] };
  }
  markPastSegmentEvents(
    processedIds,
    snapshot.sessionId,
    segment,
    snapshot.segmentIndex,
    snapshot.currentSegmentDurationMs,
    snapshot.segmentElapsedMs,
  );
  const session: WorkoutSession = {
    sessionId: snapshot.sessionId,
    workoutPlanId: snapshot.workoutPlanId,
    protocolKind: snapshot.protocol.kind,
    status: 'paused',
    segmentIndex: snapshot.segmentIndex,
    startedAtWallMs: snapshot.startedAtWallMs,
    pausedAtWallMs: snapshot.pausedAtWallMs,
    totalPausedMs: snapshot.totalPausedMs,
    segmentAnchorMonotonicMs: null,
    segmentElapsedAtAnchorMs: snapshot.segmentElapsedMs,
    currentSegmentDurationMs: snapshot.currentSegmentDurationMs,
    currentRemainingMs: snapshot.currentSegmentDurationMs - snapshot.segmentElapsedMs,
    completedSegments: snapshot.completedSegments,
    amrapProgress: snapshot.amrapProgress,
    processedEventIds: [...processedIds],
  };
  const runtime = createWorkoutRuntimeFromSession(
    runtimeOptionsFromSnapshot(snapshot, options),
    session,
    null,
  );
  return { ok: true, runtime, session: runtime.getSession(), warnings };
}

function runtimeOptionsFromSnapshot(
  snapshot: SessionSnapshot,
  options: RestoreOptions,
): WorkoutRuntimeOptions {
  const protocol: WorkoutProtocol = snapshot.protocol;
  return {
    sessionId: snapshot.sessionId,
    workoutPlanId: snapshot.workoutPlanId,
    protocol,
    clock: options.clock,
    ...(options.onEvent ? { onEvent: options.onEvent } : {}),
    ...(options.eventStalenessToleranceMs !== undefined
      ? { eventStalenessToleranceMs: options.eventStalenessToleranceMs }
      : {}),
  };
}
