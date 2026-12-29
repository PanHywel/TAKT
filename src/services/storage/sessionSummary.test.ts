import { describe, expect, it } from 'vitest';

import type { StoredWorkoutSession } from './TaktDatabase';
import { getStoredSessionSummary } from './sessionSummary';

const baseRecord: StoredWorkoutSession = {
  sessionId: 'session-old',
  workoutPlanId: 'plan-1',
  protocol: {
    kind: 'tabata',
    rounds: 2,
    workMs: 10_000,
    restMs: 5_000,
    prepareMs: 0,
  },
  status: 'complete',
  planName: '旧训练',
  startedAtWallMs: 1_000,
  endedAtWallMs: 31_000,
  totalPausedMs: 0,
  completedSegments: [
    {
      segmentIndex: 0,
      segmentId: 'tabata-round-1-work',
      protocol: 'tabata',
      phase: 'work',
      round: 1,
      actualDurationMs: 10_000,
      completionType: 'elapsed',
    },
    {
      segmentIndex: 1,
      segmentId: 'tabata-round-1-rest',
      protocol: 'tabata',
      phase: 'rest',
      round: 1,
      actualDurationMs: 5_000,
      completionType: 'elapsed',
    },
    {
      segmentIndex: 2,
      segmentId: 'tabata-round-2-work',
      protocol: 'tabata',
      phase: 'work',
      round: 2,
      actualDurationMs: 10_000,
      completionType: 'elapsed',
    },
    {
      segmentIndex: 3,
      segmentId: 'tabata-round-2-rest',
      protocol: 'tabata',
      phase: 'rest',
      round: 2,
      actualDurationMs: 5_000,
      completionType: 'elapsed',
    },
  ],
  amrapProgress: null,
  summary: null,
  updatedAtWallMs: 31_000,
};

describe('getStoredSessionSummary', () => {
  it('旧记录缺少 summary 时按存储字段兼容重建', () => {
    const summary = getStoredSessionSummary(baseRecord);
    expect(summary).toMatchObject({
      planName: '旧训练',
      status: 'complete',
      plannedDurationMs: 30_000,
      effectiveTrainingMs: 30_000,
      workDurationMs: 20_000,
      restDurationMs: 10_000,
      completedRounds: 2,
      plannedRounds: 2,
      completedStages: 4,
    });
  });

  it('优先返回已持久化的 summary，未终态记录返回 null', () => {
    const storedSummary = {
      ...getStoredSessionSummary(baseRecord)!,
      planName: '已保存总结',
    };
    expect(getStoredSessionSummary({ ...baseRecord, summary: storedSummary })).toBe(storedSummary);
    expect(getStoredSessionSummary({ ...baseRecord, status: 'running' })).toBeNull();
  });
});
