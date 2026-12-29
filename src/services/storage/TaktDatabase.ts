import Dexie, { type Table } from 'dexie';

import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import type {
  AmrapProgress,
  CompletedSegmentRecord,
  WorkoutSessionStatus,
} from '../../core/domain/session/WorkoutSession';
import type { WorkoutSummary } from '../../core/domain/session/WorkoutSummary';
import {
  DEFAULT_AUDIO_SETTINGS,
  normalizeAudioSettings,
  type AudioSettings,
} from '../audio/AudioSettings';

export const TAKT_DB_NAME = 'takt';
export const TAKT_DB_VERSION = 3;

/** 已发布的 v1 Schema，禁止修改其定义。 */
export const TAKT_DB_SCHEMA_V1: Record<string, string> = {
  workoutPlans: 'id, updatedAtWallMs',
  workoutSessions: 'sessionId, workoutPlanId, status, updatedAtWallMs',
  sessionSnapshots: 'sessionId, savedAtWallMs',
  userSettings: 'id',
};

/** v2 未改变表/索引结构，仅通过 upgrade 迁移 UserSettings 新增字段。 */
export const TAKT_DB_SCHEMA_V2: Record<string, string> = { ...TAKT_DB_SCHEMA_V1 };

/** v3 新增计划 favorite 索引与 Session endedAtWallMs 索引，并迁移历史记录摘要字段。 */
export const TAKT_DB_SCHEMA_V3: Record<string, string> = {
  ...TAKT_DB_SCHEMA_V2,
  workoutPlans: 'id, updatedAtWallMs, favorite',
  workoutSessions: 'sessionId, workoutPlanId, status, updatedAtWallMs, endedAtWallMs',
};

export interface StoredWorkoutPlan {
  readonly id: string;
  readonly name: string;
  readonly protocol: WorkoutProtocol;
  readonly favorite: boolean;
  readonly createdAtWallMs: number;
  readonly updatedAtWallMs: number;
}

export interface StoredWorkoutSession {
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly protocol: WorkoutProtocol;
  readonly status: WorkoutSessionStatus;
  readonly planName?: string;
  readonly startedAtWallMs: number | null;
  readonly endedAtWallMs: number | null;
  readonly totalPausedMs: number;
  readonly completedSegments: readonly CompletedSegmentRecord[];
  readonly amrapProgress: AmrapProgress | null;
  readonly summary?: WorkoutSummary | null;
  readonly updatedAtWallMs: number;
}

export interface SessionSnapshotRow {
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly savedAtWallMs: number;
  readonly snapshotJson: string;
}

export type { SoundTheme, VoiceLanguage } from '../audio/AudioSettings';

export interface StoredUserSettings extends AudioSettings {
  readonly id: 'default';
  readonly updatedAtWallMs: number;
}

export const DEFAULT_USER_SETTINGS: StoredUserSettings = {
  id: 'default',
  ...DEFAULT_AUDIO_SETTINGS,
  updatedAtWallMs: 0,
};

export class TaktDatabase extends Dexie {
  readonly workoutPlans!: Table<StoredWorkoutPlan, string>;
  readonly workoutSessions!: Table<StoredWorkoutSession, string>;
  readonly sessionSnapshots!: Table<SessionSnapshotRow, string>;
  readonly userSettings!: Table<StoredUserSettings, string>;

  constructor(name: string = TAKT_DB_NAME) {
    super(name);
    this.version(1).stores({ ...TAKT_DB_SCHEMA_V1 });
    this.version(2)
      .stores({ ...TAKT_DB_SCHEMA_V2 })
      .upgrade(async (transaction) => {
        await transaction
          .table('userSettings')
          .toCollection()
          .modify((settings: Record<string, unknown>) => {
            Object.assign(settings, normalizeAudioSettings(settings));
          });
      });
    this.version(3)
      .stores({ ...TAKT_DB_SCHEMA_V3 })
      .upgrade(async (transaction) => {
        const planNames = new Map<string, string>();
        await transaction
          .table('workoutPlans')
          .toCollection()
          .modify((plan: Record<string, unknown>) => {
            if (typeof plan.favorite !== 'boolean') {
              plan.favorite = false;
            }
            if (typeof plan.id === 'string' && typeof plan.name === 'string') {
              planNames.set(plan.id, plan.name);
            }
          });
        await transaction
          .table('workoutSessions')
          .toCollection()
          .modify((session: Record<string, unknown>) => {
            if (typeof session.planName !== 'string') {
              session.planName = planNames.get(String(session.workoutPlanId)) ?? '训练记录';
            }
            if (session.summary === undefined) {
              session.summary = null;
            }
          });
      });
  }
}
