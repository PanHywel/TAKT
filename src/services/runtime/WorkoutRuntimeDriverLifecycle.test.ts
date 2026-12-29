import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import {
  FakeFrameScheduler,
  FakePageLifecycle,
  ManualRuntimeStorage,
  RecordingRuntimeStorage,
  flushMicrotasks,
} from '../../tests/fakeDriverDependencies';
import { SessionOwnershipRegistry } from './SessionOwnershipRegistry';
import { createWorkoutRuntimeDriver, type RuntimePersistenceStore } from './WorkoutRuntimeDriver';

const WALL_START = 1_700_000_000_000;

const customProtocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000 },
    { phase: 'rest', durationMs: 5_000 },
    { phase: 'work', durationMs: 10_000 },
  ],
};

function setup(storage: RuntimePersistenceStore = new RecordingRuntimeStorage()) {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
  const frameScheduler = new FakeFrameScheduler();
  const lifecycle = new FakePageLifecycle();
  const driver = createWorkoutRuntimeDriver({
    sessionId: 'sess-1',
    workoutPlanId: 'plan-1',
    protocol: customProtocol,
    clock,
    lifecycle,
    frameScheduler,
    storage,
    ownership: new SessionOwnershipRegistry(),
  });
  return { driver, clock, frameScheduler, lifecycle, storage };
}

