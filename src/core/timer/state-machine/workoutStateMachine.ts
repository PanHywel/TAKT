import type { TimelinePhase, TimelineSegment } from '../timeline/TimelineSegment';

/**
 * 纯训练状态机，不依赖 Clock、DOM 或浏览器 API。
 * 只描述状态与合法转换；时间推进、绝对时间锚点与事件互斥等由后续 Runtime 负责。
 */
export type WorkoutMachineState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'running';
      readonly phase: TimelinePhase;
      readonly segmentIndex: number;
    }
  | {
      readonly status: 'paused';
      readonly phase: TimelinePhase;
      readonly segmentIndex: number;
    }
  | { readonly status: 'complete' }
  | { readonly status: 'cancelled' };

export type WorkoutMachineEvent =
  | { readonly type: 'START' }
  | { readonly type: 'PAUSE' }
  | { readonly type: 'RESUME' }
  | { readonly type: 'SEGMENT_COMPLETE' }
  | { readonly type: 'SKIP' }
  | { readonly type: 'PREVIOUS' }
  | { readonly type: 'CANCEL' };

export type WorkoutTransitionRejection =
  'EMPTY_TIMELINE' | 'INVALID_TRANSITION' | 'NO_PREVIOUS_SEGMENT';

export type WorkoutTransitionResult =
  | { readonly ok: true; readonly state: WorkoutMachineState }
  | {
      readonly ok: false;
      readonly state: WorkoutMachineState;
      readonly reason: WorkoutTransitionRejection;
    };

function accept(state: WorkoutMachineState): WorkoutTransitionResult {
  return { ok: true, state };
}

function reject(
  state: WorkoutMachineState,
  reason: WorkoutTransitionRejection,
): WorkoutTransitionResult {
  return { ok: false, state, reason };
}

function runningAt(
  timeline: readonly TimelineSegment[],
  segmentIndex: number,
): WorkoutMachineState {
  const segment = timeline[segmentIndex];
  if (!segment) {
    throw new RangeError(`segmentIndex ${segmentIndex} 超出时间轴范围`);
  }
  return { status: 'running', phase: segment.phase, segmentIndex };
}

function advanceFrom(
  state: Extract<WorkoutMachineState, { status: 'running' }>,
  timeline: readonly TimelineSegment[],
): WorkoutMachineState {
  const nextIndex = state.segmentIndex + 1;
  if (nextIndex >= timeline.length) {
    return { status: 'complete' };
  }
  return runningAt(timeline, nextIndex);
}

export function createInitialWorkoutState(): WorkoutMachineState {
  return { status: 'idle' };
}

export function transitionWorkout(
  state: WorkoutMachineState,
  event: WorkoutMachineEvent,
  timeline: readonly TimelineSegment[],
): WorkoutTransitionResult {
  switch (event.type) {
    case 'START': {
      if (state.status !== 'idle') {
        return reject(state, 'INVALID_TRANSITION');
      }
      if (timeline.length === 0) {
        return reject(state, 'EMPTY_TIMELINE');
      }
      return accept(runningAt(timeline, 0));
    }

    case 'PAUSE': {
      if (state.status !== 'running') {
        return reject(state, 'INVALID_TRANSITION');
      }
      return accept({
        status: 'paused',
        phase: state.phase,
        segmentIndex: state.segmentIndex,
      });
    }

    case 'RESUME': {
      if (state.status !== 'paused') {
        return reject(state, 'INVALID_TRANSITION');
      }
      return accept({
        status: 'running',
        phase: state.phase,
        segmentIndex: state.segmentIndex,
      });
    }

    case 'SEGMENT_COMPLETE':
    case 'SKIP': {
      if (state.status !== 'running') {
        return reject(state, 'INVALID_TRANSITION');
      }
      return accept(advanceFrom(state, timeline));
    }

    case 'PREVIOUS': {
      if (state.status !== 'running') {
        return reject(state, 'INVALID_TRANSITION');
      }
      if (state.segmentIndex === 0) {
        return reject(state, 'NO_PREVIOUS_SEGMENT');
      }
      return accept(runningAt(timeline, state.segmentIndex - 1));
    }

    case 'CANCEL': {
      if (state.status !== 'running' && state.status !== 'paused') {
        return reject(state, 'INVALID_TRANSITION');
      }
      return accept({ status: 'cancelled' });
    }
  }
}
