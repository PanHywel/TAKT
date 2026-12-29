import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../../domain/protocol/WorkoutProtocol';
import type { WorkoutEvent } from '../../events/WorkoutEvent';
import { FakeClock } from '../clock/FakeClock';
import { createWorkoutRuntime, type WorkoutRuntime } from './WorkoutRuntime';

function setup(protocol: WorkoutProtocol) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: 1_700_000_000_000 });
  const events: WorkoutEvent[] = [];
  const runtime = createWorkoutRuntime({
    sessionId: 'sess-1',
    workoutPlanId: 'plan-1',
    protocol,
    clock,
    onEvent: (event) => events.push(event),
  });
  return { clock, runtime, events };
}

function advance(clock: FakeClock, runtime: WorkoutRuntime, totalMs: number, stepMs = 100): void {
  let remaining = totalMs;
  while (remaining > 0) {
    const step = Math.min(stepMs, remaining);
    clock.advance(step);
    runtime.update();
    remaining -= step;
  }
}

function dispatchOk(runtime: WorkoutRuntime, command: Parameters<WorkoutRuntime['dispatch']>[0]) {
  const result = runtime.dispatch(command);
  expect(result.ok).toBe(true);
  return result.session;
}

function expectRejected(
  runtime: WorkoutRuntime,
  command: Parameters<WorkoutRuntime['dispatch']>[0],
  reason: string,
) {
  const result = runtime.dispatch(command);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason).toBe(reason);
  }
}

const emomProtocol: WorkoutProtocol = {
  kind: 'emom',
  rounds: 3,
  intervalMs: 10_000,
  task: '10 波比跳',
  prepareMs: 0,
};

const amrapProtocol: WorkoutProtocol = {
  kind: 'amrap',
  durationMs: 60_000,
  task: '5 引体向上 + 10 俯卧撑',
  prepareMs: 0,
};

describe('EMOM 运行时行为', () => {
  it('按窗口切换并记录每个窗口对应的任务，不生成固定 REST', () => {
    const { runtime, clock, events } = setup(emomProtocol);
    dispatchOk(runtime, { type: 'START' });

    expect(runtime.getTimeline()).toHaveLength(3);
    expect(runtime.getTimeline().every((segment) => segment.phase === 'work')).toBe(true);
    expect(runtime.getCurrentSegment()).toMatchObject({
      id: 'emom-round-1',
      round: 1,
      task: '10 波比跳',
    });

    advance(clock, runtime, 10_000);
    let session = runtime.getSession();
    expect(session.segmentIndex).toBe(1);
    expect(runtime.getCurrentSegment()).toMatchObject({
      id: 'emom-round-2',
      round: 2,
      task: '10 波比跳',
    });
    expect(session.completedSegments[0]).toMatchObject({
      segmentIndex: 0,
      round: 1,
      task: '10 波比跳',
      completionType: 'elapsed',
    });

    advance(clock, runtime, 20_000);
    session = runtime.getSession();
    expect(session.status).toBe('complete');
    expect(session.completedSegments.map((item) => [item.round, item.task])).toEqual([
      [1, '10 波比跳'],
      [2, '10 波比跳'],
      [3, '10 波比跳'],
    ]);
    expect(
      events.filter((event) => event.type === 'WORK_STARTED' && event.id.includes('emom-round')),
    ).toHaveLength(3);
  });

  it('SKIP / PREVIOUS 在 EMOM 窗口中切换时保留窗口任务语义', () => {
    const { runtime } = setup(emomProtocol);
    dispatchOk(runtime, { type: 'START' });

    const skipped = dispatchOk(runtime, { type: 'SKIP' });
    expect(skipped.segmentIndex).toBe(1);
    expect(skipped.completedSegments[0]).toMatchObject({
      segmentIndex: 0,
      completionType: 'skipped',
      task: '10 波比跳',
      round: 1,
    });

    const previous = dispatchOk(runtime, { type: 'PREVIOUS' });
    expect(previous.segmentIndex).toBe(0);
    expect(runtime.getCurrentSegment()).toMatchObject({
      id: 'emom-round-1',
      round: 1,
      task: '10 波比跳',
    });
  });
});

