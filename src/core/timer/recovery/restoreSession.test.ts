import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../../domain/protocol/WorkoutProtocol';
import type { WorkoutEvent } from '../../events/WorkoutEvent';
import { FakeClock } from '../clock/FakeClock';
import { createWorkoutRuntime, type WorkoutRuntime } from '../engine/WorkoutRuntime';
import { serializeSessionSnapshot, type SessionSnapshot } from './SessionSnapshot';
import { restoreWorkoutRuntime, type RecoveryWarning, type RestoreResult } from './restoreSession';

const WALL_START = 1_700_000_000_000;

const customProtocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000, label: '第一组' },
    { phase: 'rest', durationMs: 5_000 },
    { phase: 'work', durationMs: 10_000 },
  ],
};

const LONG_MAX_AGE = 24 * 60 * 60 * 1_000;

function setup(protocol: WorkoutProtocol = customProtocol) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
  const runtime = createWorkoutRuntime({
    sessionId: 'sess-1',
    workoutPlanId: 'plan-1',
    protocol,
    clock,
  });
  return { clock, runtime };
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

function makeSnapshot(elapsedMs: number): { snapshot: SessionSnapshot; clock: FakeClock } {
  const { runtime, clock } = setup();
  runtime.dispatch({ type: 'START' });
  advance(clock, runtime, elapsedMs);
  const snapshot = runtime.createSnapshot();
  if (!snapshot) {
    throw new Error('应创建快照');
  }
  return { snapshot, clock };
}

function expectRestored(result: RestoreResult): {
  runtime: WorkoutRuntime;
  warnings: readonly RecoveryWarning[];
  session: ReturnType<WorkoutRuntime['getSession']>;
} {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`${result.reason}: ${result.errors.join('; ')}`);
  }
  return { runtime: result.runtime, warnings: result.warnings, session: result.session };
}

function restoreOk(
  snapshot: SessionSnapshot,
  clock: FakeClock,
  options: { maxAgeMs?: number; events?: WorkoutEvent[] } = {},
) {
  const result = restoreWorkoutRuntime(snapshot, {
    clock,
    maxAgeMs: options.maxAgeMs ?? LONG_MAX_AGE,
    ...(options.events ? { onEvent: (event: WorkoutEvent) => options.events?.push(event) } : {}),
  });
  return expectRestored(result);
}

describe('页面恢复：运行中快照', () => {
  it('根据 wall 时间重算进度并重建新的 monotonic 锚点，不补发过去事件', () => {
    const { snapshot } = makeSnapshot(2_500);
    const clock = new FakeClock({ monotonicMs: 50, wallMs: WALL_START + 2_500 });
    const events: WorkoutEvent[] = [];
    const restored = restoreOk(snapshot, clock, { events });

    expect(restored.warnings).toEqual([]);
    expect(events).toEqual([]);
    expect(restored.session).toMatchObject({
      status: 'running',
      segmentIndex: 0,
      segmentElapsedAtAnchorMs: 2_500,
      segmentAnchorMonotonicMs: 50,
      currentSegmentDurationMs: 10_000,
      currentRemainingMs: 7_500,
      startedAtWallMs: WALL_START,
    });
    expect(restored.runtime.getSession()).toEqual(restored.session);

    clock.advance(1_000);
    expect(restored.runtime.update().currentRemainingMs).toBe(6_500);
    clock.advance(3_500);
    restored.runtime.update();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'LAST_THREE_SECONDS', secondsRemaining: 3 });
  });

  it('挂起期间跨越阶段时重算到正确片段并补齐已完成阶段', () => {
    const { snapshot } = makeSnapshot(9_000);
    const clock = new FakeClock({ monotonicMs: 10, wallMs: WALL_START + 11_000 });
    const events: WorkoutEvent[] = [];
    const restored = restoreOk(snapshot, clock, { events });

    expect(events).toEqual([]);
    expect(restored.session).toMatchObject({
      status: 'running',
      segmentIndex: 1,
      currentSegmentDurationMs: 5_000,
      currentRemainingMs: 4_000,
      segmentElapsedAtAnchorMs: 1_000,
      segmentAnchorMonotonicMs: 10,
    });
    expect(restored.session.completedSegments).toHaveLength(1);
    expect(restored.session.completedSegments[0]).toMatchObject({
      segmentIndex: 0,
      completionType: 'elapsed',
      actualDurationMs: 10_000,
    });
    expect(restored.runtime.getCurrentSegment()).toMatchObject({
      id: 'custom-step-2',
      phase: 'rest',
    });

    clock.advance(1_000);
    restored.runtime.update();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'LAST_THREE_SECONDS',
      segmentId: 'custom-step-2',
      secondsRemaining: 3,
    });
  });

  it('挂起时间超过训练总时长时恢复为 complete 并发出诊断警告', () => {
    const { snapshot } = makeSnapshot(9_000);
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START + 100_000 });
    const events: WorkoutEvent[] = [];
    const restored = restoreOk(snapshot, clock, { events });

    expect(restored.warnings).toEqual(['WORKOUT_ENDED_DURING_ABSENCE']);
    expect(events).toEqual([]);
    expect(restored.session).toMatchObject({
      status: 'complete',
      currentRemainingMs: 0,
      segmentAnchorMonotonicMs: null,
    });
    expect(restored.session.completedSegments).toHaveLength(3);
    expect(restored.runtime.getCurrentSegment()).toBeNull();
    expect(restored.runtime.createSnapshot()).toBeNull();
  });

  it('wallNow 回退时钳制时间增量并返回 WALL_CLOCK_MOVED_BACKWARD 警告', () => {
    const { snapshot } = makeSnapshot(2_500);
    const clock = new FakeClock({ monotonicMs: 10, wallMs: WALL_START + 1_500 });
    const restored = restoreOk(snapshot, clock);

    expect(restored.warnings).toEqual(['WALL_CLOCK_MOVED_BACKWARD']);
    expect(restored.session).toMatchObject({
      status: 'running',
      segmentElapsedAtAnchorMs: 2_500,
      currentRemainingMs: 7_500,
      segmentAnchorMonotonicMs: 10,
    });

    clock.advance(500);
    expect(restored.runtime.update().currentRemainingMs).toBe(7_000);
  });

  it('保留 ADJUST_TIME 后的有效片段时长并按 wall 推进', () => {
    const { runtime, clock: oldClock } = setup();
    runtime.dispatch({ type: 'START' });
    oldClock.advance(1_000);
    runtime.update();
    runtime.dispatch({ type: 'ADJUST_TIME', deltaMs: 5_000 });
    oldClock.advance(1_000);
    runtime.update();
    const snapshot = runtime.createSnapshot();
    if (!snapshot) {
      throw new Error('应创建快照');
    }

    const newClock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START + 4_000 });
    const restored = restoreOk(snapshot, newClock);
    expect(restored.session).toMatchObject({
      currentSegmentDurationMs: 15_000,
      segmentElapsedAtAnchorMs: 4_000,
      currentRemainingMs: 11_000,
    });
  });
});

