import {
  InvalidWorkoutProtocolError,
  validateWorkoutProtocol,
  type WorkoutProtocol,
} from '../../domain/protocol/WorkoutProtocol';
import type {
  AmrapProgress,
  CompletedSegmentRecord,
  CompletionType,
  WorkoutSession,
} from '../../domain/session/WorkoutSession';
import { isNonBlankString, isNonNegativeInteger } from '../../domain/validation';
import {
  createSegmentCompletedEvent,
  createWorkoutCompletedEvent,
  getSegmentEventIds,
  planSegmentEvents,
  type WorkoutEvent,
} from '../../events/WorkoutEvent';
import {
  WorkoutEventScheduler,
  type WorkoutEventListener,
} from '../../events/WorkoutEventScheduler';
import type { Clock } from '../clock/Clock';
import type { WorkoutCommand } from '../commands/WorkoutCommand';
import { createSessionSnapshot, type SessionSnapshot } from '../recovery/SessionSnapshot';
import {
  transitionWorkout,
  type WorkoutMachineState,
  type WorkoutTransitionRejection,
} from '../state-machine/workoutStateMachine';
import type { TimelineSegment } from '../timeline/TimelineSegment';
import { generateTimeline } from '../timeline/generateTimeline';
import { validateTimeline } from '../timeline/validateTimeline';

export const DEFAULT_EVENT_STALENESS_TOLERANCE_MS = 250;

export type RuntimeRejectionReason =
  | WorkoutTransitionRejection
  | 'INVALID_ADJUSTMENT'
  | 'NOT_AMRAP_PROTOCOL'
  | 'INVALID_AMRAP_PROGRESS';

export type RuntimeCommandResult =
  | { readonly ok: true; readonly session: WorkoutSession }
  | {
      readonly ok: false;
      readonly session: WorkoutSession;
      readonly reason: RuntimeRejectionReason;
    };

export interface WorkoutRuntimeOptions {
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly protocol: WorkoutProtocol;
  readonly clock: Clock;
  readonly onEvent?: WorkoutEventListener;
  /** 事件触发时间过期容差；超过该延迟的事件只标记已处理、不派发。默认 250ms。 */
  readonly eventStalenessToleranceMs?: number;
}

export interface WorkoutRuntime {
  getSession(): WorkoutSession;
  getTimeline(): readonly TimelineSegment[];
  getCurrentSegment(): TimelineSegment | null;
  update(): WorkoutSession;
  dispatch(command: WorkoutCommand): RuntimeCommandResult;
  createSnapshot(): SessionSnapshot | null;
  addEventListener(listener: WorkoutEventListener): () => void;
}

interface EventCandidate {
  readonly event: WorkoutEvent;
  readonly absoluteTriggerMs: number;
}

function segmentDurationMs(segment: TimelineSegment): number {
  return segment.endMs - segment.startMs;
}

function sumCompletedMs(records: readonly CompletedSegmentRecord[]): number {
  return records.reduce((total, record) => total + record.actualDurationMs, 0);
}

function createIdleSession(
  sessionId: string,
  workoutPlanId: string,
  protocol: WorkoutProtocol,
): WorkoutSession {
  return {
    sessionId,
    workoutPlanId,
    protocolKind: protocol.kind,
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
    amrapProgress: protocol.kind === 'amrap' ? { completedRounds: 0, exerciseProgress: {} } : null,
    processedEventIds: [],
  };
}

function completedRecord(
  segment: TimelineSegment,
  segmentIndex: number,
  actualDurationMs: number,
  completionType: CompletionType,
): CompletedSegmentRecord {
  return {
    segmentIndex,
    segmentId: segment.id,
    protocol: segment.protocol,
    phase: segment.phase,
    round: segment.round,
    ...(segment.task !== undefined ? { task: segment.task } : {}),
    ...(segment.label !== undefined ? { label: segment.label } : {}),
    ...(segment.exerciseId !== undefined ? { exerciseId: segment.exerciseId } : {}),
    actualDurationMs,
    completionType,
  };
}

