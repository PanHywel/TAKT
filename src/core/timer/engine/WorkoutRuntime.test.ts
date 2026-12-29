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

function setup(
  protocol: WorkoutProtocol = intervalProtocol,
  options: { eventStalenessToleranceMs?: number } = {},
) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
  const events: WorkoutEvent[] = [];
  const runtime = createWorkoutRuntime({
    sessionId: 'sess-1',
    workoutPlanId: 'plan-1',
    protocol,
    clock,
    onEvent: (event) => events.push(event),
    ...(options.eventStalenessToleranceMs !== undefined
      ? { eventStalenessToleranceMs: options.eventStalenessToleranceMs }
      : {}),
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

describe('WorkoutRuntime 基础运行', () => {
  it('创建时为 idle，状态不写回静态计划', () => {
    const { runtime } = setup();
    expect(runtime.getSession()).toEqual({
      sessionId: 'sess-1',
      workoutPlanId: 'plan-1',
      protocolKind: 'custom',
      status: 'idle',
      segmentIndex: -1,
      startedAtWallMs: null,
      pausedAtWallMs: null,
      totalPausedMs: 0,
      segmentAnchorMonotonicMs: null,
      segmentElapsedAtAnchorMs: 0,
      currentSegmentDurationMs: 0,
      currentRemainingMs: 0,
      completedSegments: [],
      amrapProgress: null,
      processedEventIds: [],
    });
    expect(runtime.getCurrentSegment()).toBeNull();
    expect(runtime.getTimeline()).toHaveLength(3);
    expect(intervalProtocol).toMatchObject({ kind: 'custom', prepareMs: 0 });
  });

  it('START 建立绝对时间锚点并触发当前片段开始事件', () => {
    const { runtime, clock, events } = setup();
    const session = dispatchOk(runtime, { type: 'START' });

    expect(session).toMatchObject({
      status: 'running',
      segmentIndex: 0,
      startedAtWallMs: WALL_START,
      segmentAnchorMonotonicMs: 0,
      segmentElapsedAtAnchorMs: 0,
      currentSegmentDurationMs: 10_000,
      currentRemainingMs: 10_000,
      pausedAtWallMs: null,
      totalPausedMs: 0,
      completedSegments: [],
    });
    expect(runtime.getCurrentSegment()).toMatchObject({ id: 'custom-step-1', phase: 'work' });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'WORK_STARTED',
      id: 'sess-1:work-start:custom-step-1',
      label: '第一组',
      round: null,
    });
    expect(session.processedEventIds).toContain('sess-1:work-start:custom-step-1');

    clock.advance(2_500);
    const updated = runtime.update();
    expect(updated.currentRemainingMs).toBe(7_500);
    expect(clock.wallNow()).toBe(WALL_START + 2_500);
  });

  it('连续运行按时间轴切换 WORK -> REST -> WORK -> COMPLETE 并记录已完成阶段', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });

    advance(clock, runtime, 10_000);
    let session = runtime.getSession();
    expect(session).toMatchObject({ status: 'running', segmentIndex: 1 });
    expect(runtime.getCurrentSegment()).toMatchObject({ id: 'custom-step-2', phase: 'rest' });
    expect(session.completedSegments).toHaveLength(1);
    expect(session.completedSegments[0]).toMatchObject({
      segmentIndex: 0,
      segmentId: 'custom-step-1',
      phase: 'work',
      round: null,
      actualDurationMs: 10_000,
      completionType: 'elapsed',
    });
    expect(session.currentRemainingMs).toBe(5_000);

    advance(clock, runtime, 5_000);
    session = runtime.getSession();
    expect(session.segmentIndex).toBe(2);
    expect(session.completedSegments).toHaveLength(2);
    expect(session.currentRemainingMs).toBe(10_000);

    advance(clock, runtime, 10_000);
    session = runtime.getSession();
    expect(session.status).toBe('complete');
    expect(session.currentRemainingMs).toBe(0);
    expect(session.segmentAnchorMonotonicMs).toBeNull();
    expect(session.completedSegments).toHaveLength(3);
    expect(runtime.getCurrentSegment()).toBeNull();

    expect(events.map((event) => event.type)).toEqual([
      'WORK_STARTED',
      'LAST_THREE_SECONDS',
      'LAST_THREE_SECONDS',
      'LAST_THREE_SECONDS',
      'SEGMENT_COMPLETED',
      'REST_STARTED',
      'LAST_THREE_SECONDS',
      'LAST_THREE_SECONDS',
      'LAST_THREE_SECONDS',
      'SEGMENT_COMPLETED',
      'WORK_STARTED',
      'LAST_THREE_SECONDS',
      'LAST_THREE_SECONDS',
      'LAST_THREE_SECONDS',
      'SEGMENT_COMPLETED',
      'WORKOUT_COMPLETED',
    ]);
    expect(
      events
        .filter((event) => event.type === 'LAST_THREE_SECONDS')
        .map((event) => (event.type === 'LAST_THREE_SECONDS' ? event.secondsRemaining : null)),
    ).toEqual([3, 2, 1, 3, 2, 1, 3, 2, 1]);
  });

  it('重复 update 在边界处不会重复触发事件', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(10_000);
    runtime.update();
    runtime.update();
    runtime.update();
    expect(events.filter((event) => event.type === 'SEGMENT_COMPLETED')).toHaveLength(1);
    expect(events.filter((event) => event.type === 'REST_STARTED')).toHaveLength(1);
    expect(new Set(runtime.getSession().processedEventIds).size).toBe(
      runtime.getSession().processedEventIds.length,
    );
  });
});

