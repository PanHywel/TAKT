import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../../domain/protocol/WorkoutProtocol';
import type { WorkoutEvent } from '../../events/WorkoutEvent';
import { FakeClock } from '../clock/FakeClock';
import { createWorkoutRuntime, type WorkoutRuntime } from './WorkoutRuntime';

const intervalProtocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000, label: '第一组' },
    { phase: 'rest', durationMs: 5_000 },
    { phase: 'work', durationMs: 10_000, label: '第二组' },
  ],
};

const WALL_START = 1_700_000_000_000;

function setup(protocol: WorkoutProtocol = intervalProtocol) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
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
  const before = runtime.getSession();
  const result = runtime.dispatch(command);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason).toBe(reason);
    expect(result.session).toEqual(before);
  }
}

describe('SKIP', () => {
  it('跳过当前片段进入下一片段并记录 skipped', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(2_000);
    runtime.update();

    const skipped = dispatchOk(runtime, { type: 'SKIP' });
    expect(skipped).toMatchObject({
      status: 'running',
      segmentIndex: 1,
      segmentElapsedAtAnchorMs: 0,
      currentSegmentDurationMs: 5_000,
      currentRemainingMs: 5_000,
    });
    expect(skipped.completedSegments).toEqual([
      expect.objectContaining({
        segmentIndex: 0,
        segmentId: 'custom-step-1',
        completionType: 'skipped',
        actualDurationMs: 2_000,
      }),
    ]);
    expect(runtime.getCurrentSegment()).toMatchObject({ id: 'custom-step-2', phase: 'rest' });
    expect(events.at(-1)).toMatchObject({
      type: 'REST_STARTED',
      id: 'sess-1:rest-start:custom-step-2',
    });
    expect(events.some((event) => event.type === 'SEGMENT_COMPLETED')).toBe(false);
  });

  it('跳过最后一个片段直接完成训练并触发完成事件', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    advance(clock, runtime, 15_000); // 到第三个片段
    expect(runtime.getSession().segmentIndex).toBe(2);
    events.length = 0;

    const skipped = dispatchOk(runtime, { type: 'SKIP' });
    expect(skipped).toMatchObject({
      status: 'complete',
      segmentIndex: 2,
      currentRemainingMs: 0,
      segmentAnchorMonotonicMs: null,
    });
    expect(skipped.completedSegments.at(-1)).toMatchObject({
      segmentIndex: 2,
      completionType: 'skipped',
      actualDurationMs: 0,
    });
    expect(events.map((event) => event.type)).toEqual(['WORKOUT_COMPLETED']);
  });

  it('SKIP 在 idle / paused / complete 状态被拒绝', () => {
    const { runtime, clock } = setup();
    expectRejected(runtime, { type: 'SKIP' }, 'INVALID_TRANSITION');
    dispatchOk(runtime, { type: 'START' });
    dispatchOk(runtime, { type: 'PAUSE' });
    expectRejected(runtime, { type: 'SKIP' }, 'INVALID_TRANSITION');
    dispatchOk(runtime, { type: 'RESUME' });
    clock.advance(100_000);
    runtime.update();
    expectRejected(runtime, { type: 'SKIP' }, 'INVALID_TRANSITION');
  });
});

describe('PREVIOUS', () => {
  it('返回上一片段，重置其完整时长并清理不再完成的记录', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });
    advance(clock, runtime, 11_000); // 已进入 rest 片段
    expect(runtime.getSession()).toMatchObject({
      segmentIndex: 1,
      currentRemainingMs: 4_000,
    });

    const previous = dispatchOk(runtime, { type: 'PREVIOUS' });
    expect(previous).toMatchObject({
      status: 'running',
      segmentIndex: 0,
      segmentElapsedAtAnchorMs: 0,
      currentSegmentDurationMs: 10_000,
      currentRemainingMs: 10_000,
      completedSegments: [],
    });
    expect(runtime.getCurrentSegment()).toMatchObject({ id: 'custom-step-1', phase: 'work' });
  });

  it('在第一个片段时拒绝 PREVIOUS', () => {
    const { runtime } = setup();
    dispatchOk(runtime, { type: 'START' });
    expectRejected(runtime, { type: 'PREVIOUS' }, 'NO_PREVIOUS_SEGMENT');
  });

  it('PREVIOUS 在 idle / paused / complete 状态被拒绝', () => {
    const { runtime, clock } = setup();
    expectRejected(runtime, { type: 'PREVIOUS' }, 'INVALID_TRANSITION');
    dispatchOk(runtime, { type: 'START' });
    dispatchOk(runtime, { type: 'PAUSE' });
    expectRejected(runtime, { type: 'PREVIOUS' }, 'INVALID_TRANSITION');
    dispatchOk(runtime, { type: 'RESUME' });
    clock.advance(11_000);
    runtime.update();
    dispatchOk(runtime, { type: 'PREVIOUS' });
    clock.advance(100_000);
    runtime.update();
    expectRejected(runtime, { type: 'PREVIOUS' }, 'INVALID_TRANSITION');
  });

  it('PREVIOUS 回退后重新执行阶段会重新派发该阶段事件', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    dispatchOk(runtime, { type: 'SKIP' });
    expect(events.map((event) => event.type)).toEqual(['WORK_STARTED', 'REST_STARTED']);

    events.length = 0;
    dispatchOk(runtime, { type: 'PREVIOUS' });
    expect(events.map((event) => event.type)).toEqual(['WORK_STARTED']);

    events.length = 0;
    advance(clock, runtime, 10_000);
    expect(events.map((event) => event.type)).toEqual([
      'LAST_THREE_SECONDS',
      'LAST_THREE_SECONDS',
      'LAST_THREE_SECONDS',
      'SEGMENT_COMPLETED',
      'REST_STARTED',
    ]);
  });
});