interface PreparedOptions {
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly protocol: WorkoutProtocol;
  readonly timeline: readonly TimelineSegment[];
  readonly clock: Clock;
  readonly stalenessToleranceMs: number;
}

function prepareOptions(options: WorkoutRuntimeOptions): PreparedOptions {
  if (!isNonBlankString(options.sessionId) || !isNonBlankString(options.workoutPlanId)) {
    throw new Error('sessionId 与 workoutPlanId 不能为空');
  }
  const protocolResult = validateWorkoutProtocol(options.protocol);
  if (!protocolResult.valid) {
    throw new InvalidWorkoutProtocolError(protocolResult.errors);
  }
  const timeline = generateTimeline(options.protocol);
  const timelineResult = validateTimeline(timeline);
  if (!timelineResult.valid) {
    throw new Error(`生成的时间轴非法: ${timelineResult.errors.join('；')}`);
  }
  const tolerance = options.eventStalenessToleranceMs ?? DEFAULT_EVENT_STALENESS_TOLERANCE_MS;
  if (!Number.isSafeInteger(tolerance) || tolerance < 0) {
    throw new RangeError('eventStalenessToleranceMs 必须是非负安全整数');
  }
  return {
    sessionId: options.sessionId,
    workoutPlanId: options.workoutPlanId,
    protocol: options.protocol,
    timeline,
    clock: options.clock,
    stalenessToleranceMs: tolerance,
  };
}

export function createWorkoutRuntime(options: WorkoutRuntimeOptions): WorkoutRuntime {
  const prepared = prepareOptions(options);
  const session = createIdleSession(prepared.sessionId, prepared.workoutPlanId, prepared.protocol);
  return new WorkoutRuntimeImpl(prepared, session, null, options.onEvent);
}

/** 供恢复模块使用：以已恢复的 Session 状态构造运行时。 */
export function createWorkoutRuntimeFromSession(
  options: WorkoutRuntimeOptions,
  restoredSession: WorkoutSession,
  pausedAtMonotonicMs: number | null = null,
): WorkoutRuntime {
  const prepared = prepareOptions(options);
  return new WorkoutRuntimeImpl(prepared, restoredSession, pausedAtMonotonicMs, options.onEvent);
}

class WorkoutRuntimeImpl implements WorkoutRuntime {
  private readonly sessionId: string;
  private readonly protocol: WorkoutProtocol;
  private readonly timeline: readonly TimelineSegment[];
  private readonly clock: Clock;
  private readonly scheduler: WorkoutEventScheduler;
  private readonly stalenessToleranceMs: number;
  private session: WorkoutSession;
  private pausedAtMonotonicMs: number | null;

  constructor(
    prepared: PreparedOptions,
    initialSession: WorkoutSession,
    pausedAtMonotonicMs: number | null,
    onEvent?: WorkoutEventListener,
  ) {
    this.sessionId = prepared.sessionId;
    this.protocol = prepared.protocol;
    this.timeline = prepared.timeline;
    this.clock = prepared.clock;
    this.stalenessToleranceMs = prepared.stalenessToleranceMs;
    this.scheduler = new WorkoutEventScheduler(initialSession.processedEventIds);
    this.session = initialSession;
    this.pausedAtMonotonicMs = pausedAtMonotonicMs;
    if (onEvent) {
      this.scheduler.addEventListener(onEvent);
    }
  }

  getSession(): WorkoutSession {
    return this.session;
  }

  getTimeline(): readonly TimelineSegment[] {
    return this.timeline;
  }

  getCurrentSegment(): TimelineSegment | null {
    if (this.session.status !== 'running' && this.session.status !== 'paused') {
      return null;
    }
    return this.timeline[this.session.segmentIndex] ?? null;
  }

  addEventListener(listener: WorkoutEventListener): () => void {
    return this.scheduler.addEventListener(listener);
  }

  createSnapshot(): SessionSnapshot | null {
    this.update();
    return createSessionSnapshot(this.session, this.protocol, this.wallNowMs());
  }

