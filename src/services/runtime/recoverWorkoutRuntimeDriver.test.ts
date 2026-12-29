import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkoutPlan } from '../../core/domain/workout/WorkoutPlan';
import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import { FakeFrameScheduler, FakePageLifecycle } from '../../tests/fakeDriverDependencies';
import { StorageError } from '../storage/StorageError';
import { TaktDatabase } from '../storage/TaktDatabase';
import { TaktStorage } from '../storage/TaktStorage';
import { recoverWorkoutRuntimeDriver } from './recoverWorkoutRuntimeDriver';
import { SessionOwnershipRegistry } from './SessionOwnershipRegistry';
import { createWorkoutRuntimeDriver } from './WorkoutRuntimeDriver';

const WALL_START = 1_700_000_000_000;
let databaseCounter = 0;
const openedDatabases: TaktDatabase[] = [];

function uniqueDbName(): string {
  databaseCounter += 1;
  return `takt-recovery-${databaseCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

async function openStorage() {
  const db = new TaktDatabase(uniqueDbName());
  openedDatabases.push(db);
  const storage = new TaktStorage(db);
  await storage.initialize(1_000);
  return { db, storage };
}

afterEach(async () => {
  while (openedDatabases.length > 0) {
    const db = openedDatabases.pop();
    if (db) {
      db.close();
      await db.delete();
    }
  }
});

const originalProtocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000, label: '原始动作' },
    { phase: 'rest', durationMs: 5_000 },
    { phase: 'work', durationMs: 10_000, label: '第二动作' },
  ],
};

const plan: WorkoutPlan = {
  id: 'plan-1',
  name: '原始计划',
  protocol: originalProtocol,
};

describe('页面重新打开恢复', () => {
  it('没有快照时返回 none', async () => {
    const { storage } = await openStorage();
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
    const result = await recoverWorkoutRuntimeDriver({
      storage,
      ownership: new SessionOwnershipRegistry(),
      clock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
    });
    expect(result).toEqual({ status: 'none' });
  });

  it('损坏快照安全降级为 corrupt，不抛出异常', async () => {
    const { db, storage } = await openStorage();
    await db.sessionSnapshots.put({
      sessionId: 'corrupt-session',
      workoutPlanId: 'plan-1',
      savedAtWallMs: WALL_START,
      snapshotJson: '{"version":1',
    });
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START + 10_000 });
    const result = await recoverWorkoutRuntimeDriver({
      storage,
      ownership: new SessionOwnershipRegistry(),
      clock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
    });
    expect(result.status).toBe('corrupt');
    if (result.status === 'corrupt') {
      expect(result.sessionId).toBe('corrupt-session');
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it('过期 Session 返回 expired 并清理活动快照', async () => {
    const { storage } = await openStorage();
    const oldClock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
    const oldOwnership = new SessionOwnershipRegistry();
    const oldDriver = createWorkoutRuntimeDriver({
      sessionId: 'old-session',
      workoutPlanId: 'plan-1',
      protocol: originalProtocol,
      clock: oldClock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
      storage,
      ownership: oldOwnership,
    });
    oldDriver.start();
    oldDriver.dispatch({ type: 'START' });
    await oldDriver.flushPersistence();
    oldDriver.stop();

    const laterClock = new FakeClock({
      monotonicMs: 0,
      wallMs: WALL_START + 60_000 + 1_000,
    });
    const result = await recoverWorkoutRuntimeDriver({
      storage,
      ownership: new SessionOwnershipRegistry(),
      clock: laterClock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
      maxAgeMs: 60_000,
    });
    expect(result.status).toBe('expired');
    if (result.status === 'expired') {
      expect(result.sessionId).toBe('old-session');
    }
    expect(await storage.loadSessionSnapshot('old-session')).toEqual({ status: 'missing' });

    const secondAttempt = await recoverWorkoutRuntimeDriver({
      storage,
      ownership: new SessionOwnershipRegistry(),
      clock: laterClock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
      maxAgeMs: 60_000,
    });
    expect(secondAttempt).toEqual({ status: 'none' });
  });

  it('Plan 已被修改或删除后，仍依据 Session 快照自身协议恢复并重算进度', async () => {
    const { storage } = await openStorage();
    await storage.createPlan(plan, 1_000);
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
    const ownership = new SessionOwnershipRegistry();
    const driver = createWorkoutRuntimeDriver({
      sessionId: 'restore-session',
      workoutPlanId: 'plan-1',
      protocol: originalProtocol,
      clock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
      storage,
      ownership,
    });
    driver.start();
    driver.dispatch({ type: 'START' });
    clock.advance(2_000);
    await driver.saveNow();
    driver.stop();

    const modifiedPlan: WorkoutPlan = {
      ...plan,
      name: '已被修改的计划',
      protocol: {
        kind: 'custom',
        prepareMs: 0,
        steps: [{ phase: 'work', durationMs: 1_000, label: '已被修改的动作' }],
      },
    };
    await storage.updatePlan(modifiedPlan, 2_000);
    await storage.deletePlan('plan-1');

    const newClock = new FakeClock({ monotonicMs: 50, wallMs: WALL_START + 5_000 });
    const newFrameScheduler = new FakeFrameScheduler();
    const newLifecycle = new FakePageLifecycle();
    const result = await recoverWorkoutRuntimeDriver({
      storage,
      ownership,
      clock: newClock,
      lifecycle: newLifecycle,
      frameScheduler: newFrameScheduler,
    });

    expect(result.status).toBe('restored');
    if (result.status !== 'restored') {
      return;
    }
    expect(result.warnings).toEqual([]);
    expect(result.driver.isStarted()).toBe(true);
    expect(result.driver.getSession()).toMatchObject({
      sessionId: 'restore-session',
      workoutPlanId: 'plan-1',
      status: 'running',
      segmentIndex: 0,
      currentRemainingMs: 5_000,
    });
    expect(result.driver.getRuntime().getTimeline()[0]?.label).toBe('原始动作');
    expect(newFrameScheduler.pendingCount()).toBe(1);
    result.driver.stop();
  });

  it('挂起期间跨越多个阶段时恢复定位正确，并在重新可见时继续驱动', async () => {
    const { storage } = await openStorage();
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
    const ownership = new SessionOwnershipRegistry();
    const driver = createWorkoutRuntimeDriver({
      sessionId: 'cross-session',
      workoutPlanId: 'plan-1',
      protocol: originalProtocol,
      clock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
      storage,
      ownership,
    });
    driver.start();
    driver.dispatch({ type: 'START' });
    clock.advance(2_000);
    await driver.saveNow();
    driver.stop();

    const newClock = new FakeClock({ monotonicMs: 10, wallMs: WALL_START + 14_000 });
    const recoveredScheduler = new FakeFrameScheduler();
    const recoveredLifecycle = new FakePageLifecycle();
    const result = await recoverWorkoutRuntimeDriver({
      storage,
      ownership,
      clock: newClock,
      lifecycle: recoveredLifecycle,
      frameScheduler: recoveredScheduler,
    });
    expect(result.status).toBe('restored');
    if (result.status !== 'restored') {
      return;
    }
    expect(result.driver.getSession()).toMatchObject({
      status: 'running',
      segmentIndex: 1,
      currentRemainingMs: 1_000,
    });
    expect(recoveredScheduler.pendingCount()).toBe(1);
    expect(recoveredLifecycle.listenerCount()).toBe(1);

    newClock.advance(1_000);
    recoveredScheduler.runNextFrame();
    expect(result.driver.getSession()).toMatchObject({
      status: 'running',
      segmentIndex: 2,
      currentRemainingMs: 10_000,
    });
    result.driver.stop();
    expect(recoveredLifecycle.listenerCount()).toBe(0);
  });

  it('已存在活动 Driver 时恢复返回 DRIVER_CONFLICT，不创建第二个驱动', async () => {
    const { storage } = await openStorage();
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
    const ownership = new SessionOwnershipRegistry();
    const driver = createWorkoutRuntimeDriver({
      sessionId: 'conflict-session',
      workoutPlanId: 'plan-1',
      protocol: originalProtocol,
      clock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
      storage,
      ownership,
    });
    driver.start();
    driver.dispatch({ type: 'START' });
    await driver.flushPersistence();

    const result = await recoverWorkoutRuntimeDriver({
      storage,
      ownership,
      clock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
    });
    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.reason).toBe('DRIVER_CONFLICT');
    }
    driver.stop();
  });

  it('读取 IndexedDB 失败时返回 storage-error 并暴露 StorageError', async () => {
    const { storage } = await openStorage();
    const failure = new StorageError('loadLatestSessionSnapshot', 'read failed');
    vi.spyOn(storage, 'loadLatestSessionSnapshot').mockRejectedValue(failure);
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
    const result = await recoverWorkoutRuntimeDriver({
      storage,
      ownership: new SessionOwnershipRegistry(),
      clock,
      lifecycle: new FakePageLifecycle(),
      frameScheduler: new FakeFrameScheduler(),
    });
    expect(result).toEqual({ status: 'storage-error', error: failure });
  });
});
