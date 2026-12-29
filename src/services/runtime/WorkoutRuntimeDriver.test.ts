import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import type { WorkoutEvent } from '../../core/events/WorkoutEvent';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import {
  FakeFrameScheduler,
  FakePageLifecycle,
  ManualRuntimeStorage,
  RecordingRuntimeStorage,
  flushMicrotasks,
} from '../../tests/fakeDriverDependencies';
import { StorageError } from '../storage/StorageError';
import { DriverSessionConflictError, SessionOwnershipRegistry } from './SessionOwnershipRegistry';
import {
  createWorkoutRuntimeDriver,
  type PersistenceErrorContext,
  type RuntimePersistenceStore,
} from './WorkoutRuntimeDriver';

const WALL_START = 1_700_000_000_000;

const customProtocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000, label: '深蹲' },
    { phase: 'rest', durationMs: 5_000 },
    { phase: 'work', durationMs: 10_000 },
  ],
};

function setup(
  options: {
    storage?: RuntimePersistenceStore;
    sessionId?: string;
    ownership?: SessionOwnershipRegistry;
    snapshotIntervalMs?: number;
  } = {},
) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
  const frameScheduler = new FakeFrameScheduler();
  const lifecycle = new FakePageLifecycle();
  const storage = options.storage ?? new RecordingRuntimeStorage();
  const ownership = options.ownership ?? new SessionOwnershipRegistry();
  const events: WorkoutEvent[] = [];
  const persistenceErrors: Array<{ error: StorageError; context: PersistenceErrorContext }> = [];
  const driver = createWorkoutRuntimeDriver({
    sessionId: options.sessionId ?? 'sess-1',
    workoutPlanId: 'plan-1',
    protocol: customProtocol,
    clock,
    lifecycle,
    frameScheduler,
    storage,
    ownership,
    onEvent: (event) => events.push(event),
    onPersistenceError: (error, context) => persistenceErrors.push({ error, context }),
    snapshotIntervalMs: options.snapshotIntervalMs ?? 4_000,
  });
  return {
    driver,
    clock,
    frameScheduler,
    lifecycle,
    storage,
    ownership,
    events,
    persistenceErrors,
  };
}

describe('Runtime Driver 启动与停止', () => {
  it('start 幂等、stop 清理驱动与订阅，并可重新 start', () => {
    const { driver, frameScheduler, lifecycle } = setup();
    driver.start();
    expect(driver.isStarted()).toBe(true);
    expect(lifecycle.listenerCount()).toBe(1);

    driver.dispatch({ type: 'START' });
    expect(frameScheduler.pendingCount()).toBe(1);

    driver.start();
    expect(lifecycle.listenerCount()).toBe(1);
    expect(frameScheduler.pendingCount()).toBe(1);
    expect(frameScheduler.requestCount).toBe(1);

    driver.stop();
    expect(driver.isStarted()).toBe(false);
    expect(lifecycle.listenerCount()).toBe(0);
    expect(frameScheduler.pendingCount()).toBe(0);

    driver.start();
    expect(driver.isStarted()).toBe(true);
    expect(lifecycle.listenerCount()).toBe(1);
    driver.stop();
  });

  it('同一 Session 不允许两个 Driver 同时驱动，释放后可以重新获取', () => {
    const ownership = new SessionOwnershipRegistry();
    const first = setup({ ownership, sessionId: 'same-session' });
    const second = setup({ ownership, sessionId: 'same-session' });

    first.driver.start();
    expect(() => second.driver.start()).toThrow(DriverSessionConflictError);
    expect(second.driver.isStarted()).toBe(false);
    expect(first.driver.isStarted()).toBe(true);

    first.driver.stop();
    expect(() => second.driver.start()).not.toThrow();
    expect(second.driver.isStarted()).toBe(true);

    const otherSession = setup({ ownership, sessionId: 'other-session' });
    expect(() => otherSession.driver.start()).not.toThrow();
    second.driver.stop();
    otherSession.driver.stop();
  });
});