  update(): WorkoutSession {
    if (this.session.status !== 'running') {
      return this.session;
    }
    const nowMono = this.monotonicNow();
    const anchorMono = this.session.segmentAnchorMonotonicMs;
    if (anchorMono === null) {
      throw new Error('running 状态的 Session 缺少 monotonic 锚点');
    }
    const monoDelta = Math.max(0, Math.floor(nowMono - anchorMono));
    let elapsedMs = Math.max(0, this.session.segmentElapsedAtAnchorMs + monoDelta);
    let index = this.session.segmentIndex;
    let durationMs = this.session.currentSegmentDurationMs;
    const completed = [...this.session.completedSegments];
    const candidates: EventCandidate[] = [];
    let reanchored = false;

    for (;;) {
      const segment = this.requireSegment(index);
      const segmentStartActiveMs = sumCompletedMs(completed);
      if (elapsedMs >= durationMs) {
        this.collectDueEvents(
          segment,
          index,
          durationMs,
          durationMs,
          segmentStartActiveMs,
          candidates,
        );
        completed.push(completedRecord(segment, index, durationMs, 'elapsed'));
        const overflowMs = elapsedMs - durationMs;

        if (index >= this.timeline.length - 1) {
          const totalActiveMs = sumCompletedMs(completed);
          this.acceptManualEvent(
            createWorkoutCompletedEvent(this.sessionId, segment, index),
            totalActiveMs,
            candidates,
          );
          const finalActiveNowMs = totalActiveMs + overflowMs;
          this.setSession({
            ...this.session,
            status: 'complete',
            segmentIndex: index,
            segmentAnchorMonotonicMs: null,
            segmentElapsedAtAnchorMs: durationMs,
            currentSegmentDurationMs: durationMs,
            currentRemainingMs: 0,
            pausedAtWallMs: null,
            completedSegments: completed,
          });
          this.pausedAtMonotonicMs = null;
          this.dispatchCandidates(candidates, finalActiveNowMs);
          return this.session;
        }

        index += 1;
        const nextSegment = this.requireSegment(index);
        durationMs = segmentDurationMs(nextSegment);
        elapsedMs = overflowMs;
        reanchored = true;
        continue;
      }

      this.collectDueEvents(
        segment,
        index,
        durationMs,
        elapsedMs,
        segmentStartActiveMs,
        candidates,
      );
      const finalActiveNowMs = sumCompletedMs(completed) + elapsedMs;
      this.setSession({
        ...this.session,
        status: 'running',
        segmentIndex: index,
        segmentAnchorMonotonicMs: reanchored ? nowMono : anchorMono,
        segmentElapsedAtAnchorMs: reanchored ? elapsedMs : this.session.segmentElapsedAtAnchorMs,
        currentSegmentDurationMs: durationMs,
        currentRemainingMs: durationMs - elapsedMs,
        pausedAtWallMs: null,
        completedSegments: completed,
      });
      this.dispatchCandidates(candidates, finalActiveNowMs);
      return this.session;
    }
  }

  dispatch(command: WorkoutCommand): RuntimeCommandResult {
    switch (command.type) {
      case 'START':
        return this.handleStart();
      case 'PAUSE':
        return this.handlePause();
      case 'RESUME':
        return this.handleResume();
      case 'SKIP':
        return this.handleSkip();
      case 'PREVIOUS':
        return this.handlePrevious();
      case 'CANCEL':
        return this.handleCancel();
      case 'ADJUST_TIME':
        return this.handleAdjustTime(command.deltaMs);
      case 'RECORD_AMRAP_ROUND':
        return this.handleRecordAmrapRound();
      case 'UPDATE_AMRAP_EXERCISE_PROGRESS':
        return this.handleUpdateAmrapExerciseProgress(command.exerciseId, command.completedCount);
    }
  }

