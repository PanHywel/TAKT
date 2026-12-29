import type { WorkoutProtocolKind } from '../protocol/WorkoutProtocol';
import type { TimelinePhase } from '../../timer/timeline/TimelineSegment';

export type WorkoutSessionStatus = 'idle' | 'running' | 'paused' | 'complete' | 'cancelled';

export type CompletionType = 'elapsed' | 'skipped' | 'adjusted';

export interface CompletedSegmentRecord {
  readonly segmentIndex: number;
  readonly segmentId: string;
  readonly protocol: WorkoutProtocolKind;
  readonly phase: TimelinePhase;
  readonly round: number | null;
  readonly task?: string;
  readonly label?: string;
  readonly exerciseId?: string;
  readonly actualDurationMs: number;
  readonly completionType: CompletionType;
}

export interface AmrapProgress {
  readonly completedRounds: number;
  readonly exerciseProgress: Readonly<Record<string, number>>;
}

/**
 * 动态训练执行记录。与静态 WorkoutPlan 分离，运行状态不会写回计划。
 *
 * - segmentAnchorMonotonicMs 仅在当前页面 running 状态有效，绝不跨页面持久化。
 * - segmentElapsedAtAnchorMs：建立锚点时当前片段已消耗的时间；暂停时为冻结的已消耗时间。
 * - currentSegmentDurationMs：当前片段有效时长（可能被 ADJUST_TIME 调整）。
 */
export interface WorkoutSession {
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly protocolKind: WorkoutProtocolKind;
  readonly status: WorkoutSessionStatus;
  readonly segmentIndex: number;
  readonly startedAtWallMs: number | null;
  readonly pausedAtWallMs: number | null;
  readonly totalPausedMs: number;
  readonly segmentAnchorMonotonicMs: number | null;
  readonly segmentElapsedAtAnchorMs: number;
  readonly currentSegmentDurationMs: number;
  readonly currentRemainingMs: number;
  readonly completedSegments: readonly CompletedSegmentRecord[];
  readonly amrapProgress: AmrapProgress | null;
  readonly processedEventIds: readonly string[];
}
