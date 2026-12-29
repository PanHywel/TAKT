import type { WorkoutProtocol } from '../protocol/WorkoutProtocol';
import type { TimelinePhase } from '../../timer/timeline/TimelineSegment';
import { generateTimeline } from '../../timer/timeline/generateTimeline';
import type { WorkoutSession } from './WorkoutSession';

export type WorkoutSummaryStatus = 'complete' | 'cancelled';

/**
 * 训练统计规则（明确区分）：
 * - plannedDurationMs：计划时间轴总时长（Open Timer 为 null）。
 * - wallElapsedMs：开始到结束的墙钟经过时间（包含暂停/回退/后台）。
 * - effectiveTrainingMs：当前执行路径上实际经历的片段时长（work + rest + ready），
 *   包含跳过前的已用时间与被调整结束前的已用时间；不包含暂停时间；
 *   PREVIOUS 回退后的旧尝试不计入有效训练时间，但保留在 wallElapsedMs 中。
 * - work/rest/readyDurationMs：按阶段划分的实际时长。
 * - completedRounds：AMRAP 使用用户记录轮数；轮次协议统计非跳过的工作轮；无轮次概念为 null。
 */
export interface WorkoutSummary {
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly planName: string;
  readonly protocolKind: WorkoutProtocol['kind'];
  readonly status: WorkoutSummaryStatus;
  readonly plannedDurationMs: number | null;
  readonly wallElapsedMs: number;
  readonly effectiveTrainingMs: number;
  readonly workDurationMs: number;
  readonly restDurationMs: number;
  readonly readyDurationMs: number;
  readonly completedRounds: number | null;
  readonly plannedRounds: number | null;
  readonly completedStages: number;
  readonly skippedStages: number;
  readonly adjustedStages: number;
  readonly endedAtWallMs: number;
}

export interface BuildWorkoutSummaryInput {
  readonly session: WorkoutSession;
  readonly protocol: WorkoutProtocol;
  readonly planName: string;
  readonly endedAtWallMs: number;
}

function emptyPhaseDurations(): Record<TimelinePhase, number> {
  return { ready: 0, work: 0, rest: 0 };
}

export function buildWorkoutSummary(input: BuildWorkoutSummaryInput): WorkoutSummary {
  const { session, protocol, planName } = input;
  if (session.status !== 'complete' && session.status !== 'cancelled') {
    throw new RangeError('只能为 complete 或 cancelled 的 Session 生成训练总结');
  }
  const timeline = generateTimeline(protocol);
  const isOpenTimer = protocol.kind === 'open';
  const plannedDurationMs = isOpenTimer ? null : (timeline.at(-1)?.endMs ?? 0);

  const phaseDurations = emptyPhaseDurations();
  for (const record of session.completedSegments) {
    phaseDurations[record.phase] += record.actualDurationMs;
  }

  if (session.status === 'cancelled') {
    const currentSegment = timeline[session.segmentIndex];
    if (currentSegment) {
      const elapsed = Math.max(0, session.currentSegmentDurationMs - session.currentRemainingMs);
      phaseDurations[currentSegment.phase] += elapsed;
    }
  }

  const readyDurationMs = phaseDurations.ready;
  const workDurationMs = phaseDurations.work;
  const restDurationMs = phaseDurations.rest;
  const effectiveTrainingMs = readyDurationMs + workDurationMs + restDurationMs;

  const startedAtWallMs = session.startedAtWallMs ?? input.endedAtWallMs;
  const endedAtWallMs = Math.max(0, Math.floor(input.endedAtWallMs));
  const wallElapsedMs = Math.max(0, endedAtWallMs - startedAtWallMs);

  const completedSegments = session.completedSegments;
  const completedStages = completedSegments.filter(
    (record) => record.completionType !== 'skipped',
  ).length;
  const skippedStages = completedSegments.filter(
    (record) => record.completionType === 'skipped',
  ).length;
  const adjustedStages = completedSegments.filter(
    (record) => record.completionType === 'adjusted',
  ).length;

  const timelineRounds = timeline
    .map((segment) => segment.round)
    .filter((round): round is number => round !== null);
  const plannedRounds = isOpenTimer
    ? null
    : timelineRounds.length > 0
      ? Math.max(...timelineRounds)
      : null;

  let completedRounds: number | null;
  if (session.amrapProgress !== null) {
    completedRounds = session.amrapProgress.completedRounds;
  } else if (plannedRounds !== null) {
    const rounds = new Set<number>();
    for (const record of completedSegments) {
      if (record.phase === 'work' && record.round !== null && record.completionType !== 'skipped') {
        rounds.add(record.round);
      }
    }
    completedRounds = rounds.size;
  } else {
    completedRounds = null;
  }

  return {
    sessionId: session.sessionId,
    workoutPlanId: session.workoutPlanId,
    planName,
    protocolKind: protocol.kind,
    status: session.status,
    plannedDurationMs,
    wallElapsedMs,
    effectiveTrainingMs,
    workDurationMs,
    restDurationMs,
    readyDurationMs,
    completedRounds,
    plannedRounds,
    completedStages,
    skippedStages,
    adjustedStages,
    endedAtWallMs,
  };
}