  private handleStart(): RuntimeCommandResult {
    const transition = transitionWorkout(this.toMachineState(), { type: 'START' }, this.timeline);
    if (!transition.ok) {
      return this.fail(transition.reason);
    }
    const firstSegment = this.requireSegment(0);
    const durationMs = segmentDurationMs(firstSegment);
    const nowMono = this.monotonicNow();
    const startedAtWallMs = this.wallNowMs();
    const candidates: EventCandidate[] = [];
    this.collectDueEvents(firstSegment, 0, durationMs, 0, 0, candidates);
    this.setSession({
      ...this.session,
      status: 'running',
      segmentIndex: 0,
      startedAtWallMs,
      pausedAtWallMs: null,
      totalPausedMs: 0,
      segmentAnchorMonotonicMs: nowMono,
      segmentElapsedAtAnchorMs: 0,
      currentSegmentDurationMs: durationMs,
      currentRemainingMs: durationMs,
      completedSegments: [],
      amrapProgress:
        this.protocol.kind === 'amrap' ? { completedRounds: 0, exerciseProgress: {} } : null,
    });
    this.pausedAtMonotonicMs = null;
    this.dispatchCandidates(candidates, 0);
    return this.ok();
  }

  private handlePause(): RuntimeCommandResult {
    if (this.session.status === 'running') {
      this.update();
    }
    const transition = transitionWorkout(this.toMachineState(), { type: 'PAUSE' }, this.timeline);
    if (!transition.ok) {
      return this.fail(transition.reason);
    }
    const elapsedMs = this.currentElapsedMs();
    const nowMono = this.monotonicNow();
    const nowWallMs = this.wallNowMs();
    this.setSession({
      ...this.session,
      status: 'paused',
      segmentAnchorMonotonicMs: null,
      segmentElapsedAtAnchorMs: elapsedMs,
      pausedAtWallMs: nowWallMs,
    });
    this.pausedAtMonotonicMs = nowMono;
    return this.ok();
  }

  private handleResume(): RuntimeCommandResult {
    const transition = transitionWorkout(this.toMachineState(), { type: 'RESUME' }, this.timeline);
    if (!transition.ok) {
      return this.fail(transition.reason);
    }
    const elapsedMs = this.currentElapsedMs();
    const nowMono = this.monotonicNow();
    const nowWallMs = this.wallNowMs();
    let pausedDeltaMs = 0;
    if (this.pausedAtMonotonicMs !== null) {
      pausedDeltaMs = Math.max(0, Math.floor(nowMono - this.pausedAtMonotonicMs));
    } else if (this.session.pausedAtWallMs !== null) {
      pausedDeltaMs = Math.max(0, nowWallMs - this.session.pausedAtWallMs);
    }
    this.setSession({
      ...this.session,
      status: 'running',
      pausedAtWallMs: null,
      totalPausedMs: this.session.totalPausedMs + pausedDeltaMs,
      segmentAnchorMonotonicMs: nowMono,
      segmentElapsedAtAnchorMs: elapsedMs,
    });
    this.pausedAtMonotonicMs = null;
    this.update();
    return this.ok();
  }

  private handleSkip(): RuntimeCommandResult {
    if (this.session.status === 'running') {
      this.update();
    }
    const transition = transitionWorkout(this.toMachineState(), { type: 'SKIP' }, this.timeline);
    if (!transition.ok) {
      return this.fail(transition.reason);
    }
    const currentIndex = this.session.segmentIndex;
    const currentSegment = this.requireSegment(currentIndex);
    const elapsedMs = this.currentElapsedMs();
    const completed = [
      ...this.session.completedSegments,
      completedRecord(currentSegment, currentIndex, elapsedMs, 'skipped'),
    ];
    const activeNowMs = sumCompletedMs(completed);
    const candidates: EventCandidate[] = [];
    const nowMono = this.monotonicNow();

    if (transition.state.status === 'complete') {
      this.acceptManualEvent(
        createWorkoutCompletedEvent(this.sessionId, currentSegment, currentIndex),
        activeNowMs,
        candidates,
      );
      this.setSession({
        ...this.session,
        status: 'complete',
        segmentIndex: currentIndex,
        segmentAnchorMonotonicMs: null,
        segmentElapsedAtAnchorMs: elapsedMs,
        currentRemainingMs: 0,
        pausedAtWallMs: null,
        completedSegments: completed,
      });
      this.pausedAtMonotonicMs = null;
      this.dispatchCandidates(candidates, activeNowMs);
      return this.ok();
    }

    if (transition.state.status !== 'running') {
      return this.fail('INVALID_TRANSITION');
    }
    const nextIndex = transition.state.segmentIndex;
    const nextSegment = this.requireSegment(nextIndex);
    const nextDurationMs = segmentDurationMs(nextSegment);
    this.collectDueEvents(nextSegment, nextIndex, nextDurationMs, 0, activeNowMs, candidates);
    this.setSession({
      ...this.session,
      status: 'running',
      segmentIndex: nextIndex,
      segmentAnchorMonotonicMs: nowMono,
      segmentElapsedAtAnchorMs: 0,
      currentSegmentDurationMs: nextDurationMs,
      currentRemainingMs: nextDurationMs,
      pausedAtWallMs: null,
      completedSegments: completed,
    });
    this.dispatchCandidates(candidates, activeNowMs);
    return this.ok();
  }

