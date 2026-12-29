import type { WorkoutPlan } from '../../core/domain/workout/WorkoutPlan';
import { validateWorkoutPlan } from '../../core/domain/workout/WorkoutPlan';
import type { SessionSnapshot } from '../../core/timer/recovery/SessionSnapshot';
import {
  parseSessionSnapshot,
  serializeSessionSnapshot,
} from '../../core/timer/recovery/SessionSnapshot';
import { normalizeAudioSettings, validateAudioSettings } from '../audio/AudioSettings';
import { StorageError } from './StorageError';
import {
  DEFAULT_USER_SETTINGS,
  type SessionSnapshotRow,
  type StoredUserSettings,
  type StoredWorkoutPlan,
  type StoredWorkoutSession,
  TaktDatabase,
} from './TaktDatabase';

export type SessionSnapshotLoadResult =
  | { readonly status: 'missing' }
  | { readonly status: 'ok'; readonly snapshot: SessionSnapshot }
  | { readonly status: 'corrupt'; readonly sessionId: string; readonly errors: readonly string[] };

export type LatestSessionSnapshotLoadResult =
  | { readonly status: 'none' }
  | { readonly status: 'ok'; readonly snapshot: SessionSnapshot }
  | { readonly status: 'corrupt'; readonly sessionId: string; readonly errors: readonly string[] };

export interface ImportBackupDataResult {
  readonly plansImported: number;
  readonly plansSkipped: number;
  readonly sessionsImported: number;
  readonly sessionsSkipped: number;
}

function normalizeStoredPlan(record: StoredWorkoutPlan): StoredWorkoutPlan {
  return {
    ...record,
    favorite: record.favorite === true,
  };
}

async function wrapStorage<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof StorageError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new StorageError(operation, message, error);
  }
}

function normalizeWallMs(value: number, operation: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new StorageError(operation, '时间戳必须是非负安全整数');
  }
  return value;
}

function validatePlanForStorage(plan: WorkoutPlan, operation: string): void {
  const validation = validateWorkoutPlan(plan);
  if (!validation.valid) {
    throw new StorageError(operation, `训练计划非法: ${validation.errors.join('；')}`);
  }
}

function validateUserSettings(settings: StoredUserSettings): void {
  const errors: string[] = [];
  if (settings.id !== 'default') {
    errors.push('id 必须为 default');
  }
  errors.push(...validateAudioSettings(settings));
  if (!Number.isSafeInteger(settings.updatedAtWallMs) || settings.updatedAtWallMs < 0) {
    errors.push('updatedAtWallMs 必须是非负安全整数');
  }
  if (errors.length > 0) {
    throw new StorageError('saveUserSettings', errors.join('；'));
  }
}

function normalizeStoredUserSettings(raw: unknown): StoredUserSettings {
  const record =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const audio = normalizeAudioSettings(record);
  const updatedAtWallMs =
    typeof record.updatedAtWallMs === 'number' &&
    Number.isSafeInteger(record.updatedAtWallMs) &&
    record.updatedAtWallMs >= 0
      ? record.updatedAtWallMs
      : 0;
  return {
    id: 'default',
    ...audio,
    updatedAtWallMs,
  };
}

function toSnapshotRow(snapshot: SessionSnapshot): SessionSnapshotRow {
  return {
    sessionId: snapshot.sessionId,
    workoutPlanId: snapshot.workoutPlanId,
    savedAtWallMs: snapshot.savedAtWallMs,
    snapshotJson: serializeSessionSnapshot(snapshot),
  };
}

export class TaktStorage {
  constructor(private readonly db: TaktDatabase) {}

  async open(): Promise<void> {
    await wrapStorage('open', async () => {
      await this.db.open();
    });
  }

  close(): void {
    this.db.close();
  }

  /** 打开数据库并确保基础 UserSettings 存在；可重复调用。 */
  async initialize(nowWallMs = 0): Promise<void> {
    await wrapStorage('initialize', async () => {
      await this.db.open();
      const existing = await this.db.userSettings.get('default');
      if (!existing) {
        await this.db.userSettings.put({
          ...DEFAULT_USER_SETTINGS,
          updatedAtWallMs: normalizeWallMs(Math.floor(nowWallMs), 'initialize'),
        });
      }
    });
  }