describe('页面恢复：暂停中快照', () => {
  it('恢复为暂停态，暂停期内不推进，继续后累计暂停时长并继续计时', () => {
    const { runtime, clock: oldClock } = setup();
    runtime.dispatch({ type: 'START' });
    oldClock.advance(1_000);
    runtime.dispatch({ type: 'PAUSE' });
    oldClock.advance(5_000);
    const snapshot = runtime.createSnapshot();
    if (!snapshot) {
      throw new Error('应创建快照');
    }

    const newClock = new FakeClock({ monotonicMs: 100, wallMs: WALL_START + 10_000 });
    const events: WorkoutEvent[] = [];
    const restored = restoreOk(snapshot, newClock, { events });
    expect(restored.warnings).toEqual([]);
    expect(restored.session).toMatchObject({
      status: 'paused',
      segmentElapsedAtAnchorMs: 1_000,
      segmentAnchorMonotonicMs: null,
      currentRemainingMs: 9_000,
      pausedAtWallMs: WALL_START + 1_000,
      totalPausedMs: 0,
    });

    newClock.advance(2_000);
    expect(restored.runtime.update().currentRemainingMs).toBe(9_000);

    const resumed = restored.runtime.dispatch({ type: 'RESUME' });
    expect(resumed.ok).toBe(true);
    expect(resumed.session).toMatchObject({
      status: 'running',
      totalPausedMs: 11_000,
      currentRemainingMs: 9_000,
      segmentAnchorMonotonicMs: newClock.monotonicNow(),
    });
    newClock.advance(1_000);
    expect(restored.runtime.update().currentRemainingMs).toBe(8_000);
    expect(events).toEqual([]);
  });

  it('暂停快照恢复时 wall 回退也给出诊断警告且不产生负暂停时长', () => {
    const { runtime, clock: oldClock } = setup();
    runtime.dispatch({ type: 'START' });
    oldClock.advance(1_000);
    runtime.dispatch({ type: 'PAUSE' });
    const snapshot = runtime.createSnapshot();
    if (!snapshot) {
      throw new Error('应创建快照');
    }

    const newClock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START + 500 });
    const restored = restoreOk(snapshot, newClock);
    expect(restored.warnings).toEqual(['WALL_CLOCK_MOVED_BACKWARD']);
    const resumed = restored.runtime.dispatch({ type: 'RESUME' });
    expect(resumed.ok).toBe(true);
    expect(resumed.session.totalPausedMs).toBe(0);
  });
});