  private handlePrevious(): RuntimeCommandResult {
    if (this.session.status === 'running') {
      this.update();
    }
    const transition = transitionWorkout(
      this.toMachineState(),
      { type: 'PREVIOUS' },
      this.timeline,
    );
    if (!transition.ok) {
      return this.fail(transition.reason);
    }
    if (transition.state.status !== 'running') {
      return this.fail('INVALID_TRANSITION');
    }
    const newIndex = transition.state.segmentIndex;
    const targetSegment = this.requireSegment(newIndex);
    const durationMs = segmentDurationMs(targetSegment);
    const pruned = this.session.completedSegments.filter(
      (record) => record.segmentIndex < newIndex,
    );
    const activeStartMs = sumCompletedMs(pruned);
    const candidates: EventCandidate[] = [];
    const nowMono = this.monotonicNow();
    for (let index = newIndex; index < this.timeline.length; index += 1) {
      this.scheduler.removeProcessed(
        getSegmentEventIds(this.sessionId, this.requireSegment(index)),
      );
    }
    this.collectDueEvents(targetSegment, newIndex, durationMs, 0, activeStartMs, candidates);
    this.setSession({
      ...this.session,
      status: 'running',
      segmentIndex: newIndex,
      segmentAnchorMonotonicMs: nowMono,
      segmentElapsedAtAnchorMs: 0,
      currentSegmentDurationMs: durationMs,
      currentRemainingMs: durationMs,
      pausedAtWallMs: null,
      completedSegments: pruned,
    });
    this.dispatchCandidates(candidates, activeStartMs);
    return this.ok();
  }

  private handleCancel(): RuntimeCommandResult {
    if (this.session.status === 'running') {
      this.update();
    }
    const transition = transitionWorkout(this.toMachineState(), { type: 'CANCEL' }, this.timeline);
    if (!transition.ok) {
      return this.fail(transition.reason);
    }
    this.setSession({
      ...this.session,
      status: 'cancelled',
      segmentAnchorMonotonicMs: null,
      pausedAtWallMs: null,
    });
    this.pausedAtMonotonicMs = null;
    return this.ok();
  }

  private handleAdjustTime(deltaMs: number): RuntimeCommandResult {
    if (!Number.isSafeInteger(deltaMs)) {
      return this.fail('INVALID_ADJUSTMENT');
    }
    if (this.session.status === 'running') {
      this.update();
    }
    const status = this.session.status;
    if (status !== 'running' && status !== 'paused') {
      return this.fail('INVALID_TRANSITION');
    }
    if (deltaMs === 0) {
      return this.ok();
    }

    const elapsedMs = this.currentElapsedMs();
    const newRemainingMs = this.session.currentRemainingMs + deltaMs;
    if (!Number.isSafeInteger(newRemainingMs)) {
      return this.fail('INVALID_ADJUSTMENT');
    }

    if (newRemainingMs > 0) {
      const newDurationMs = elapsedMs + newRemainingMs;
      if (!Number.isSafeInteger(newDurationMs)) {
        return this.fail('INVALID_ADJUSTMENT');
      }
      const nowMono = this.monotonicNow();
      if (status === 'running') {
        const segment = this.requireSegment(this.session.segmentIndex);
        const activeStartMs = sumCompletedMs(this.session.completedSegments);
        const candidates: EventCandidate[] = [];
        this.collectDueEvents(
          segment,
          this.session.segmentIndex,
          newDurationMs,
          elapsedMs,
          activeStartMs,
          candidates,
        );
        this.setSession({
          ...this.session,
          segmentAnchorMonotonicMs: nowMono,
          segmentElapsedAtAnchorMs: elapsedMs,
          currentSegmentDurationMs: newDurationMs,
          currentRemainingMs: newRemainingMs,
        });
        this.dispatchCandidates(candidates, activeStartMs + elapsedMs);
      } else {
        this.setSession({
          ...this.session,
          segmentElapsedAtAnchorMs: elapsedMs,
          currentSegmentDurationMs: newDurationMs,
          currentRemainingMs: newRemainingMs,
        });
      }
      return this.ok();
    }

    return this.completeByAdjustment(status, elapsedMs);
  }