  async createPlan(plan: WorkoutPlan, nowWallMs: number): Promise<StoredWorkoutPlan> {
    return wrapStorage('createPlan', async () => {
      validatePlanForStorage(plan, 'createPlan');
      const timestamp = normalizeWallMs(Math.floor(nowWallMs), 'createPlan');
      const record: StoredWorkoutPlan = {
        ...plan,
        favorite: false,
        createdAtWallMs: timestamp,
        updatedAtWallMs: timestamp,
      };
      await this.db.workoutPlans.add(record);
      return record;
    });
  }

  async getPlan(id: string): Promise<StoredWorkoutPlan | null> {
    return wrapStorage('getPlan', async () => {
      const record = await this.db.workoutPlans.get(id);
      return record ? normalizeStoredPlan(record) : null;
    });
  }

  async listPlans(): Promise<StoredWorkoutPlan[]> {
    return wrapStorage('listPlans', async () =>
      (await this.db.workoutPlans.toArray()).map(normalizeStoredPlan),
    );
  }

  async updatePlan(plan: WorkoutPlan, nowWallMs: number): Promise<StoredWorkoutPlan> {
    return wrapStorage('updatePlan', async () => {
      validatePlanForStorage(plan, 'updatePlan');
      const existing = await this.db.workoutPlans.get(plan.id);
      if (!existing) {
        throw new StorageError('updatePlan', `计划不存在: ${plan.id}`);
      }
      const record: StoredWorkoutPlan = {
        ...plan,
        favorite: existing.favorite === true,
        createdAtWallMs: existing.createdAtWallMs,
        updatedAtWallMs: normalizeWallMs(Math.floor(nowWallMs), 'updatePlan'),
      };
      await this.db.workoutPlans.put(record);
      return record;
    });
  }

  async setPlanFavorite(
    id: string,
    favorite: boolean,
    nowWallMs: number,
  ): Promise<StoredWorkoutPlan> {
    return wrapStorage('setPlanFavorite', async () => {
      const existing = await this.db.workoutPlans.get(id);
      if (!existing) {
        throw new StorageError('setPlanFavorite', `计划不存在: ${id}`);
      }
      const record: StoredWorkoutPlan = {
        ...normalizeStoredPlan(existing),
        favorite,
        updatedAtWallMs: normalizeWallMs(Math.floor(nowWallMs), 'setPlanFavorite'),
      };
      await this.db.workoutPlans.put(record);
      return record;
    });
  }

  async deletePlan(id: string): Promise<void> {
    await wrapStorage('deletePlan', async () => {
      await this.db.workoutPlans.delete(id);
    });
  }

  // ---- UserSettings ----

  async getUserSettings(): Promise<StoredUserSettings> {
    return wrapStorage('getUserSettings', async () => {
      const stored = await this.db.userSettings.get('default');
      return stored ? normalizeStoredUserSettings(stored) : { ...DEFAULT_USER_SETTINGS };
    });
  }

  async saveUserSettings(settings: StoredUserSettings): Promise<void> {
    await wrapStorage('saveUserSettings', async () => {
      validateUserSettings(settings);
      await this.db.userSettings.put(settings);
    });
  }

  // ---- WorkoutSession records ----

  async saveSessionRecord(record: StoredWorkoutSession): Promise<void> {
    await wrapStorage('saveSessionRecord', async () => {
      await this.db.workoutSessions.put(record);
    });
  }

  async getSessionRecord(sessionId: string): Promise<StoredWorkoutSession | null> {
    return wrapStorage(
      'getSessionRecord',
      async () => (await this.db.workoutSessions.get(sessionId)) ?? null,
    );
  }

  async listSessionRecords(): Promise<StoredWorkoutSession[]> {
    return wrapStorage('listSessionRecords', async () => this.db.workoutSessions.toArray());
  }

  async deleteSessionRecord(sessionId: string): Promise<void> {
    await wrapStorage('deleteSessionRecord', async () => {
      await this.db.workoutSessions.delete(sessionId);
    });
  }