describe('AMRAP 运行时行为', () => {
  it('保持单个连续 WORK 时间窗口，不虚构轮次', () => {
    const { runtime, clock } = setup(amrapProtocol);
    const started = dispatchOk(runtime, { type: 'START' });

    expect(runtime.getTimeline()).toHaveLength(1);
    expect(runtime.getCurrentSegment()).toMatchObject({
      id: 'amrap-work',
      phase: 'work',
      round: null,
      task: '5 引体向上 + 10 俯卧撑',
    });
    expect(started.amrapProgress).toEqual({ completedRounds: 0, exerciseProgress: {} });
    expect(started.currentSegmentDurationMs).toBe(60_000);

    clock.advance(60_000);
    const completed = runtime.update();
    expect(completed.status).toBe('complete');
    expect(completed.completedSegments).toHaveLength(1);
    expect(completed.completedSegments[0]).toMatchObject({
      segmentId: 'amrap-work',
      round: null,
      task: '5 引体向上 + 10 俯卧撑',
      completionType: 'elapsed',
    });
  });

  it('支持记录已完成轮数与动作进度，并可在暂停时更新', () => {
    const { runtime } = setup(amrapProtocol);
    dispatchOk(runtime, { type: 'START' });

    let session = dispatchOk(runtime, { type: 'RECORD_AMRAP_ROUND' });
    expect(session.amrapProgress).toEqual({ completedRounds: 1, exerciseProgress: {} });

    session = dispatchOk(runtime, {
      type: 'UPDATE_AMRAP_EXERCISE_PROGRESS',
      exerciseId: 'pullup',
      completedCount: 5,
    });
    expect(session.amrapProgress).toEqual({
      completedRounds: 1,
      exerciseProgress: { pullup: 5 },
    });

    session = dispatchOk(runtime, {
      type: 'UPDATE_AMRAP_EXERCISE_PROGRESS',
      exerciseId: 'pullup',
      completedCount: 3,
    });
    expect(session.amrapProgress?.exerciseProgress.pullup).toBe(3);
  });

  it('AMRAP 进度命令在暂停时仍可记录', () => {
    const { runtime } = setup(amrapProtocol);
    dispatchOk(runtime, { type: 'START' });
    dispatchOk(runtime, { type: 'PAUSE' });
    expect(dispatchOk(runtime, { type: 'RECORD_AMRAP_ROUND' }).amrapProgress?.completedRounds).toBe(
      1,
    );
    expect(
      dispatchOk(runtime, {
        type: 'UPDATE_AMRAP_EXERCISE_PROGRESS',
        exerciseId: 'pushup',
        completedCount: 10,
      }).amrapProgress?.exerciseProgress.pushup,
    ).toBe(10);
  });

  it('非 AMRAP 协议拒绝进度命令，非法进度参数被拒绝', () => {
    const { runtime: emomRuntime } = setup(emomProtocol);
    dispatchOk(emomRuntime, { type: 'START' });
    expectRejected(emomRuntime, { type: 'RECORD_AMRAP_ROUND' }, 'NOT_AMRAP_PROTOCOL');
    expectRejected(
      emomRuntime,
      {
        type: 'UPDATE_AMRAP_EXERCISE_PROGRESS',
        exerciseId: 'pullup',
        completedCount: 1,
      },
      'NOT_AMRAP_PROTOCOL',
    );

    const { runtime } = setup(amrapProtocol);
    dispatchOk(runtime, { type: 'START' });
    expectRejected(
      runtime,
      { type: 'UPDATE_AMRAP_EXERCISE_PROGRESS', exerciseId: '  ', completedCount: 1 },
      'INVALID_AMRAP_PROGRESS',
    );
    expectRejected(
      runtime,
      { type: 'UPDATE_AMRAP_EXERCISE_PROGRESS', exerciseId: 'pullup', completedCount: -1 },
      'INVALID_AMRAP_PROGRESS',
    );
    expectRejected(
      runtime,
      { type: 'UPDATE_AMRAP_EXERCISE_PROGRESS', exerciseId: 'pullup', completedCount: 1.5 },
      'INVALID_AMRAP_PROGRESS',
    );
  });

  it('进度命令在 idle / complete 状态被拒绝', () => {
    const { runtime, clock } = setup(amrapProtocol);
    expectRejected(runtime, { type: 'RECORD_AMRAP_ROUND' }, 'INVALID_TRANSITION');
    dispatchOk(runtime, { type: 'START' });
    clock.advance(100_000);
    runtime.update();
    expectRejected(runtime, { type: 'RECORD_AMRAP_ROUND' }, 'INVALID_TRANSITION');
  });
});
