import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkoutPlan } from '../../core/domain/workout/WorkoutPlan';
import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import type { SessionSnapshot } from '../../core/timer/recovery/SessionSnapshot';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import { createWorkoutRuntime } from '../../core/timer/engine/WorkoutRuntime';
import { StorageError } from './StorageError';
import { buildStoredWorkoutSession } from './StoredWorkoutSession';
import {
  DEFAULT_USER_SETTINGS,
  TAKT_DB_SCHEMA_V1,
  TAKT_DB_VERSION,
  TaktDatabase,
  type StoredUserSettings,
} from './TaktDatabase';
import { TaktStorage } from './TaktStorage';

const WALL_START = 1_700_000_000_000;
let databaseCounter = 0;

interface ClosableDatabase {
  close(): void;
  delete(): Promise<void>;
}

const openedDatabases: ClosableDatabase[] = [];

function uniqueDbName(prefix = 'takt-test'): string {
  databaseCounter += 1;
  return `${prefix}-${databaseCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

async function openStorage(name = uniqueDbName()) {
  const db = new TaktDatabase(name);
  openedDatabases.push(db);
  const storage = new TaktStorage(db);
  return { db, storage, name };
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

const customProtocol: WorkoutProtocol = {
  kind: 'custom',
  prepareMs: 0,
  steps: [
    { phase: 'work', durationMs: 10_000, label: '深蹲' },
    { phase: 'rest', durationMs: 5_000 },
  ],
};

const validPlan: WorkoutPlan = {
  id: 'plan-1',
  name: '腿部间歇',
  protocol: customProtocol,
};

function makeSnapshot(
  sessionId = 'session-1',
  workoutPlanId = 'plan-1',
  elapsedMs = 1_000,
): SessionSnapshot {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
  const runtime = createWorkoutRuntime({
    sessionId,
    workoutPlanId,
    protocol: customProtocol,
    clock,
  });
  runtime.dispatch({ type: 'START' });
  clock.advance(elapsedMs);
  const snapshot = runtime.createSnapshot();
  if (!snapshot) {
    throw new Error('应创建快照');
  }
  return snapshot;
}

describe('TaktStorage 初始化与版本', () => {
  it('声明明确 Schema 版本与表结构，v1 定义保持可识别', () => {
    expect(TAKT_DB_SCHEMA_V1.workoutPlans).toContain('id');
    expect(TAKT_DB_SCHEMA_V1.workoutSessions).toContain('sessionId');
    expect(TAKT_DB_SCHEMA_V1.sessionSnapshots).toContain('savedAtWallMs');
    expect(TAKT_DB_SCHEMA_V1.userSettings).toContain('id');
    expect(TAKT_DB_VERSION).toBe(3);
    const db = new TaktDatabase();
    expect(db.verno).toBe(3);
    db.close();
  });

  it('重复 initialize 幂等且不会覆盖已有设置', async () => {
    const { storage } = await openStorage();
    await storage.initialize(1_000);
    await storage.initialize(2_000);
    expect(await storage.getUserSettings()).toEqual({
      ...DEFAULT_USER_SETTINGS,
      updatedAtWallMs: 1_000,
    });

    const saved: StoredUserSettings = {
      ...DEFAULT_USER_SETTINGS,
      soundEnabled: false,
      updatedAtWallMs: 3_000,
    };
    await storage.saveUserSettings(saved);
    await storage.initialize(4_000);
    expect(await storage.getUserSettings()).toEqual(saved);
  });

  it('从已发布 v1 升级到 v3 保留计划、会话与设置并补齐 favorite/planName/新设置字段', async () => {
    const name = uniqueDbName('takt-upgrade');
    class LegacyV1Database extends Dexie {
      constructor(dbName: string) {
        super(dbName);
        this.version(1).stores({ ...TAKT_DB_SCHEMA_V1 });
      }
    }
    const legacy = new LegacyV1Database(name);
    openedDatabases.push(legacy);
    await legacy.open();
    await legacy.table('workoutPlans').add({
      ...validPlan,
      createdAtWallMs: 1_000,
      updatedAtWallMs: 1_000,
    });
    await legacy.table('workoutSessions').add({
      sessionId: 'session-old',
      workoutPlanId: 'plan-1',
      protocol: validPlan.protocol,
      status: 'complete',
      startedAtWallMs: 1_000,
      endedAtWallMs: 2_000,
      totalPausedMs: 0,
      completedSegments: [],
      amrapProgress: null,
      updatedAtWallMs: 2_000,
    });
    await legacy.table('userSettings').add({
      id: 'default',
      soundTheme: 'classic',
      soundEnabled: false,
      voiceEnabled: true,
      soundVolume: 0.5,
      voiceVolume: 0.6,
      updatedAtWallMs: 123,
    });
    legacy.close();

    const upgraded = new TaktDatabase(name);
    openedDatabases.push(upgraded);
    await upgraded.open();
    expect(upgraded.verno).toBe(3);
    expect(await upgraded.table('workoutPlans').get('plan-1')).toMatchObject({
      id: 'plan-1',
      favorite: false,
    });
    expect(await upgraded.table('workoutSessions').get('session-old')).toMatchObject({
      planName: '腿部间歇',
      summary: null,
    });
    expect(await upgraded.userSettings.get('default')).toEqual({
      id: 'default',
      soundTheme: 'classic',
      soundEnabled: false,
      voiceEnabled: true,
      soundVolume: 0.5,
      voiceVolume: 0.6,
      voiceLanguage: 'zh-CN',
      voiceRate: 1,
      announceExerciseNames: true,
      announceCountdown: true,
      updatedAtWallMs: 123,
    });
  });

  it('getUserSettings 对缺少新字段的旧设置记录做安全归一化', async () => {
    const { db, storage } = await openStorage();
    await db.table('userSettings').put({
      id: 'default',
      soundTheme: 'subtle',
      soundEnabled: true,
      voiceEnabled: false,
      soundVolume: 0.4,
      voiceVolume: 0.7,
      updatedAtWallMs: 456,
    });
    expect(await storage.getUserSettings()).toEqual({
      ...DEFAULT_USER_SETTINGS,
      soundTheme: 'subtle',
      soundVolume: 0.4,
      voiceVolume: 0.7,
      updatedAtWallMs: 456,
    });
  });

  it('数据库升级失败时以 StorageError 暴露错误且原数据仍可读', async () => {
    const name = uniqueDbName('takt-upgrade-fail');
    const current = new TaktDatabase(name);
    openedDatabases.push(current);
    await new TaktStorage(current).createPlan(validPlan, 1_000);
    current.close();

    class FailingDatabase extends TaktDatabase {
      constructor(dbName: string) {
        super(dbName);
        this.version(4)
          .stores({ ...TAKT_DB_SCHEMA_V1 })
          .upgrade(() => {
            throw new Error('migration failed');
          });
      }
    }

    const failingDb = new FailingDatabase(name);
    openedDatabases.push(failingDb);
    const failingStorage = new TaktStorage(failingDb);
    await expect(failingStorage.open()).rejects.toBeInstanceOf(StorageError);
    failingDb.close();

    const reopened = new TaktDatabase(name);
    openedDatabases.push(reopened);
    const reopenedStorage = new TaktStorage(reopened);
    await reopenedStorage.open();
    expect(await reopenedStorage.getPlan('plan-1')).toMatchObject({ id: 'plan-1' });
  });
});

describe('WorkoutPlan CRUD', () => {
  it('创建、读取、列表、更新、删除训练计划', async () => {
    const { storage } = await openStorage();
    await storage.initialize(1_000);

    const created = await storage.createPlan(validPlan, 1_000);
    expect(created).toEqual({
      ...validPlan,
      favorite: false,
      createdAtWallMs: 1_000,
      updatedAtWallMs: 1_000,
    });
    expect(await storage.getPlan('plan-1')).toEqual(created);
    expect(await storage.listPlans()).toEqual([created]);

    const updatedPlan: WorkoutPlan = {
      ...validPlan,
      name: '腿部间歇 v2',
      protocol: { ...customProtocol, prepareMs: 5_000 },
    };
    const updated = await storage.updatePlan(updatedPlan, 2_000);
    expect(updated).toEqual({
      ...updatedPlan,
      favorite: false,
      createdAtWallMs: 1_000,
      updatedAtWallMs: 2_000,
    });
    expect(await storage.getPlan('plan-1')).toEqual(updated);

    const favorited = await storage.setPlanFavorite('plan-1', true, 3_000);
    expect(favorited).toMatchObject({ id: 'plan-1', favorite: true });
    const updatedAgain = await storage.updatePlan(updatedPlan, 4_000);
    expect(updatedAgain.favorite).toBe(true);

    await storage.deletePlan('plan-1');
    expect(await storage.getPlan('plan-1')).toBeNull();
    expect(await storage.listPlans()).toEqual([]);
  });

  it('设置不存在的计划为常用时抛出 StorageError', async () => {
    const { storage } = await openStorage();
    await expect(storage.setPlanFavorite('missing', true, 1_000)).rejects.toBeInstanceOf(
      StorageError,
    );
  });

  it('非法计划、重复 id 与更新不存在计划均抛出明确 StorageError', async () => {
    const { storage } = await openStorage();
    await storage.initialize(1_000);

    await expect(storage.createPlan({ ...validPlan, name: '   ' }, 1_000)).rejects.toMatchObject({
      operation: 'createPlan',
    });

    await storage.createPlan(validPlan, 1_000);
    await expect(storage.createPlan(validPlan, 2_000)).rejects.toBeInstanceOf(StorageError);
    await expect(storage.updatePlan({ ...validPlan, id: 'missing' }, 2_000)).rejects.toBeInstanceOf(
      StorageError,
    );
  });
});

describe('Session 与 Snapshot 存取', () => {
  it('保存并读取会话快照，支持最新快照查询与删除', async () => {
    const { storage } = await openStorage();
    await storage.initialize(1_000);

    const snapshotA = makeSnapshot('session-a', 'plan-1', 1_000);
    await storage.saveSessionSnapshot(snapshotA);
    expect(await storage.loadSessionSnapshot('session-a')).toEqual({
      status: 'ok',
      snapshot: snapshotA,
    });
    expect(await storage.loadLatestSessionSnapshot()).toEqual({
      status: 'ok',
      snapshot: snapshotA,
    });

    const snapshotB = makeSnapshot('session-b', 'plan-2', 2_000);
    await storage.saveSessionSnapshot(snapshotB);
    expect(await storage.loadLatestSessionSnapshot()).toEqual({
      status: 'ok',
      snapshot: snapshotB,
    });

    await storage.deleteSessionSnapshot('session-b');
    expect(await storage.loadSessionSnapshot('session-b')).toEqual({ status: 'missing' });
    expect(await storage.loadLatestSessionSnapshot()).toEqual({
      status: 'ok',
      snapshot: snapshotA,
    });
    expect(await storage.loadSessionSnapshot('never-existed')).toEqual({ status: 'missing' });
  });

  it('同一 Session 多次保存以最新快照为准', async () => {
    const { storage } = await openStorage();
    await storage.initialize(1_000);

    const first = makeSnapshot('same-session', 'plan-1', 1_000);
    const second = makeSnapshot('same-session', 'plan-1', 2_000);
    await storage.saveSessionSnapshot(first);
    await storage.saveSessionSnapshot(second);

    expect(await storage.loadSessionSnapshot('same-session')).toEqual({
      status: 'ok',
      snapshot: second,
    });
    expect(await storage.loadLatestSessionSnapshot()).toEqual({
      status: 'ok',
      snapshot: second,
    });
  });

  it('保存活动 Session 记录与快照，并在完成/取消时清理活动快照', async () => {
    const { storage } = await openStorage();
    await storage.initialize(1_000);

    const clock = new FakeClock({ monotonicMs: 0, wallMs: WALL_START });
    const runtime = createWorkoutRuntime({
      sessionId: 'session-1',
      workoutPlanId: 'plan-1',
      protocol: customProtocol,
      clock,
    });
    runtime.dispatch({ type: 'START' });
    clock.advance(1_000);
    const snapshot = runtime.createSnapshot();
    if (!snapshot) {
      throw new Error('应创建快照');
    }
    const activeRecord = buildStoredWorkoutSession(
      runtime.getSession(),
      customProtocol,
      WALL_START + 1_000,
    );
    await storage.saveActiveSession(activeRecord, snapshot);

    expect(await storage.getSessionRecord('session-1')).toEqual(activeRecord);
    expect(await storage.loadSessionSnapshot('session-1')).toEqual({
      status: 'ok',
      snapshot,
    });

    runtime.dispatch({ type: 'CANCEL' });
    const terminalRecord = buildStoredWorkoutSession(
      runtime.getSession(),
      customProtocol,
      WALL_START + 2_000,
    );
    await storage.saveTerminalSession(terminalRecord);
    expect(await storage.getSessionRecord('session-1')).toEqual(terminalRecord);
    expect(terminalRecord).toMatchObject({
      status: 'cancelled',
      endedAtWallMs: WALL_START + 2_000,
    });
    expect(await storage.loadSessionSnapshot('session-1')).toEqual({ status: 'missing' });
  });

  it('快照损坏时安全降级返回 corrupt 结果而不是抛出', async () => {
    const { db, storage } = await openStorage();
    await db.sessionSnapshots.put({
      sessionId: 'corrupt-session',
      workoutPlanId: 'plan-1',
      savedAtWallMs: WALL_START,
      snapshotJson: '{broken json',
    });

    const loaded = await storage.loadSessionSnapshot('corrupt-session');
    expect(loaded.status).toBe('corrupt');
    if (loaded.status === 'corrupt') {
      expect(loaded.sessionId).toBe('corrupt-session');
      expect(loaded.errors.length).toBeGreaterThan(0);
    }

    const latest = await storage.loadLatestSessionSnapshot();
    expect(latest.status).toBe('corrupt');
  });

  it('IndexedDB 写入失败时抛出带 operation 信息的 StorageError', async () => {
    const { db, storage } = await openStorage();
    const snapshot = makeSnapshot();
    vi.spyOn(db.sessionSnapshots, 'put').mockRejectedValue(new Error('disk full'));

    await expect(storage.saveSessionSnapshot(snapshot)).rejects.toMatchObject({
      name: 'StorageError',
      operation: 'saveSessionSnapshot',
    });
  });
});
