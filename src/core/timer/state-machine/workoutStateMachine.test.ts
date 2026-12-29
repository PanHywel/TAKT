import { describe, expect, it } from 'vitest';

import { generateTimeline } from '../timeline/generateTimeline';
import {
  createInitialWorkoutState,
  transitionWorkout,
  type WorkoutMachineEvent,
  type WorkoutMachineState,
  type WorkoutTransitionRejection,
  type WorkoutTransitionResult,
} from './workoutStateMachine';

const customTimeline = generateTimeline({
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 1_000 },
    { phase: 'rest', durationMs: 500 },
    { phase: 'work', durationMs: 1_000 },
  ],
});

const prepareTimeline = generateTimeline({
  kind: 'custom',
  prepareMs: 500,
  steps: [{ phase: 'work', durationMs: 1_000 }],
});

function acceptedState(result: WorkoutTransitionResult): WorkoutMachineState {
  expect(result.ok).toBe(true);
  return result.state;
}

function expectRejected(
  result: WorkoutTransitionResult,
  reason: WorkoutTransitionRejection,
  expectedState: WorkoutMachineState,
): void {
  expect(result.ok).toBe(false);
  expect(result.state).toEqual(expectedState);
  if (!result.ok) {
    expect(result.reason).toBe(reason);
  }
}

function start(timeline = customTimeline): WorkoutMachineState {
  const result = transitionWorkout(createInitialWorkoutState(), { type: 'START' }, timeline);
  expect(result.ok).toBe(true);
  return result.state;
}

