import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../protocol/WorkoutProtocol';
import { FakeClock } from '../../timer/clock/FakeClock';
import { createWorkoutRuntime } from '../../timer/engine/WorkoutRuntime';
import { buildWorkoutSummary } from './WorkoutSummary';

const WALL = 1_700_000_000_000;

function makeRuntime(protocol: WorkoutProtocol, sessionId = 'sess-1') {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL });
  const runtime = createWorkoutRuntime({
    sessionId,
    workoutPlanId: 'plan-1',
    protocol,
    clock,
  });
  return { clock, runtime };
}

describe('buildWorkoutSummary', () => {
  it('自定义训练完整完成后统计计划/实际/工作/休息时长', () => {
    const protocol: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [
        { phase: 'work', durationMs: 10_000, label: '动作 A' },
        { phase: 'rest', durationMs: 5_000 },
        { phase: 'work', durationMs: 10_000 },
      ],
    };
    const { clock, runtime } = makeRuntime(protocol);
    runtime.dispatch({ type: 'START' });
    clock.advance(25_000);
    const session = runtime.update();
    expect(session.status).toBe('complete');

    const summary = buildWorkoutSummary({
      session,
      protocol,
      planName: '自定义间歇',
      endedAtWallMs: WALL + 25_000,
    });

    expect(summary).toMatchObject({
      planName: '自定义间歇',
      status: 'complete',
      plannedDurationMs: 25_000,
      wallElapsedMs: 25_000,
      effectiveTrainingMs: 25_000,
      workDurationMs: 20_000,
      restDurationMs: 5_000,
      readyDurationMs: 0,
      completedRounds: null,
      plannedRounds: null,
      completedStages: 3,
      skippedStages: 0,
      adjustedStages: 0,
      endedAtWallMs: WALL + 25_000,
    });
  });

  it('中途结束统计实际已进行的部分时长，不计入未完成阶段', () => {
    const protocol: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [
        { phase: 'work', durationMs: 10_000 },
        { phase: 'rest', durationMs: 5_000 },
      ],
    };
    const { clock, runtime } = makeRuntime(protocol);
    runtime.dispatch({ type: 'START' });
    clock.advance(3_000);
    runtime.dispatch({ type: 'CANCEL' });

    const summary = buildWorkoutSummary({
      session: runtime.getSession(),
      protocol,
      planName: '中途结束',
      endedAtWallMs: WALL + 4_000,
    });
    expect(summary).toMatchObject({
      status: 'cancelled',
      plannedDurationMs: 15_000,
      wallElapsedMs: 4_000,
      effectiveTrainingMs: 3_000,
      workDurationMs: 3_000,
      restDurationMs: 0,
      completedStages: 0,
    });
  });

  it('跳过阶段的实际耗时计入训练时长，但不计入完成阶段/轮数', () => {
    const protocol: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [
        { phase: 'work', durationMs: 10_000 },
        { phase: 'rest', durationMs: 5_000 },
        { phase: 'work', durationMs: 10_000 },
      ],
    };
    const { clock, runtime } = makeRuntime(protocol);
    runtime.dispatch({ type: 'START' });
    clock.advance(2_000);
    runtime.update();
    runtime.dispatch({ type: 'SKIP' });
    clock.advance(15_000);
    const session = runtime.update();
    expect(session.status).toBe('complete');

    const summary = buildWorkoutSummary({
      session,
      protocol,
      planName: '跳过测试',
      endedAtWallMs: WALL + 17_000,
    });
    expect(summary).toMatchObject({
      effectiveTrainingMs: 17_000,
      workDurationMs: 12_000,
      restDurationMs: 5_000,
      completedStages: 2,
      skippedStages: 1,
    });
  });

  it('PREVIOUS 回退后有效训练按当前执行路径统计，墙钟经过时间保留真实耗时', () => {
    const protocol: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [
        { phase: 'work', durationMs: 10_000 },
        { phase: 'rest', durationMs: 5_000 },
        { phase: 'work', durationMs: 10_000 },
      ],
    };
    const { clock, runtime } = makeRuntime(protocol);
    runtime.dispatch({ type: 'START' });
    clock.advance(10_000);
    runtime.update(); // 完成第一段，进入 rest
    runtime.dispatch({ type: 'PREVIOUS' }); // 回到第一段
    clock.advance(25_000); // 重新完成 work(10) + rest(5) + work(10)
    const session = runtime.update();
    expect(session.status).toBe('complete');

    const summary = buildWorkoutSummary({
      session,
      protocol,
      planName: '回退测试',
      endedAtWallMs: WALL + 35_000,
    });
    expect(summary).toMatchObject({
      wallElapsedMs: 35_000,
      effectiveTrainingMs: 25_000,
      workDurationMs: 20_000,
      restDurationMs: 5_000,
    });
  });

  it('HIIT 统计计划轮数与已完成轮数', () => {
    const protocol: WorkoutProtocol = {
      kind: 'hiit',
      rounds: 3,
      workMs: 10_000,
      restMs: 5_000,
      prepareMs: 0,
    };
    const { clock, runtime } = makeRuntime(protocol);
    runtime.dispatch({ type: 'START' });
    clock.advance(45_000);
    const session = runtime.update();
    const summary = buildWorkoutSummary({
      session,
      protocol,
      planName: 'HIIT',
      endedAtWallMs: WALL + 45_000,
    });
    expect(summary).toMatchObject({
      plannedDurationMs: 45_000,
      completedRounds: 3,
      plannedRounds: 3,
      completedStages: 6,
    });
  });

  it('EMOM 按窗口统计完成轮数与工作/休息时长', () => {
    const protocol: WorkoutProtocol = {
      kind: 'emom',
      rounds: 3,
      intervalMs: 10_000,
      task: '10 波比跳',
      prepareMs: 0,
    };
    const { clock, runtime } = makeRuntime(protocol);
    runtime.dispatch({ type: 'START' });
    clock.advance(10_000);
    runtime.update();
    clock.advance(5_000);
    runtime.update();
    runtime.dispatch({ type: 'SKIP' });
    clock.advance(10_000);
    const session = runtime.update();
    const summary = buildWorkoutSummary({
      session,
      protocol,
      planName: 'EMOM',
      endedAtWallMs: WALL + 25_000,
    });
    expect(summary).toMatchObject({
      plannedDurationMs: 30_000,
      effectiveTrainingMs: 25_000,
      workDurationMs: 25_000,
      restDurationMs: 0,
      completedRounds: 2,
      plannedRounds: 3,
      skippedStages: 1,
    });
  });

  it('AMRAP 使用用户记录的完成轮数，不虚构计划轮数', () => {
    const protocol: WorkoutProtocol = {
      kind: 'amrap',
      durationMs: 60_000,
      task: '5 引体向上',
      prepareMs: 0,
    };
    const { clock, runtime } = makeRuntime(protocol);
    runtime.dispatch({ type: 'START' });
    runtime.dispatch({ type: 'RECORD_AMRAP_ROUND' });
    runtime.dispatch({ type: 'RECORD_AMRAP_ROUND' });
    clock.advance(60_000);
    const session = runtime.update();
    const summary = buildWorkoutSummary({
      session,
      protocol,
      planName: 'AMRAP',
      endedAtWallMs: WALL + 60_000,
    });
    expect(summary).toMatchObject({
      plannedDurationMs: 60_000,
      completedRounds: 2,
      plannedRounds: null,
      effectiveTrainingMs: 60_000,
    });
  });

  it('Open Timer 无计划总时长，结束后的有效工作时间正确', () => {
    const protocol: WorkoutProtocol = {
      kind: 'open',
      prepareMs: 0,
    };
    const { clock, runtime } = makeRuntime(protocol);
    runtime.dispatch({ type: 'START' });
    clock.advance(5_000);
    runtime.dispatch({ type: 'CANCEL' });
    const summary = buildWorkoutSummary({
      session: runtime.getSession(),
      protocol,
      planName: 'Open Timer',
      endedAtWallMs: WALL + 5_000,
    });
    expect(summary).toMatchObject({
      status: 'cancelled',
      plannedDurationMs: null,
      effectiveTrainingMs: 5_000,
      workDurationMs: 5_000,
      completedRounds: null,
    });
  });
});