describe('CANCEL', () => {
  it('running 与 paused 状态均可取消，取消后不再推进且无完成事件', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(1_000);
    const cancelled = dispatchOk(runtime, { type: 'CANCEL' });
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      segmentAnchorMonotonicMs: null,
      pausedAtWallMs: null,
    });
    events.length = 0;
    clock.advance(100_000);
    expect(runtime.update()).toEqual(cancelled);
    expect(events).toEqual([]);
    expect(runtime.getCurrentSegment()).toBeNull();
    expectRejected(runtime, { type: 'CANCEL' }, 'INVALID_TRANSITION');

    const second = setup();
    dispatchOk(second.runtime, { type: 'START' });
    dispatchOk(second.runtime, { type: 'PAUSE' });
    expect(dispatchOk(second.runtime, { type: 'CANCEL' }).status).toBe('cancelled');
  });

  it('idle 状态取消被拒绝', () => {
    const { runtime } = setup();
    expectRejected(runtime, { type: 'CANCEL' }, 'INVALID_TRANSITION');
  });
});

describe('快速连续操作', () => {
  it('连续 SKIP 两次后连续 PREVIOUS 两次回到起点并正确裁剪已完成记录', () => {
    const { runtime } = setup();
    dispatchOk(runtime, { type: 'START' });

    const afterSkip1 = dispatchOk(runtime, { type: 'SKIP' });
    expect(afterSkip1.segmentIndex).toBe(1);
    const afterSkip2 = dispatchOk(runtime, { type: 'SKIP' });
    expect(afterSkip2.segmentIndex).toBe(2);
    expect(afterSkip2.completedSegments.map((item) => item.segmentIndex)).toEqual([0, 1]);

    const afterPrevious1 = dispatchOk(runtime, { type: 'PREVIOUS' });
    expect(afterPrevious1).toMatchObject({
      status: 'running',
      segmentIndex: 1,
      currentRemainingMs: 5_000,
    });
    expect(afterPrevious1.completedSegments.map((item) => item.segmentIndex)).toEqual([0]);

    const afterPrevious2 = dispatchOk(runtime, { type: 'PREVIOUS' });
    expect(afterPrevious2).toMatchObject({
      status: 'running',
      segmentIndex: 0,
      currentRemainingMs: 10_000,
      completedSegments: [],
    });
    expectRejected(runtime, { type: 'PREVIOUS' }, 'NO_PREVIOUS_SEGMENT');
  });
});