describe('Runtime Driver rAF 驱动与快照时机', () => {
  it('通过 rAF 调用 update 并在阶段切换时保存快照', async () => {
    const { driver, clock, frameScheduler, storage, events } = setup();
    const recording = storage as RecordingRuntimeStorage;
    driver.start();
    driver.dispatch({ type: 'START' });
    await driver.flushPersistence();
    expect(recording.activeSaves).toHaveLength(1);
    expect(recording.activeSaves[0]?.snapshot).toMatchObject({
      status: 'running',
      segmentIndex: 0,
      segmentElapsedMs: 0,
    });
    expect(events[0]?.type).toBe('WORK_STARTED');

    clock.advance(500);
    frameScheduler.runNextFrame();
    await driver.flushPersistence();
    expect(driver.getSession().currentRemainingMs).toBe(9_500);
    expect(recording.activeSaves.length).toBe(1);
    expect(frameScheduler.pendingCount()).toBe(1);

    clock.advance(10_000);
    frameScheduler.runNextFrame();
    await driver.flushPersistence();
    expect(driver.getSession()).toMatchObject({ segmentIndex: 1, currentRemainingMs: 4_500 });
    expect(recording.activeSaves).toHaveLength(2);
    expect(recording.activeSaves[1]?.snapshot).toMatchObject({
      segmentIndex: 1,
      segmentElapsedMs: 500,
    });
    expect(frameScheduler.pendingCount()).toBe(1);
    expect(driver.getRuntime().getSession().segmentIndex).toBe(1);
  });

  it('正常运行期间每 4 秒保存一次轻量快照', async () => {
    const { driver, clock, frameScheduler, storage } = setup();
    const recording = storage as RecordingRuntimeStorage;
    driver.start();
    driver.dispatch({ type: 'START' });
    await driver.flushPersistence();
    expect(recording.activeSaves).toHaveLength(1);

    clock.advance(3_999);
    frameScheduler.runNextFrame();
    await driver.flushPersistence();
    expect(recording.activeSaves).toHaveLength(1);

    clock.advance(1);
    frameScheduler.runNextFrame();
    await driver.flushPersistence();
    expect(recording.activeSaves).toHaveLength(2);
    expect(recording.activeSaves[1]?.snapshot.segmentElapsedMs).toBe(4_000);

    clock.advance(4_000);
    frameScheduler.runNextFrame();
    await driver.flushPersistence();
    expect(recording.activeSaves).toHaveLength(3);
    expect(recording.activeSaves[2]?.snapshot.segmentElapsedMs).toBe(8_000);
  });

  it('命令成功后立即保存对应状态，CANCEL 保存终态并删除活动快照', async () => {
    const { driver, clock, storage, frameScheduler } = setup();
    const recording = storage as RecordingRuntimeStorage;
    driver.start();
    driver.dispatch({ type: 'START' });
    clock.advance(1_000);
    driver.dispatch({ type: 'PAUSE' });
    driver.dispatch({ type: 'RESUME' });
    driver.dispatch({ type: 'SKIP' });
    driver.dispatch({ type: 'PREVIOUS' });
    driver.dispatch({ type: 'ADJUST_TIME', deltaMs: 1_000 });
    await driver.flushPersistence();

    expect(recording.activeSaves).toHaveLength(6);
    expect(recording.activeSaves[1]?.snapshot).toMatchObject({
      status: 'paused',
      segmentElapsedMs: 1_000,
    });
    expect(recording.activeSaves[3]?.snapshot.segmentIndex).toBe(1);
    expect(recording.activeSaves[4]?.snapshot.segmentIndex).toBe(0);
    expect(recording.activeSaves[5]?.snapshot.currentSegmentDurationMs).toBe(11_000);

    driver.dispatch({ type: 'CANCEL' });
    await driver.flushPersistence();
    expect(recording.terminalSaves).toHaveLength(1);
    expect(recording.terminalSaves[0]).toMatchObject({
      sessionId: 'sess-1',
      workoutPlanId: 'plan-1',
      status: 'cancelled',
      protocol: customProtocol,
    });
    expect(recording.activeSaves).toHaveLength(6);
    expect(frameScheduler.pendingCount()).toBe(0);
  });

  it('快速连续保存按串行队列执行，旧快照不会覆盖新快照', async () => {
    const storage = new ManualRuntimeStorage();
    const { driver } = setup({ storage });
    driver.start();
    driver.dispatch({ type: 'START' });
    driver.dispatch({ type: 'SKIP' });
    driver.dispatch({ type: 'PAUSE' });
    await flushMicrotasks();

    expect(storage.pending).toHaveLength(1);
    expect(storage.pending[0]?.snapshot).toMatchObject({ status: 'running', segmentIndex: 0 });

    storage.resolveNext();
    await flushMicrotasks();
    expect(storage.pending).toHaveLength(1);
    expect(storage.pending[0]?.snapshot).toMatchObject({ status: 'running', segmentIndex: 1 });

    storage.resolveNext();
    await flushMicrotasks();
    expect(storage.pending).toHaveLength(1);
    expect(storage.pending[0]?.snapshot).toMatchObject({ status: 'paused', segmentIndex: 1 });

    storage.resolveNext();
    await driver.flushPersistence();
    expect(storage.pending).toHaveLength(0);
    expect(storage.completed.map((entry) => entry.snapshot?.status)).toEqual([
      'running',
      'running',
      'paused',
    ]);
    expect(driver.getPersistenceStatus()).toEqual({ pending: 0, lastError: null });
  });
});

