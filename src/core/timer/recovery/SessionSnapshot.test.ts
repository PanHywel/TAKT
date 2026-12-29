import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../../domain/protocol/WorkoutProtocol';
import { FakeClock } from '../clock/FakeClock';
import { createWorkoutRuntime } from '../engine/WorkoutRuntime';
import {
  SESSION_SNAPSHOT_VERSION,
  parseSessionSnapshot,
  serializeSessionSnapshot,
  type SessionSnapshot,
} from './SessionSnapshot';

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

function expectParsed(snapshot: SessionSnapshot): SessionSnapshot {
  const result = parseSessionSnapshot(serializeSessionSnapshot(snapshot));
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.errors.join('; '));
  }
  return result.snapshot;
}

function cloneSnapshot(snapshot: SessionSnapshot): Record<string, unknown> {
  return JSON.parse(serializeSessionSnapshot(snapshot)) as Record<string, unknown>;
}

describe('Session Snapshot 创建与序列化', () => {
  it('运行中快照保存 wall 锚点与当前进度，不包含 monotonic 锚点', () => {
    const { runtime, clock } = setup();
    runtime.dispatch({ type: 'START' });
    clock.advance(2_500);

    const snapshot = runtime.createSnapshot();
    expect(snapshot).not.toBeNull();
    if (!snapshot) {
      throw new Error('应创建快照');
    }
    expect(snapshot).toMatchObject({
      version: SESSION_SNAPSHOT_VERSION,
      sessionId: 'sess-1',
      workoutPlanId: 'plan-1',
      status: 'running',
      segmentIndex: 0,
      segmentElapsedMs: 2_500,
      currentSegmentDurationMs: 10_000,
      anchorWallMs: WALL_START + 2_500,
      startedAtWallMs: WALL_START,
      pausedAtWallMs: null,
      totalPausedMs: 0,
      savedAtWallMs: WALL_START + 2_500,
    });
    expect(snapshot.protocol).toEqual(customProtocol);
    expect(snapshot.completedSegments).toEqual([]);
    expect(snapshot.amrapProgress).toBeNull();
    expect(snapshot.processedEventIds).toContain('sess-1:work-start:custom-step-1');
    expect('segmentAnchorMonotonicMs' in snapshot).toBe(false);
    expect(JSON.stringify(snapshot)).not.toContain('segmentAnchorMonotonicMs');

    const parsed = expectParsed(snapshot);
    expect(parsed).toEqual(snapshot);
  });

  it('暂停中快照保存冻结进度与暂停时间', () => {
    const { runtime, clock } = setup();
    runtime.dispatch({ type: 'START' });
    clock.advance(1_000);
    runtime.dispatch({ type: 'PAUSE' });
    clock.advance(5_000);

    const snapshot = runtime.createSnapshot();
    expect(snapshot).toMatchObject({
      status: 'paused',
      segmentIndex: 0,
      segmentElapsedMs: 1_000,
      currentSegmentDurationMs: 10_000,
      anchorWallMs: null,
      pausedAtWallMs: WALL_START + 1_000,
      savedAtWallMs: WALL_START + 6_000,
      totalPausedMs: 0,
    });
  });

  it('保留 ADJUST_TIME 调整后的有效片段时长与已完成阶段', () => {
    const { runtime, clock } = setup();
    runtime.dispatch({ type: 'START' });
    clock.advance(1_000);
    runtime.update();
    runtime.dispatch({ type: 'ADJUST_TIME', deltaMs: 5_000 });
    clock.advance(1_000);
    runtime.update();
    const snapshot = runtime.createSnapshot();
    expect(snapshot).toMatchObject({
      segmentElapsedMs: 2_000,
      currentSegmentDurationMs: 15_000,
      anchorWallMs: WALL_START + 2_000,
    });
  });

  it('AMRAP 快照保留进度数据', () => {
    const amrap: WorkoutProtocol = {
      kind: 'amrap',
      durationMs: 60_000,
      task: '5 引体向上',
      prepareMs: 0,
    };
    const { runtime } = setup(amrap);
    runtime.dispatch({ type: 'START' });
    runtime.dispatch({ type: 'RECORD_AMRAP_ROUND' });
    runtime.dispatch({
      type: 'UPDATE_AMRAP_EXERCISE_PROGRESS',
      exerciseId: 'pullup',
      completedCount: 5,
    });

    const snapshot = runtime.createSnapshot();
    expect(snapshot?.amrapProgress).toEqual({
      completedRounds: 1,
      exerciseProgress: { pullup: 5 },
    });
    expect(expectParsed(snapshot as SessionSnapshot).amrapProgress).toEqual({
      completedRounds: 1,
      exerciseProgress: { pullup: 5 },
    });
  });

  it('idle / complete / cancelled 状态不生成活动快照', () => {
    const { runtime, clock } = setup();
    expect(runtime.createSnapshot()).toBeNull();
    runtime.dispatch({ type: 'START' });
    clock.advance(100_000);
    runtime.update();
    expect(runtime.getSession().status).toBe('complete');
    expect(runtime.createSnapshot()).toBeNull();

    const cancelledSetup = setup();
    cancelledSetup.runtime.dispatch({ type: 'START' });
    cancelledSetup.runtime.dispatch({ type: 'CANCEL' });
    expect(cancelledSetup.runtime.createSnapshot()).toBeNull();
  });
});