describe('ADJUST_TIME', () => {
  it('增加与减少剩余时间会调整当前片段有效时长', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });
    advance(clock, runtime, 1_000);

    let session = dispatchOk(runtime, { type: 'ADJUST_TIME', deltaMs: 5_000 });
    expect(session).toMatchObject({
      status: 'running',
      currentSegmentDurationMs: 15_000,
      currentRemainingMs: 14_000,
      segmentElapsedAtAnchorMs: 1_000,
    });

    advance(clock, runtime, 1_000);
    expect(runtime.getSession().currentRemainingMs).toBe(13_000);

    session = dispatchOk(runtime, { type: 'ADJUST_TIME', deltaMs: -3_000 });
    expect(session).toMatchObject({
      currentSegmentDurationMs: 12_000,
      currentRemainingMs: 10_000,
      segmentElapsedAtAnchorMs: 2_000,
    });

    advance(clock, runtime, 1_000);
    expect(runtime.getSession().currentRemainingMs).toBe(9_000);
  });

  it('减少剩余时间到 0 或负数时立即结束当前片段并丢弃超出部分', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    advance(clock, runtime, 1_000);
    events.length = 0;

    const session = dispatchOk(runtime, { type: 'ADJUST_TIME', deltaMs: -20_000 });
    expect(session).toMatchObject({
      status: 'running',
      segmentIndex: 1,
      currentSegmentDurationMs: 5_000,
      currentRemainingMs: 5_000,
      segmentElapsedAtAnchorMs: 0,
    });
    expect(session.completedSegments).toEqual([
      expect.objectContaining({
        segmentIndex: 0,
        completionType: 'adjusted',
        actualDurationMs: 1_000,
      }),
    ]);
    expect(events.map((event) => event.type)).toEqual(['SEGMENT_COMPLETED', 'REST_STARTED']);
  });

  it('减少剩余时间恰好归零也完成当前片段，最后一个片段则完成训练', () => {
    const single: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [{ phase: 'work', durationMs: 5_000 }],
    };
    const { runtime, clock, events } = setup(single);
    dispatchOk(runtime, { type: 'START' });
    advance(clock, runtime, 2_000);
    events.length = 0;
    const session = dispatchOk(runtime, { type: 'ADJUST_TIME', deltaMs: -3_000 });
    expect(session.status).toBe('complete');
    expect(session.currentRemainingMs).toBe(0);
    expect(events.map((event) => event.type)).toEqual(['SEGMENT_COMPLETED', 'WORKOUT_COMPLETED']);
  });

  it('暂停时也可以调整剩余时间，调整后仍保持冻结', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(1_000);
    dispatchOk(runtime, { type: 'PAUSE' });

    const adjusted = dispatchOk(runtime, { type: 'ADJUST_TIME', deltaMs: 2_000 });
    expect(adjusted).toMatchObject({
      status: 'paused',
      currentSegmentDurationMs: 12_000,
      currentRemainingMs: 11_000,
      segmentElapsedAtAnchorMs: 1_000,
      segmentAnchorMonotonicMs: null,
    });
    clock.advance(3_000);
    runtime.update();
    expect(runtime.getSession().currentRemainingMs).toBe(11_000);

    dispatchOk(runtime, { type: 'RESUME' });
    clock.advance(1_000);
    expect(runtime.update().currentRemainingMs).toBe(10_000);
  });

  it('暂停时将剩余时间减到 0 会切换片段但仍保持暂停，并派发阶段完成事件', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(1_000);
    dispatchOk(runtime, { type: 'PAUSE' });
    events.length = 0;
    const adjusted = dispatchOk(runtime, { type: 'ADJUST_TIME', deltaMs: -9_000 });
    expect(adjusted).toMatchObject({
      status: 'paused',
      segmentIndex: 1,
      currentSegmentDurationMs: 5_000,
      currentRemainingMs: 5_000,
      segmentAnchorMonotonicMs: null,
    });
    expect(adjusted.completedSegments).toHaveLength(1);
    expect(events.map((event) => event.type)).toEqual(['SEGMENT_COMPLETED']);

    events.length = 0;
    dispatchOk(runtime, { type: 'RESUME' });
    expect(events.map((event) => event.type)).toEqual(['REST_STARTED']);

    clock.advance(1_000);
    expect(runtime.update().currentRemainingMs).toBe(4_000);
  });

  it('暂停时将最后片段剩余时间减到 0 仍派发阶段完成与训练完成事件', () => {
    const single: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [{ phase: 'work', durationMs: 5_000 }],
    };
    const { runtime, clock, events } = setup(single);
    dispatchOk(runtime, { type: 'START' });
    clock.advance(2_000);
    dispatchOk(runtime, { type: 'PAUSE' });
    events.length = 0;

    const adjusted = dispatchOk(runtime, { type: 'ADJUST_TIME', deltaMs: -3_000 });
    expect(adjusted.status).toBe('complete');
    expect(events.map((event) => event.type)).toEqual(['SEGMENT_COMPLETED', 'WORKOUT_COMPLETED']);
  });

  it('delta 为 0 是成功 no-op', () => {
    const { runtime } = setup();
    dispatchOk(runtime, { type: 'START' });
    const before = runtime.getSession();
    const after = dispatchOk(runtime, { type: 'ADJUST_TIME', deltaMs: 0 });
    expect(after).toEqual(before);
  });

  it('拒绝非法 delta（非整数、NaN、Infinity、非安全整数）', () => {
    const { runtime } = setup();
    dispatchOk(runtime, { type: 'START' });
    for (const deltaMs of [
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expectRejected(runtime, { type: 'ADJUST_TIME', deltaMs }, 'INVALID_ADJUSTMENT');
    }
  });

  it('ADJUST_TIME 在 idle / complete / cancelled 状态被拒绝', () => {
    const { runtime, clock } = setup();
    expectRejected(runtime, { type: 'ADJUST_TIME', deltaMs: 1_000 }, 'INVALID_TRANSITION');
    dispatchOk(runtime, { type: 'START' });
    clock.advance(100_000);
    runtime.update();
    expectRejected(runtime, { type: 'ADJUST_TIME', deltaMs: 1_000 }, 'INVALID_TRANSITION');

    const cancelled = setup();
    dispatchOk(cancelled.runtime, { type: 'START' });
    dispatchOk(cancelled.runtime, { type: 'CANCEL' });
    expectRejected(
      cancelled.runtime,
      { type: 'ADJUST_TIME', deltaMs: 1_000 },
      'INVALID_TRANSITION',
    );
  });
});
