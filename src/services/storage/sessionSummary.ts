import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import { buildWorkoutSummary, type WorkoutSummary } from '../../core/domain/session/WorkoutSummary';
import type { StoredWorkoutSession } from './TaktDatabase';

/**
 * 读取已持久化 Session 的总结；旧记录缺少 summary 时基于存储字段做兼容重建
 * （旧记录的取消片段部分时长无法恢复，仅统计已记录阶段）。
 */
export function getStoredSessionSummary(record: StoredWorkoutSession): WorkoutSummary | null {
  if (record.status !== 'complete' && record.status !== 'cancelled') {
    return null;
  }
  if (record.summary) {
    return record.summary;
  }
  const planName = record.planName ?? '训练记录';
  const pseudoSession: WorkoutSession = {
    sessionId: record.sessionId,
    workoutPlanId: record.workoutPlanId,
    protocolKind: record.protocol.kind,
    status: record.status,
    segmentIndex: 0,
    startedAtWallMs: record.startedAtWallMs,
    pausedAtWallMs: null,
    totalPausedMs: record.totalPausedMs,
    segmentAnchorMonotonicMs: null,
    segmentElapsedAtAnchorMs: 0,
    currentSegmentDurationMs: 0,
    currentRemainingMs: 0,
    completedSegments: record.completedSegments,
    amrapProgress: record.amrapProgress,
    processedEventIds: [],
  };
  return buildWorkoutSummary({
    session: pseudoSession,
    protocol: record.protocol,
    planName,
    endedAtWallMs: record.endedAtWallMs ?? record.updatedAtWallMs,
  });
}