describe('重复恢复与事件去重', () => {
  it('重复恢复同一快照不会补发已处理事件，后续新事件只触发一次', () => {
    const { snapshot } = makeSnapshot(8_000);
    expect(snapshot.processedEventIds).toContain('sess-1:countdown:custom-step-1:2');
    expect(snapshot.processedEventIds).not.toContain('sess-1:countdown:custom-step-1:1');

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const clock = new FakeClock({ monotonicMs: 0, wallMs: snapshot.anchorWallMs ?? 0 });
      const events: WorkoutEvent[] = [];
      const restored = restoreOk(snapshot, clock, { events });
      expect(events).toEqual([]);
      expect(restored.runtime.getSession().processedEventIds).toEqual(snapshot.processedEventIds);

      clock.advance(1_000);
      restored.runtime.update();
      expect(events.map((event) => event.id)).toEqual(['sess-1:countdown:custom-step-1:1']);
      restored.runtime.update();
      expect(events).toHaveLength(1);
    }
  });

  it('AMRAP 快照恢复后保留进度并继续记录', () => {
    const amrap: WorkoutProtocol = {
      kind: 'amrap',
      durationMs: 60_000,
      task: '5 引体向上',
      prepareMs: 0,
    };
    const { runtime, clock } = setup(amrap);
    runtime.dispatch({ type: 'START' });
    runtime.dispatch({ type: 'RECORD_AMRAP_ROUND' });
    runtime.dispatch({
      type: 'UPDATE_AMRAP_EXERCISE_PROGRESS',
      exerciseId: 'pullup',
      completedCount: 5,
    });
    clock.advance(2_000);
    const snapshot = runtime.createSnapshot();
    if (!snapshot) {
      throw new Error('应创建快照');
    }

    const newClock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START + 3_000 });
    const restored = restoreOk(snapshot, newClock);
    expect(restored.session).toMatchObject({
      protocolKind: 'amrap',
      currentRemainingMs: 57_000,
      amrapProgress: { completedRounds: 1, exerciseProgress: { pullup: 5 } },
    });
    const next = restored.runtime.dispatch({ type: 'RECORD_AMRAP_ROUND' });
    expect(next.ok).toBe(true);
    expect(next.session.amrapProgress?.completedRounds).toBe(2);
  });
});

describe('快照过期与不兼容', () => {
  it('超过 maxAgeMs 的快照被拒绝', () => {
    const { snapshot } = makeSnapshot(2_500);
    const clock = new FakeClock({
      monotonicMs: 0,
      wallMs: WALL_START + 2_500 + 60_001,
    });
    const result = restoreWorkoutRuntime(snapshot, { clock, maxAgeMs: 60_000 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('EXPIRED_SNAPSHOT');
    }
  });

  it('损坏的 JSON、缺字段与版本不兼容分别返回对应原因', () => {
    const { snapshot } = makeSnapshot(2_500);
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START + 3_000 });

    const badJson = restoreWorkoutRuntime('{bad json', { clock, maxAgeMs: LONG_MAX_AGE });
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) {
      expect(badJson.reason).toBe('INVALID_FORMAT');
    }

    const raw = JSON.parse(serializeSessionSnapshot(snapshot)) as Record<string, unknown>;
    delete raw.segmentIndex;
    const missing = restoreWorkoutRuntime(raw, { clock, maxAgeMs: LONG_MAX_AGE });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe('INVALID_SNAPSHOT');
    }

    const rawVersion = JSON.parse(serializeSessionSnapshot(snapshot)) as Record<string, unknown>;
    rawVersion.version = 2;
    const incompatible = restoreWorkoutRuntime(rawVersion, { clock, maxAgeMs: LONG_MAX_AGE });
    expect(incompatible.ok).toBe(false);
    if (!incompatible.ok) {
      expect(incompatible.reason).toBe('UNSUPPORTED_VERSION');
    }
  });

  it('拒绝异常 Clock 返回值并返回 INVALID_CLOCK', () => {
    const { snapshot } = makeSnapshot(2_500);

    const nanWall = restoreWorkoutRuntime(snapshot, {
      clock: { monotonicNow: () => 0, wallNow: () => Number.NaN },
      maxAgeMs: LONG_MAX_AGE,
    });
    expect(nanWall.ok).toBe(false);
    if (!nanWall.ok) {
      expect(nanWall.reason).toBe('INVALID_CLOCK');
    }

    const infiniteMono = restoreWorkoutRuntime(snapshot, {
      clock: { monotonicNow: () => Number.POSITIVE_INFINITY, wallNow: () => WALL_START + 3_000 },
      maxAgeMs: LONG_MAX_AGE,
    });
    expect(infiniteMono.ok).toBe(false);
    if (!infiniteMono.ok) {
      expect(infiniteMono.reason).toBe('INVALID_CLOCK');
    }
  });

  it('非法恢复选项返回 INVALID_OPTIONS 而不是抛异常', () => {
    const { snapshot } = makeSnapshot(2_500);
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START + 3_000 });

    const badMaxAge = restoreWorkoutRuntime(snapshot, { clock, maxAgeMs: -1 });
    expect(badMaxAge.ok).toBe(false);
    if (!badMaxAge.ok) {
      expect(badMaxAge.reason).toBe('INVALID_OPTIONS');
    }

    const badTolerance = restoreWorkoutRuntime(snapshot, {
      clock,
      maxAgeMs: LONG_MAX_AGE,
      eventStalenessToleranceMs: 1.5,
    });
    expect(badTolerance.ok).toBe(false);
    if (!badTolerance.ok) {
      expect(badTolerance.reason).toBe('INVALID_OPTIONS');
    }
  });
});