describe('暂停与恢复', () => {
  it('暂停冻结进度，恢复后重建锚点并累计暂停时长', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(2_500);

    const paused = dispatchOk(runtime, { type: 'PAUSE' });
    expect(paused).toMatchObject({
      status: 'paused',
      segmentAnchorMonotonicMs: null,
      pausedAtWallMs: WALL_START + 2_500,
      segmentElapsedAtAnchorMs: 2_500,
      currentRemainingMs: 7_500,
    });

    clock.advance(5_000);
    const stillPaused = runtime.update();
    expect(stillPaused.currentRemainingMs).toBe(7_500);
    expect(stillPaused.status).toBe('paused');

    const resumed = dispatchOk(runtime, { type: 'RESUME' });
    expect(resumed).toMatchObject({
      status: 'running',
      pausedAtWallMs: null,
      totalPausedMs: 5_000,
      segmentAnchorMonotonicMs: 7_500,
      segmentElapsedAtAnchorMs: 2_500,
      currentRemainingMs: 7_500,
    });

    clock.advance(1_000);
    expect(runtime.update().currentRemainingMs).toBe(6_500);
  });

  it('支持连续多次暂停并累计总暂停时长', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });

    clock.advance(1_000);
    dispatchOk(runtime, { type: 'PAUSE' });
    clock.advance(2_000);
    dispatchOk(runtime, { type: 'RESUME' });
    expect(runtime.getSession().totalPausedMs).toBe(2_000);

    clock.advance(1_000);
    dispatchOk(runtime, { type: 'PAUSE' });
    clock.advance(3_000);
    const resumed = dispatchOk(runtime, { type: 'RESUME' });
    expect(resumed.totalPausedMs).toBe(5_000);
    expect(resumed.currentRemainingMs).toBe(8_000);

    clock.advance(500);
    expect(runtime.update().currentRemainingMs).toBe(7_500);
  });

  it('暂停期间的进度冻结不受时间流逝影响，恢复后从冻结位置继续', () => {
    const protocol: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [{ phase: 'work', durationMs: 1_000 }],
    };
    const { runtime, clock } = setup(protocol);
    dispatchOk(runtime, { type: 'START' });
    clock.advance(900);
    runtime.update();
    dispatchOk(runtime, { type: 'PAUSE' });
    clock.advance(10_000);
    runtime.update();
    expect(runtime.getSession().currentRemainingMs).toBe(100);
    dispatchOk(runtime, { type: 'RESUME' });
    expect(runtime.getSession().status).toBe('running');
    clock.advance(100);
    expect(runtime.update().status).toBe('complete');
  });

  it('命令前的时钟推进会被同步处理，若已完成则 PAUSE 被拒绝', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(100_000);
    const result = runtime.dispatch({ type: 'PAUSE' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('INVALID_TRANSITION');
    }
    expect(runtime.getSession().status).toBe('complete');
  });

  it('快速连续非法操作返回拒绝且状态不变', () => {
    const { runtime } = setup();
    const start = dispatchOk(runtime, { type: 'START' });
    const secondStart = runtime.dispatch({ type: 'START' });
    expect(secondStart.ok).toBe(false);
    if (!secondStart.ok) {
      expect(secondStart.reason).toBe('INVALID_TRANSITION');
      expect(secondStart.session).toBe(start);
    }

    const resumeWhileRunning = runtime.dispatch({ type: 'RESUME' });
    expect(resumeWhileRunning.ok).toBe(false);

    dispatchOk(runtime, { type: 'PAUSE' });
    const paused = runtime.getSession();
    const pauseAgain = runtime.dispatch({ type: 'PAUSE' });
    expect(pauseAgain.ok).toBe(false);
    if (!pauseAgain.ok) {
      expect(pauseAgain.session).toBe(paused);
    }
    const skipWhilePaused = runtime.dispatch({ type: 'SKIP' });
    expect(skipWhilePaused.ok).toBe(false);
    const previousWhilePaused = runtime.dispatch({ type: 'PREVIOUS' });
    expect(previousWhilePaused.ok).toBe(false);
  });
});