describe('保存失败与显式等待', () => {
  it('IndexedDB 保存失败不崩溃 Runtime，并向上层暴露 StorageError', async () => {
    const storage = new RecordingRuntimeStorage();
    storage.failNextActive = new Error('disk full');
    const { driver, clock, frameScheduler, persistenceErrors } = setup({ storage });
    driver.start();

    const result = driver.dispatch({ type: 'START' });
    expect(result.ok).toBe(true);
    expect(driver.getSession().status).toBe('running');
    await driver.flushPersistence();

    expect(persistenceErrors).toHaveLength(1);
    expect(persistenceErrors[0]?.error).toBeInstanceOf(StorageError);
    expect(persistenceErrors[0]?.error.message).toContain('disk full');
    expect(persistenceErrors[0]?.context).toEqual({ sessionId: 'sess-1', reason: 'start' });
    expect(driver.getPersistenceStatus().lastError).toBeInstanceOf(StorageError);

    clock.advance(1_000);
    frameScheduler.runNextFrame();
    expect(driver.getSession().currentRemainingMs).toBe(9_000);

    const pause = driver.dispatch({ type: 'PAUSE' });
    expect(pause.ok).toBe(true);
    await driver.flushPersistence();
    expect(storage.activeSaves).toHaveLength(1);
    expect(driver.getPersistenceStatus()).toEqual({ pending: 0, lastError: null });
  });

  it('dispatchAndPersist 显式等待保存结果，失败时同时返回 Runtime 结果与持久化错误', async () => {
    const storage = new RecordingRuntimeStorage();
    const { driver } = setup({ storage });
    driver.start();

    const success = await driver.dispatchAndPersist({ type: 'START' });
    expect(success.result.ok).toBe(true);
    expect(success.persistence).toEqual({ ok: true });
    expect(storage.activeSaves).toHaveLength(1);

    storage.failNextActive = new Error('quota exceeded');
    const failed = await driver.dispatchAndPersist({ type: 'PAUSE' });
    expect(failed.result.ok).toBe(true);
    expect(failed.result.session.status).toBe('paused');
    expect(failed.persistence).toMatchObject({ ok: false });
    if (failed.persistence && !failed.persistence.ok) {
      expect(failed.persistence.error).toBeInstanceOf(StorageError);
      expect(failed.persistence.error.message).toContain('quota exceeded');
    }
    expect(storage.activeSaves).toHaveLength(1);
  });

  it('被拒绝的命令不触发保存', async () => {
    const { driver, storage } = setup();
    const recording = storage as RecordingRuntimeStorage;
    driver.start();
    const rejected = driver.dispatch({ type: 'PAUSE' });
    expect(rejected.ok).toBe(false);
    await driver.flushPersistence();
    expect(recording.activeSaves).toHaveLength(0);
    expect(recording.terminalSaves).toHaveLength(0);

    const rejectedAwait = await driver.dispatchAndPersist({ type: 'SKIP' });
    expect(rejectedAwait.result.ok).toBe(false);
    expect(rejectedAwait.persistence).toBeNull();
  });

  it('saveNow 可显式等待当前快照保存', async () => {
    const storage = new RecordingRuntimeStorage();
    const { driver, clock } = setup({ storage });
    driver.start();
    driver.dispatch({ type: 'START' });
    clock.advance(2_000);

    const outcome = await driver.saveNow();
    expect(outcome).toEqual({ ok: true });
    expect(storage.activeSaves).toHaveLength(2);
    expect(storage.activeSaves[1]?.snapshot.segmentElapsedMs).toBe(2_000);
  });
});
