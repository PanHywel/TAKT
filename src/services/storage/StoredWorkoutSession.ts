import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import type { WorkoutSummary } from '../../core/domain/session/WorkoutSummary';
import type { StoredWorkoutSession } from './TaktDatabase';

export interface StoredSessionExtras {
  readonly planName?: string;
  readonly summary?: WorkoutSummary | null;
}

/**
 * Session 持久化记录自包含协议信息，不依赖用户之后可能被修改或删除的 WorkoutPlan。
 */
export function buildStoredWorkoutSession(
  session: WorkoutSession,
  protocol: WorkoutProtocol,
  nowWallMs: number,
  extras: StoredSessionExtras = {},
): StoredWorkoutSession {
  const updatedAtWallMs = Math.floor(nowWallMs);
  const isTerminal = session.status === 'complete' || session.status === 'cancelled';
  return {
    sessionId: session.sessionId,
    workoutPlanId: session.workoutPlanId,
    protocol,
    status: session.status,
    ...(extras.planName !== undefined ? { planName: extras.planName } : {}),
    startedAtWallMs: session.startedAtWallMs,
    endedAtWallMs: isTerminal ? updatedAtWallMs : null,
    totalPausedMs: session.totalPausedMs,
    completedSegments: session.completedSegments,
    amrapProgress: session.amrapProgress,
    ...(extras.summary !== undefined ? { summary: extras.summary } : {}),
    updatedAtWallMs,
  };
}