  private completeByAdjustment(
    status: 'running' | 'paused',
    elapsedMs: number,
  ): RuntimeCommandResult {
    const currentIndex = this.session.segmentIndex;
    const currentSegment = this.requireSegment(currentIndex);
    const completed = [
      ...this.session.completedSegments,
      completedRecord(currentSegment, currentIndex, elapsedMs, 'adjusted'),
    ];
    const activeNowMs = sumCompletedMs(completed);
    const candidates: EventCandidate[] = [];
    const isLast = currentIndex >= this.timeline.length - 1;

    this.acceptManualEvent(
      createSegmentCompletedEvent(this.sessionId, currentSegment, currentIndex),
      activeNowMs,
      candidates,
    );

    if (isLast) {
      this.acceptManualEvent(
        createWorkoutCompletedEvent(this.sessionId, currentSegment, currentIndex),
        activeNowMs,
        candidates,
      );
      this.setSession({
        ...this.session,
        status: 'complete',
        segmentIndex: currentIndex,
        segmentAnchorMonotonicMs: null,
        segmentElapsedAtAnchorMs: elapsedMs,
        currentRemainingMs: 0,
        pausedAtWallMs: null,
        completedSegments: completed,
      });
      this.pausedAtMonotonicMs = null;
      this.dispatchCandidates(candidates, activeNowMs);
      return this.ok();
    }

    const nextIndex = currentIndex + 1;
    const nextSegment = this.requireSegment(nextIndex);
    const nextDurationMs = segmentDurationMs(nextSegment);
    const nowMono = this.monotonicNow();
    if (status === 'running') {
      this.collectDueEvents(nextSegment, nextIndex, nextDurationMs, 0, activeNowMs, candidates);
      this.setSession({
        ...this.session,
        status: 'running',
        segmentIndex: nextIndex,
        segmentAnchorMonotonicMs: nowMono,
        segmentElapsedAtAnchorMs: 0,
        currentSegmentDurationMs: nextDurationMs,
        currentRemainingMs: nextDurationMs,
        pausedAtWallMs: null,
        completedSegments: completed,
      });
    } else {
      this.setSession({
        ...this.session,
        status: 'paused',
        segmentIndex: nextIndex,
        segmentAnchorMonotonicMs: null,
        segmentElapsedAtAnchorMs: 0,
        currentSegmentDurationMs: nextDurationMs,
        currentRemainingMs: nextDurationMs,
        completedSegments: completed,
      });
    }
    this.dispatchCandidates(candidates, activeNowMs);
    return this.ok();
  }

  private handleRecordAmrapRound(): RuntimeCommandResult {
    if (this.protocol.kind !== 'amrap') {
      return this.fail('NOT_AMRAP_PROTOCOL');
    }
    if (this.session.status === 'running') {
      this.update();
    }
    if (this.session.status !== 'running' && this.session.status !== 'paused') {
      return this.fail('INVALID_TRANSITION');
    }
    const progress = this.currentAmrapProgress();
    const nextRounds = progress.completedRounds + 1;
    if (!Number.isSafeInteger(nextRounds)) {
      return this.fail('INVALID_AMRAP_PROGRESS');
    }
    this.setSession({
      ...this.session,
      amrapProgress: { ...progress, completedRounds: nextRounds },
    });
    return this.ok();
  }