describe('workoutStateMachine', () => {
  it('初始状态为 idle', () => {
    expect(createInitialWorkoutState()).toEqual({ status: 'idle' });
  });

  describe('START', () => {
    it('从 idle 启动并定位到第一个片段', () => {
      expect(start()).toEqual({ status: 'running', phase: 'work', segmentIndex: 0 });
    });

    it('时间轴以 READY 开头时进入 READY 阶段', () => {
      expect(start(prepareTimeline)).toEqual({
        status: 'running',
        phase: 'ready',
        segmentIndex: 0,
      });
    });

    it('拒绝空时间轴', () => {
      const idle = createInitialWorkoutState();
      expectRejected(transitionWorkout(idle, { type: 'START' }, []), 'EMPTY_TIMELINE', idle);
    });

    it('拒绝在已运行状态下重复 START', () => {
      const running = start();
      expectRejected(
        transitionWorkout(running, { type: 'START' }, customTimeline),
        'INVALID_TRANSITION',
        running,
      );
    });
  });

  describe('PAUSE / RESUME', () => {
    it('暂停保留当前阶段和片段索引，继续后恢复', () => {
      const running = start();
      const paused = acceptedState(transitionWorkout(running, { type: 'PAUSE' }, customTimeline));
      expect(paused).toEqual({ status: 'paused', phase: 'work', segmentIndex: 0 });

      const resumed = acceptedState(transitionWorkout(paused, { type: 'RESUME' }, customTimeline));
      expect(resumed).toEqual({ status: 'running', phase: 'work', segmentIndex: 0 });
    });

    it('在 REST 与 READY 阶段也可以暂停并保留阶段', () => {
      const running = start();
      const restState = acceptedState(
        transitionWorkout(running, { type: 'SEGMENT_COMPLETE' }, customTimeline),
      );
      const pausedRest = acceptedState(
        transitionWorkout(restState, { type: 'PAUSE' }, customTimeline),
      );
      expect(pausedRest).toEqual({ status: 'paused', phase: 'rest', segmentIndex: 1 });
      expect(
        acceptedState(transitionWorkout(pausedRest, { type: 'RESUME' }, customTimeline)),
      ).toEqual(restState);

      const readyRunning = start(prepareTimeline);
      const pausedReady = acceptedState(
        transitionWorkout(readyRunning, { type: 'PAUSE' }, prepareTimeline),
      );
      expect(pausedReady).toEqual({ status: 'paused', phase: 'ready', segmentIndex: 0 });
    });

    it('拒绝非法状态下的 PAUSE 与 RESUME', () => {
      const idle = createInitialWorkoutState();
      expectRejected(
        transitionWorkout(idle, { type: 'PAUSE' }, customTimeline),
        'INVALID_TRANSITION',
        idle,
      );
      expectRejected(
        transitionWorkout(idle, { type: 'RESUME' }, customTimeline),
        'INVALID_TRANSITION',
        idle,
      );

      const running = start();
      expectRejected(
        transitionWorkout(running, { type: 'RESUME' }, customTimeline),
        'INVALID_TRANSITION',
        running,
      );

      const paused = acceptedState(transitionWorkout(running, { type: 'PAUSE' }, customTimeline));
      expectRejected(
        transitionWorkout(paused, { type: 'PAUSE' }, customTimeline),
        'INVALID_TRANSITION',
        paused,
      );
    });

    it('不修改输入的原始状态对象', () => {
      const running = start();
      const snapshot = { ...running };
      transitionWorkout(running, { type: 'PAUSE' }, customTimeline);
      expect(running).toEqual(snapshot);
    });
  });

  describe('SEGMENT_COMPLETE 与 SKIP', () => {
    it('按时间轴顺序推进 READY -> WORK -> REST -> WORK -> COMPLETE', () => {
      const timeline = generateTimeline({
        kind: 'hiit',
        rounds: 2,
        workMs: 1_000,
        restMs: 500,
        prepareMs: 200,
      });

      let state = start(timeline);
      const visited: Array<[string, string, number]> = [
        [state.status, state.status === 'running' ? state.phase : '-', 0],
      ];

      for (let step = 0; step < timeline.length; step += 1) {
        state = acceptedState(transitionWorkout(state, { type: 'SEGMENT_COMPLETE' }, timeline));
        if (state.status === 'complete') {
          visited.push(['complete', '-', timeline.length]);
        } else if (state.status === 'running') {
          visited.push(['running', state.phase, state.segmentIndex]);
        }
      }

      expect(visited).toEqual([
        ['running', 'ready', 0],
        ['running', 'work', 1],
        ['running', 'rest', 2],
        ['running', 'work', 3],
        ['running', 'rest', 4],
        ['complete', '-', 5],
      ]);
      expect(state).toEqual({ status: 'complete' });
    });

    it('最后片段完成后进入 complete，不再有 phase/index 字段', () => {
      const running = start();
      const second = acceptedState(
        transitionWorkout(running, { type: 'SEGMENT_COMPLETE' }, customTimeline),
      );
      const last = acceptedState(
        transitionWorkout(second, { type: 'SEGMENT_COMPLETE' }, customTimeline),
      );
      expect(last).toEqual({ status: 'running', phase: 'work', segmentIndex: 2 });
      expect(
        acceptedState(transitionWorkout(last, { type: 'SEGMENT_COMPLETE' }, customTimeline)),
      ).toEqual({ status: 'complete' });
    });

    it('SKIP 前进到下一片段，最后一个片段被跳过时直接完成', () => {
      const running = start();
      const skipped = acceptedState(transitionWorkout(running, { type: 'SKIP' }, customTimeline));
      expect(skipped).toEqual({ status: 'running', phase: 'rest', segmentIndex: 1 });

      const last = acceptedState(transitionWorkout(skipped, { type: 'SKIP' }, customTimeline));
      expect(acceptedState(transitionWorkout(last, { type: 'SKIP' }, customTimeline))).toEqual({
        status: 'complete',
      });
    });

    it('拒绝在暂停或空闲状态下推进或跳过', () => {
      const idle = createInitialWorkoutState();
      expectRejected(
        transitionWorkout(idle, { type: 'SEGMENT_COMPLETE' }, customTimeline),
        'INVALID_TRANSITION',
        idle,
      );
      expectRejected(
        transitionWorkout(idle, { type: 'SKIP' }, customTimeline),
        'INVALID_TRANSITION',
        idle,
      );

      const paused = acceptedState(transitionWorkout(start(), { type: 'PAUSE' }, customTimeline));
      expectRejected(
        transitionWorkout(paused, { type: 'SEGMENT_COMPLETE' }, customTimeline),
        'INVALID_TRANSITION',
        paused,
      );
      expectRejected(
        transitionWorkout(paused, { type: 'SKIP' }, customTimeline),
        'INVALID_TRANSITION',
        paused,
      );
    });
  });

  describe('PREVIOUS', () => {
    it('回到上一个片段并恢复其阶段', () => {
      const running = start();
      const rest = acceptedState(
        transitionWorkout(running, { type: 'SEGMENT_COMPLETE' }, customTimeline),
      );
      const previous = acceptedState(transitionWorkout(rest, { type: 'PREVIOUS' }, customTimeline));
      expect(previous).toEqual({ status: 'running', phase: 'work', segmentIndex: 0 });

      const last = acceptedState(transitionWorkout(rest, { type: 'SKIP' }, customTimeline));
      expect(acceptedState(transitionWorkout(last, { type: 'PREVIOUS' }, customTimeline))).toEqual({
        status: 'running',
        phase: 'rest',
        segmentIndex: 1,
      });
    });

    it('在第一个片段时拒绝 PREVIOUS 且状态不变', () => {
      const running = start();
      expectRejected(
        transitionWorkout(running, { type: 'PREVIOUS' }, customTimeline),
        'NO_PREVIOUS_SEGMENT',
        running,
      );
    });

    it('拒绝在暂停或空闲状态下 PREVIOUS', () => {
      const idle = createInitialWorkoutState();
      expectRejected(
        transitionWorkout(idle, { type: 'PREVIOUS' }, customTimeline),
        'INVALID_TRANSITION',
        idle,
      );

      const paused = acceptedState(transitionWorkout(start(), { type: 'PAUSE' }, customTimeline));
      expectRejected(
        transitionWorkout(paused, { type: 'PREVIOUS' }, customTimeline),
        'INVALID_TRANSITION',
        paused,
      );
    });
  });

  describe('CANCEL', () => {
    it('运行中与暂停中都可以取消', () => {
      const running = start();
      expect(acceptedState(transitionWorkout(running, { type: 'CANCEL' }, customTimeline))).toEqual(
        {
          status: 'cancelled',
        },
      );

      const paused = acceptedState(transitionWorkout(running, { type: 'PAUSE' }, customTimeline));
      expect(acceptedState(transitionWorkout(paused, { type: 'CANCEL' }, customTimeline))).toEqual({
        status: 'cancelled',
      });
    });

    it('拒绝在 idle 状态下 CANCEL', () => {
      const idle = createInitialWorkoutState();
      expectRejected(
        transitionWorkout(idle, { type: 'CANCEL' }, customTimeline),
        'INVALID_TRANSITION',
        idle,
      );
    });
  });

  describe('终态保护', () => {
    const allEvents: readonly WorkoutMachineEvent[] = [
      { type: 'START' },
      { type: 'PAUSE' },
      { type: 'RESUME' },
      { type: 'SEGMENT_COMPLETE' },
      { type: 'SKIP' },
      { type: 'PREVIOUS' },
      { type: 'CANCEL' },
    ];

    it.each(allEvents)('complete 状态拒绝事件 $type', (event) => {
      const complete: WorkoutMachineState = { status: 'complete' };
      expectRejected(
        transitionWorkout(complete, event, customTimeline),
        'INVALID_TRANSITION',
        complete,
      );
    });

    it.each(allEvents)('cancelled 状态拒绝事件 $type', (event) => {
      const cancelled: WorkoutMachineState = { status: 'cancelled' };
      expectRejected(
        transitionWorkout(cancelled, event, customTimeline),
        'INVALID_TRANSITION',
        cancelled,
      );
    });
  });
});