describe('时钟语义与大幅推进', () => {
  it('运行中修改 wallNow 不影响基于 monotonicNow 的计时进度', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(2_000);
    clock.setWallNow(clock.wallNow() + 3_600_000);
    clock.advance(1_000);
    expect(runtime.update().currentRemainingMs).toBe(7_000);
  });

  it('暂停时长累计优先使用 monotonic 差值，不受 wallNow 跳变影响', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(1_000);
    dispatchOk(runtime, { type: 'PAUSE' });
    clock.advance(2_000);
    clock.setWallNow(clock.wallNow() - 60_000);
    const resumed = dispatchOk(runtime, { type: 'RESUME' });
    expect(resumed.totalPausedMs).toBe(2_000);
  });

  it('大幅时间推进跨越多个阶段时正确定位到最终片段', () => {
    const { runtime, clock } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(10_000 + 3_000); // 10s work + 3s rest
    const session = runtime.update();
    expect(session).toMatchObject({
      status: 'running',
      segmentIndex: 1,
      currentSegmentDurationMs: 5_000,
      currentRemainingMs: 2_000,
    });
    expect(session.completedSegments).toHaveLength(1);
    expect(session.completedSegments[0]).toMatchObject({
      segmentIndex: 0,
      actualDurationMs: 10_000,
      completionType: 'elapsed',
    });
  });

  it('大幅时间推进超过总时长时进入 complete 并补齐已完成阶段', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    events.length = 0;
    clock.advance(65_000);
    const session = runtime.update();
    expect(session.status).toBe('complete');
    expect(session.currentRemainingMs).toBe(0);
    expect(session.completedSegments).toHaveLength(3);
    expect(session.completedSegments.map((item) => item.segmentIndex)).toEqual([0, 1, 2]);
    expect(events.map((event) => event.type)).toEqual(['WORKOUT_COMPLETED']);

    runtime.update();
    expect(events.filter((event) => event.type === 'WORKOUT_COMPLETED')).toHaveLength(1);
  });

  it('大幅推进产生过期的倒数提醒不补播，但会记录为已处理', () => {
    const { runtime, clock, events } = setup();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(8_500);
    runtime.update();
    expect(events.map((event) => event.type)).toEqual(['WORK_STARTED']);
    const session = runtime.getSession();
    expect(session.currentRemainingMs).toBe(1_500);
    expect(session.processedEventIds).toContain('sess-1:countdown:custom-step-1:3');
    expect(session.processedEventIds).toContain('sess-1:countdown:custom-step-1:2');

    clock.advance(500); // 到达剩余 1000ms 的倒数点
    runtime.update();
    expect(events.map((event) => event.type)).toEqual(['WORK_STARTED', 'LAST_THREE_SECONDS']);
    const tick = events[1];
    if (tick?.type === 'LAST_THREE_SECONDS') {
      expect(tick.secondsRemaining).toBe(1);
      expect(tick.id).toBe('sess-1:countdown:custom-step-1:1');
    }
  });

  it('事件监听器抛错不影响计时与其他监听器', () => {
    const { runtime, clock, events } = setup();
    let throwing = true;
    runtime.addEventListener((event) => {
      if (throwing) {
        throw new Error('音频失败');
      }
      events.push(event);
    });
    runtime.addEventListener((event) => events.push(event));
    dispatchOk(runtime, { type: 'START' });
    expect(events.filter((event) => event.type === 'WORK_STARTED')).toHaveLength(2);

    throwing = false;
    clock.advance(10_000);
    const session = runtime.update();
    expect(session.segmentIndex).toBe(1);
    expect(events.filter((event) => event.type === 'REST_STARTED')).toHaveLength(3);
  });

  it('取消订阅后不再接收事件', () => {
    const { runtime, clock } = setup();
    const received: string[] = [];
    const unsubscribe = runtime.addEventListener((event) => received.push(event.id));
    unsubscribe();
    dispatchOk(runtime, { type: 'START' });
    clock.advance(10_000);
    runtime.update();
    expect(received).toEqual([]);
  });

  it('Clock 返回异常值（NaN / 负数）时拒绝继续推进', () => {
    const runtime = createWorkoutRuntime({
      sessionId: 'sess-bad-clock',
      workoutPlanId: 'plan-1',
      protocol: intervalProtocol,
      clock: { monotonicNow: () => Number.NaN, wallNow: () => WALL_START },
    });
    expect(() => runtime.dispatch({ type: 'START' })).toThrow(RangeError);

    const negativeWallRuntime = createWorkoutRuntime({
      sessionId: 'sess-bad-wall',
      workoutPlanId: 'plan-1',
      protocol: intervalProtocol,
      clock: { monotonicNow: () => 0, wallNow: () => -1 },
    });
    expect(() => negativeWallRuntime.dispatch({ type: 'START' })).toThrow(RangeError);
  });
});