  async importBackupData(
    data: {
      readonly workoutPlans: readonly StoredWorkoutPlan[];
      readonly workoutSessions: readonly StoredWorkoutSession[];
      readonly userSettings: StoredUserSettings;
    },
    conflictPolicy: 'overwrite' | 'skip' = 'overwrite',
  ): Promise<ImportBackupDataResult> {
    return wrapStorage('importBackupData', async () => {
      return this.db.transaction(
        'rw',
        this.db.workoutPlans,
        this.db.workoutSessions,
        this.db.userSettings,
        async () => {
          let plansImported = 0;
          let plansSkipped = 0;
          let sessionsImported = 0;
          let sessionsSkipped = 0;

          for (const plan of data.workoutPlans) {
            const exists = (await this.db.workoutPlans.get(plan.id)) !== undefined;
            if (exists && conflictPolicy === 'skip') {
              plansSkipped += 1;
            } else {
              await this.db.workoutPlans.put(normalizeStoredPlan(plan));
              plansImported += 1;
            }
          }
          for (const session of data.workoutSessions) {
            const exists = (await this.db.workoutSessions.get(session.sessionId)) !== undefined;
            if (exists && conflictPolicy === 'skip') {
              sessionsSkipped += 1;
            } else {
              await this.db.workoutSessions.put(session);
              sessionsImported += 1;
            }
          }
          await this.db.userSettings.put(data.userSettings);
          return { plansImported, plansSkipped, sessionsImported, sessionsSkipped };
        },
      );
    });
  }

  // ---- Session snapshots ----

  async saveSessionSnapshot(snapshot: SessionSnapshot): Promise<void> {
    await wrapStorage('saveSessionSnapshot', async () => {
      await this.db.sessionSnapshots.put(toSnapshotRow(snapshot));
    });
  }

  async saveActiveSession(record: StoredWorkoutSession, snapshot: SessionSnapshot): Promise<void> {
    await wrapStorage('saveActiveSession', async () => {
      if (record.sessionId !== snapshot.sessionId) {
        throw new StorageError('saveActiveSession', 'Session 记录与快照的 sessionId 不一致');
      }
      await this.db.transaction(
        'rw',
        this.db.workoutSessions,
        this.db.sessionSnapshots,
        async () => {
          await this.db.workoutSessions.put(record);
          await this.db.sessionSnapshots.put(toSnapshotRow(snapshot));
        },
      );
    });
  }

  async saveTerminalSession(record: StoredWorkoutSession): Promise<void> {
    await wrapStorage('saveTerminalSession', async () => {
      await this.db.transaction(
        'rw',
        this.db.workoutSessions,
        this.db.sessionSnapshots,
        async () => {
          await this.db.workoutSessions.put(record);
          await this.db.sessionSnapshots.delete(record.sessionId);
        },
      );
    });
  }

  async deleteSessionSnapshot(sessionId: string): Promise<void> {
    await wrapStorage('deleteSessionSnapshot', async () => {
      await this.db.sessionSnapshots.delete(sessionId);
    });
  }

  async loadSessionSnapshot(sessionId: string): Promise<SessionSnapshotLoadResult> {
    return wrapStorage('loadSessionSnapshot', async () => {
      const row = await this.db.sessionSnapshots.get(sessionId);
      if (!row) {
        return { status: 'missing' };
      }
      return parseSnapshotRow(row);
    });
  }

  async loadLatestSessionSnapshot(): Promise<LatestSessionSnapshotLoadResult> {
    return wrapStorage('loadLatestSessionSnapshot', async () => {
      const rows = await this.db.sessionSnapshots.toArray();
      let latest: SessionSnapshotRow | null = null;
      for (const row of rows) {
        if (!latest || row.savedAtWallMs > latest.savedAtWallMs) {
          latest = row;
        }
      }
      if (!latest) {
        return { status: 'none' };
      }
      return parseSnapshotRow(latest);
    });
  }
}

function parseSnapshotRow(
  row: SessionSnapshotRow,
):
  | { status: 'ok'; snapshot: SessionSnapshot }
  | { status: 'corrupt'; sessionId: string; errors: readonly string[] } {
  const parsed = parseSessionSnapshot(row.snapshotJson);
  if (!parsed.ok) {
    return { status: 'corrupt', sessionId: row.sessionId, errors: parsed.errors };
  }
  if (parsed.snapshot.sessionId !== row.sessionId) {
    return {
      status: 'corrupt',
      sessionId: row.sessionId,
      errors: ['快照中的 sessionId 与存储行不一致'],
    };
  }
  return { status: 'ok', snapshot: parsed.snapshot };
}