describe('Runtime Driver 页面生命周期', () => {
  it('页面隐藏时停止 rAF 并尽力保存快照，重新可见时立即重算进度并恢复驱动', async () => {
    const storage = new RecordingRuntimeStorage();
    const { driver, clock, frameScheduler, lifecycle } = setup(storage);
    driver.start();
    driver.dispatch({ type: 'START' });
    expect(frameScheduler.pendingCount()).toBe(1);
    await driver.flushPersistence();

    clock.advance(2_000);
    lifecycle.setVisible(false);
    await driver.flushPersistence();
    expect(frameScheduler.pendingCount()).toBe(0);
    expect(storage.activeSaves).toHaveLength(2);
    expect(storage.activeSaves[1]?.snapshot.segmentElapsedMs).toBe(2_000);

    clock.advance(7_000);
    expect(frameScheduler.pendingCount()).toBe(0);
    expect(driver.getSession().currentRemainingMs).toBe(8_000);

    lifecycle.setVisible(true);
    await driver.flushPersistence();
    expect(driver.getSession().currentRemainingMs).toBe(1_000);
    expect(storage.activeSaves).toHaveLength(3);
    expect(storage.activeSaves[2]?.snapshot.segmentElapsedMs).toBe(9_000);
    expect(frameScheduler.pendingCount()).toBe(1);
  });

  it('页面隐藏期间跨越阶段，重新可见时立即定位到正确阶段并保存', async () => {
    const storage = new RecordingRuntimeStorage();
    const { driver, clock, frameScheduler, lifecycle } = setup(storage);
    driver.start();
    driver.dispatch({ type: 'START' });
    await driver.flushPersistence();

    clock.advance(2_000);
    lifecycle.setVisible(false);
    clock.advance(10_000); // 总 elapsed 12s -> rest 片段已进行 2s
    lifecycle.setVisible(true);
    await driver.flushPersistence();

    expect(driver.getSession()).toMatchObject({
      status: 'running',
      segmentIndex: 1,
      currentRemainingMs: 3_000,
    });
    expect(storage.activeSaves.at(-1)?.snapshot).toMatchObject({
      segmentIndex: 1,
      segmentElapsedMs: 2_000,
    });
    expect(frameScheduler.pendingCount()).toBe(1);
  });

  it('页面隐藏期间训练结束，重新可见时更新为 complete 并保存终态', async () => {
    const storage = new RecordingRuntimeStorage();
    const { driver, clock, frameScheduler, lifecycle } = setup(storage);
    driver.start();
    driver.dispatch({ type: 'START' });
    await driver.flushPersistence();

    clock.advance(1_000);
    lifecycle.setVisible(false);
    clock.advance(100_000);
    lifecycle.setVisible(true);
    await driver.flushPersistence();

    expect(driver.getSession().status).toBe('complete');
    expect(storage.terminalSaves).toHaveLength(1);
    expect(storage.terminalSaves[0]?.status).toBe('complete');
    expect(frameScheduler.pendingCount()).toBe(0);
  });

  it('pagehide 触发尽力而为保存且不阻塞页面关闭', async () => {
    const storage = new ManualRuntimeStorage();
    const { driver, clock, frameScheduler, lifecycle } = setup(storage);
    driver.start();
    driver.dispatch({ type: 'START' });
    await flushMicrotasks();
    storage.resolveNext();
    await flushMicrotasks();

    clock.advance(1_000);
    lifecycle.emitPageHide();
    expect(frameScheduler.pendingCount()).toBe(0);
    await flushMicrotasks();
    expect(storage.pending).toHaveLength(1);
    expect(storage.pending[0]?.snapshot?.segmentElapsedMs).toBe(1_000);
    storage.resolveNext();
    await driver.flushPersistence();
    expect(driver.getPersistenceStatus().pending).toBe(0);
  });

  it('stop 后生命周期事件不再驱动或保存', async () => {
    const storage = new RecordingRuntimeStorage();
    const { driver, clock, lifecycle } = setup(storage);
    driver.start();
    driver.dispatch({ type: 'START' });
    await driver.flushPersistence();
    driver.stop();
    const beforeSaves = storage.activeSaves.length;

    clock.advance(5_000);
    lifecycle.setVisible(false);
    lifecycle.setVisible(true);
    lifecycle.emitPageHide();
    await driver.flushPersistence();
    expect(storage.activeSaves).toHaveLength(beforeSaves);
  });

  it('pageshow 与 visible 一样立即重算进度并恢复 rAF 驱动', async () => {
    const storage = new RecordingRuntimeStorage();
    const { driver, clock, frameScheduler, lifecycle } = setup(storage);
    driver.start();
    driver.dispatch({ type: 'START' });
    await driver.flushPersistence();

    clock.advance(2_000);
    lifecycle.setVisible(false);
    clock.advance(5_000);
    lifecycle.visible = true;
    lifecycle.emit('pageshow');
    await driver.flushPersistence();

    expect(driver.getSession().currentRemainingMs).toBe(3_000);
    expect(frameScheduler.pendingCount()).toBe(1);
    expect(storage.activeSaves.at(-1)?.snapshot.segmentElapsedMs).toBe(7_000);
  });

  it('manageLifecycle=false 时由外部协调器调用 handleLifecycleEvent', async () => {
    const storage = new RecordingRuntimeStorage();
    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
    const frameScheduler = new FakeFrameScheduler();
    const lifecycle = new FakePageLifecycle();
    const driver = createWorkoutRuntimeDriver({
      sessionId: 'sess-external',
      workoutPlanId: 'plan-1',
      protocol: customProtocol,
      clock,
      lifecycle,
      frameScheduler,
      storage,
      ownership: new SessionOwnershipRegistry(),
      manageLifecycle: false,
    });
    driver.start();
    expect(lifecycle.listenerCount()).toBe(0);

    driver.dispatch({ type: 'START' });
    expect(frameScheduler.pendingCount()).toBe(1);
    clock.advance(2_000);
    driver.handleLifecycleEvent('hidden');
    await driver.flushPersistence();
    expect(frameScheduler.pendingCount()).toBe(0);
    expect(storage.activeSaves.at(-1)?.snapshot.segmentElapsedMs).toBe(2_000);

    clock.advance(3_000);
    driver.handleLifecycleEvent('pageshow');
    await driver.flushPersistence();
    expect(driver.getSession().currentRemainingMs).toBe(5_000);
    expect(frameScheduler.pendingCount()).toBe(1);
    driver.stop();
  });

  it('Session 状态变化通过 addSessionStatusListener 通知并支持取消订阅', async () => {
    const { driver } = setup();
    const statuses: string[] = [];
    const unsubscribe = driver.addSessionStatusListener((session) => {
      statuses.push(session.status);
    });
    driver.start();
    driver.dispatch({ type: 'START' });
    driver.dispatch({ type: 'PAUSE' });
    driver.dispatch({ type: 'RESUME' });
    driver.dispatch({ type: 'CANCEL' });
    expect(statuses).toEqual(['running', 'paused', 'running', 'cancelled']);

    unsubscribe();
    driver.stop();
    const afterUnsubscribe = setup();
    const seen: string[] = [];
    const off = afterUnsubscribe.driver.addSessionStatusListener((session) => {
      seen.push(session.status);
    });
    off();
    afterUnsubscribe.driver.start();
    afterUnsubscribe.driver.dispatch({ type: 'START' });
    expect(seen).toEqual([]);
  });
});