describe('Session Snapshot 解析校验', () => {
  function runningSnapshot(): SessionSnapshot {
    const { runtime, clock } = setup();
    runtime.dispatch({ type: 'START' });
    clock.advance(2_000);
    const snapshot = runtime.createSnapshot();
    if (!snapshot) {
      throw new Error('应创建快照');
    }
    return snapshot;
  }

  it('拒绝非法 JSON 与非对象输入', () => {
    for (const input of ['not json', 42, null, [], '{}']) {
      const result = parseSessionSnapshot(input);
      expect(result.ok).toBe(false);
    }
  });

  it('拒绝不兼容版本', () => {
    const raw = cloneSnapshot(runningSnapshot());
    raw.version = 99;
    const result = parseSessionSnapshot(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('UNSUPPORTED_VERSION');
    }
  });

  it('拒绝缺少字段或非法字段', () => {
    const base = runningSnapshot();
    const cases: Array<(raw: Record<string, unknown>) => void> = [
      (raw) => delete raw.sessionId,
      (raw) => {
        raw.status = 'idle';
      },
      (raw) => {
        raw.segmentIndex = 99;
      },
      (raw) => {
        raw.segmentElapsedMs = -1;
      },
      (raw) => {
        raw.segmentElapsedMs = raw.currentSegmentDurationMs;
      },
      (raw) => {
        raw.currentSegmentDurationMs = 0;
      },
      (raw) => {
        raw.anchorWallMs = null;
      },
      (raw) => {
        raw.pausedAtWallMs = 100;
      },
      (raw) => {
        raw.totalPausedMs = -1;
      },
      (raw) => {
        raw.processedEventIds = 'not-array';
      },
      (raw) => {
        raw.processedEventIds = ['dup', 'dup'];
      },
      (raw) => {
        raw.protocol = { kind: 'tabata', rounds: 0, workMs: 0, restMs: 0, prepareMs: 0 };
      },
      (raw) => {
        raw.amrapProgress = { completedRounds: 0, exerciseProgress: {} };
      },
    ];

    for (const mutate of cases) {
      const raw = cloneSnapshot(base);
      mutate(raw);
      const result = parseSessionSnapshot(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe('INVALID_SNAPSHOT');
        expect(result.errors.length).toBeGreaterThan(0);
      }
    }
  });

  it('暂停快照要求 pausedAtWallMs 为有效整数且 anchorWallMs 为 null', () => {
    const { runtime, clock } = setup();
    runtime.dispatch({ type: 'START' });
    clock.advance(1_000);
    runtime.dispatch({ type: 'PAUSE' });
    const snapshot = runtime.createSnapshot();
    if (!snapshot) {
      throw new Error('应创建快照');
    }
    expect(parseSessionSnapshot(serializeSessionSnapshot(snapshot)).ok).toBe(true);

    const missingPausedAt = cloneSnapshot(snapshot);
    missingPausedAt.pausedAtWallMs = null;
    expect(parseSessionSnapshot(missingPausedAt).ok).toBe(false);

    const wrongAnchor = cloneSnapshot(snapshot);
    wrongAnchor.anchorWallMs = WALL_START;
    expect(parseSessionSnapshot(wrongAnchor).ok).toBe(false);
  });

  it('校验 processedEventIds 与完成记录结构', () => {
    const base = runningSnapshot();
    const raw = cloneSnapshot(base);
    raw.processedEventIds = [''];
    expect(parseSessionSnapshot(raw).ok).toBe(false);

    const recordBad = cloneSnapshot(base);
    recordBad.completedSegments = [
      {
        segmentIndex: 0,
        segmentId: 'bad-id',
        protocol: 'custom',
        phase: 'work',
        round: null,
        actualDurationMs: 1_000,
        completionType: 'elapsed',
      },
    ];
    expect(parseSessionSnapshot(recordBad).ok).toBe(false);
  });

  it('拒绝非安全整数、未来锚点与重复 completedSegments 记录', () => {
    const unsafe = cloneSnapshot(runningSnapshot());
    unsafe.savedAtWallMs = Number.MAX_SAFE_INTEGER + 1;
    expect(parseSessionSnapshot(unsafe).ok).toBe(false);

    const futureAnchor = cloneSnapshot(runningSnapshot());
    futureAnchor.anchorWallMs = (futureAnchor.savedAtWallMs as number) + 1;
    expect(parseSessionSnapshot(futureAnchor).ok).toBe(false);

    const { runtime, clock } = setup();
    runtime.dispatch({ type: 'START' });
    clock.advance(10_000);
    runtime.update();
    const snapshotWithCompleted = runtime.createSnapshot();
    if (!snapshotWithCompleted) {
      throw new Error('应创建快照');
    }
    expect(snapshotWithCompleted.completedSegments).toHaveLength(1);
    const duplicateRecords = cloneSnapshot(snapshotWithCompleted);
    const records = duplicateRecords.completedSegments as unknown[];
    duplicateRecords.completedSegments = [records[0], records[0]];
    expect(parseSessionSnapshot(duplicateRecords).ok).toBe(false);
  });
});