  private handleUpdateAmrapExerciseProgress(
    exerciseId: string,
    completedCount: number,
  ): RuntimeCommandResult {
    if (this.protocol.kind !== 'amrap') {
      return this.fail('NOT_AMRAP_PROTOCOL');
    }
    if (!isNonBlankString(exerciseId) || !isNonNegativeInteger(completedCount)) {
      return this.fail('INVALID_AMRAP_PROGRESS');
    }
    if (this.session.status === 'running') {
      this.update();
    }
    if (this.session.status !== 'running' && this.session.status !== 'paused') {
      return this.fail('INVALID_TRANSITION');
    }
    const progress = this.currentAmrapProgress();
    this.setSession({
      ...this.session,
      amrapProgress: {
        ...progress,
        exerciseProgress: { ...progress.exerciseProgress, [exerciseId]: completedCount },
      },
    });
    return this.ok();
  }

  private currentAmrapProgress(): AmrapProgress {
    return this.session.amrapProgress ?? { completedRounds: 0, exerciseProgress: {} };
  }

  private currentElapsedMs(): number {
    const durationMs = this.session.currentSegmentDurationMs;
    const elapsedMs = durationMs - this.session.currentRemainingMs;
    return Math.max(0, Math.min(durationMs, elapsedMs));
  }

  private requireSegment(index: number): TimelineSegment {
    const segment = this.timeline[index];
    if (!segment) {
      throw new RangeError(`segmentIndex ${index} 超出时间轴范围`);
    }
    return segment;
  }

  private toMachineState(): WorkoutMachineState {
    const session = this.session;
    if (session.status === 'idle') {
      return { status: 'idle' };
    }
    if (session.status === 'complete') {
      return { status: 'complete' };
    }
    if (session.status === 'cancelled') {
      return { status: 'cancelled' };
    }
    const segment = this.requireSegment(session.segmentIndex);
    return {
      status: session.status,
      phase: segment.phase,
      segmentIndex: session.segmentIndex,
    };
  }

  private collectDueEvents(
    segment: TimelineSegment,
    segmentIndex: number,
    durationMs: number,
    elapsedMs: number,
    segmentStartActiveMs: number,
    candidates: EventCandidate[],
  ): void {
    for (const planned of planSegmentEvents(this.sessionId, segment, segmentIndex, durationMs)) {
      if (planned.triggerElapsedMs > elapsedMs) {
        continue;
      }
      if (this.scheduler.accept(planned.event)) {
        candidates.push({
          event: planned.event,
          absoluteTriggerMs: segmentStartActiveMs + planned.triggerElapsedMs,
        });
      }
    }
  }

  private acceptManualEvent(
    event: WorkoutEvent,
    absoluteTriggerMs: number,
    candidates: EventCandidate[],
  ): void {
    if (this.scheduler.accept(event)) {
      candidates.push({ event, absoluteTriggerMs });
    }
  }

  private dispatchCandidates(
    candidates: readonly EventCandidate[],
    finalActiveNowMs: number,
  ): void {
    const events = candidates
      .filter(
        (candidate) =>
          candidate.event.type === 'WORKOUT_COMPLETED' ||
          finalActiveNowMs - candidate.absoluteTriggerMs <= this.stalenessToleranceMs,
      )
      .map((candidate) => candidate.event);
    this.scheduler.dispatch(events);
  }

  private monotonicNow(): number {
    const value = this.clock.monotonicNow();
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError('Clock.monotonicNow() 必须返回非负有限数字');
    }
    return value;
  }

  private wallNowMs(): number {
    const value = this.clock.wallNow();
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError('Clock.wallNow() 必须返回非负有限数字');
    }
    return Math.floor(value);
  }

  private setSession(next: WorkoutSession): WorkoutSession {
    this.session = { ...next, processedEventIds: this.scheduler.getProcessedEventIds() };
    return this.session;
  }

  private ok(): RuntimeCommandResult {
    return { ok: true, session: this.session };
  }

  private fail(reason: RuntimeRejectionReason): RuntimeCommandResult {
    return { ok: false, session: this.session, reason };
  }
}
