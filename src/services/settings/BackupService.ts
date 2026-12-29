import type { Clock } from '../../core/timer/clock/Clock';
import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { validateWorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import type { WorkoutSummary } from '../../core/domain/session/WorkoutSummary';
import { validateWorkoutPlan } from '../../core/domain/workout/WorkoutPlan';
import { normalizeAudioSettings, type AudioSettings } from '../audio/AudioSettings';
import { StorageError } from '../storage/StorageError';
import type {
  StoredUserSettings,
  StoredWorkoutPlan,
  StoredWorkoutSession,
} from '../storage/TaktDatabase';
import type { TaktStorage } from '../storage/TaktStorage';
import { normalizeUiSettings, type SettingsService, type UiSettings } from './SettingsService';

export interface TaktBackup {
  readonly format: 'takt-backup';
  readonly version: 1;
  readonly exportedAtWallMs: number;
  readonly workoutPlans: readonly StoredWorkoutPlan[];
  readonly workoutSessions: readonly StoredWorkoutSession[];
  readonly userSettings: StoredUserSettings;
  readonly uiSettings: UiSettings;
}

export type BackupParseResult =
  | { readonly ok: true; readonly backup: TaktBackup }
  | { readonly ok: false; readonly errors: readonly string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isNullableNonNegativeSafeInt(value: unknown): value is number | null {
  return value === null || isNonNegativeSafeInt(value);
}

const SESSION_STATUSES = new Set(['idle', 'running', 'paused', 'complete', 'cancelled']);

function parseSummary(raw: unknown, index: number, errors: string[]): WorkoutSummary | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (!isRecord(raw)) {
    errors.push(`workoutSessions[${index}].summary 非法`);
    return null;
  }
  const numericFields = [
    'wallElapsedMs',
    'effectiveTrainingMs',
    'workDurationMs',
    'restDurationMs',
    'readyDurationMs',
    'completedStages',
    'skippedStages',
    'adjustedStages',
    'endedAtWallMs',
  ] as const;
  const validNumbers = numericFields.every((field) => isNonNegativeSafeInt(raw[field]));
  const validOptionalNumbers =
    (raw.plannedDurationMs === null || isNonNegativeSafeInt(raw.plannedDurationMs)) &&
    (raw.completedRounds === null || isNonNegativeSafeInt(raw.completedRounds)) &&
    (raw.plannedRounds === null || isNonNegativeSafeInt(raw.plannedRounds));
  const validStrings =
    typeof raw.sessionId === 'string' &&
    typeof raw.workoutPlanId === 'string' &&
    typeof raw.planName === 'string' &&
    typeof raw.protocolKind === 'string' &&
    (raw.status === 'complete' || raw.status === 'cancelled');
  if (!validNumbers || !validOptionalNumbers || !validStrings) {
    errors.push(`workoutSessions[${index}].summary 字段非法`);
    return null;
  }
  return raw as unknown as WorkoutSummary;
}

function parsePlan(raw: unknown, index: number, errors: string[]): StoredWorkoutPlan | null {
  if (!isRecord(raw)) {
    errors.push(`workoutPlans[${index}] 必须是对象`);
    return null;
  }
  const id = typeof raw.id === 'string' ? raw.id : '';
  const name = typeof raw.name === 'string' ? raw.name : '';
  const protocol = raw.protocol;
  if (!isRecord(protocol)) {
    errors.push(`workoutPlans[${index}].protocol 非法`);
    return null;
  }
  const protocolResult = validateWorkoutProtocol(protocol as unknown as WorkoutProtocol);
  if (!protocolResult.valid) {
    errors.push(...protocolResult.errors.map((error) => `workoutPlans[${index}]: ${error}`));
    return null;
  }
  const planValidation = validateWorkoutPlan({
    id,
    name,
    protocol: protocol as unknown as WorkoutProtocol,
  });
  if (!planValidation.valid) {
    errors.push(...planValidation.errors.map((error) => `workoutPlans[${index}]: ${error}`));
    return null;
  }
  if (!isNonNegativeSafeInt(raw.createdAtWallMs) || !isNonNegativeSafeInt(raw.updatedAtWallMs)) {
    errors.push(`workoutPlans[${index}] 时间戳非法`);
    return null;
  }
  return {
    id,
    name,
    protocol: protocol as unknown as WorkoutProtocol,
    favorite: raw.favorite === true,
    createdAtWallMs: raw.createdAtWallMs,
    updatedAtWallMs: raw.updatedAtWallMs,
  };
}

function parseSession(raw: unknown, index: number, errors: string[]): StoredWorkoutSession | null {
  if (!isRecord(raw)) {
    errors.push(`workoutSessions[${index}] 必须是对象`);
    return null;
  }
  const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId.trim() : '';
  const workoutPlanId = typeof raw.workoutPlanId === 'string' ? raw.workoutPlanId.trim() : '';
  if (!sessionId || !workoutPlanId) {
    errors.push(`workoutSessions[${index}] 缺少 sessionId/workoutPlanId`);
    return null;
  }
  if (!isRecord(raw.protocol)) {
    errors.push(`workoutSessions[${index}].protocol 非法`);
    return null;
  }
  const protocolResult = validateWorkoutProtocol(raw.protocol as unknown as WorkoutProtocol);
  if (!protocolResult.valid) {
    errors.push(...protocolResult.errors.map((error) => `workoutSessions[${index}]: ${error}`));
    return null;
  }
  if (typeof raw.status !== 'string' || !SESSION_STATUSES.has(raw.status)) {
    errors.push(`workoutSessions[${index}].status 非法`);
    return null;
  }
  if (
    !isNullableNonNegativeSafeInt(raw.startedAtWallMs) ||
    !isNullableNonNegativeSafeInt(raw.endedAtWallMs) ||
    !isNonNegativeSafeInt(raw.totalPausedMs) ||
    !isNonNegativeSafeInt(raw.updatedAtWallMs) ||
    !Array.isArray(raw.completedSegments)
  ) {
    errors.push(`workoutSessions[${index}] 字段非法`);
    return null;
  }
  return {
    sessionId,
    workoutPlanId,
    protocol: raw.protocol as unknown as WorkoutProtocol,
    status: raw.status as StoredWorkoutSession['status'],
    ...(typeof raw.planName === 'string' && raw.planName.trim() ? { planName: raw.planName } : {}),
    startedAtWallMs: raw.startedAtWallMs,
    endedAtWallMs: raw.endedAtWallMs,
    totalPausedMs: raw.totalPausedMs,
    completedSegments: raw.completedSegments as StoredWorkoutSession['completedSegments'],
    amrapProgress: (raw.amrapProgress ?? null) as StoredWorkoutSession['amrapProgress'],
    summary: parseSummary(raw.summary, index, errors),
    updatedAtWallMs: raw.updatedAtWallMs,
  };
}

export function parseBackupPayload(input: unknown): BackupParseResult {
  let value: unknown = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input) as unknown;
    } catch {
      return { ok: false, errors: ['JSON 解析失败'] };
    }
  }
  if (!isRecord(value)) {
    return { ok: false, errors: ['备份数据必须是 JSON 对象'] };
  }
  if (value.format !== 'takt-backup') {
    return { ok: false, errors: ['不支持的备份格式'] };
  }
  if (value.version !== 1) {
    return { ok: false, errors: [`不支持的备份版本: ${String(value.version)}`] };
  }
  const errors: string[] = [];
  const exportedAtWallMs = isNonNegativeSafeInt(value.exportedAtWallMs)
    ? value.exportedAtWallMs
    : 0;

  const workoutPlans: StoredWorkoutPlan[] = [];
  if (!Array.isArray(value.workoutPlans)) {
    errors.push('workoutPlans 必须是数组');
  } else {
    value.workoutPlans.forEach((raw, index) => {
      const plan = parsePlan(raw, index, errors);
      if (plan) {
        workoutPlans.push(plan);
      }
    });
  }

  const workoutSessions: StoredWorkoutSession[] = [];
  if (!Array.isArray(value.workoutSessions)) {
    errors.push('workoutSessions 必须是数组');
  } else {
    value.workoutSessions.forEach((raw, index) => {
      const session = parseSession(raw, index, errors);
      if (session) {
        workoutSessions.push(session);
      }
    });
  }

  const settingsRecord = isRecord(value.userSettings) ? value.userSettings : {};
  const normalizedAudio: AudioSettings = normalizeAudioSettings(settingsRecord);
  const updatedAtWallMs = isNonNegativeSafeInt(settingsRecord.updatedAtWallMs)
    ? settingsRecord.updatedAtWallMs
    : 0;
  const userSettings: StoredUserSettings = {
    id: 'default',
    ...normalizedAudio,
    updatedAtWallMs,
  };
  const uiSettings = normalizeUiSettings(value.uiSettings);

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    backup: {
      format: 'takt-backup',
      version: 1,
      exportedAtWallMs,
      workoutPlans,
      workoutSessions,
      userSettings,
      uiSettings,
    },
  };
}

export interface BackupServiceOptions {
  readonly storage: TaktStorage;
  readonly settings: SettingsService;
  readonly clock: Clock;
}

export class BackupService {
  private readonly storage: TaktStorage;
  private readonly settings: SettingsService;
  private readonly clock: Clock;

  constructor(options: BackupServiceOptions) {
    this.storage = options.storage;
    this.settings = options.settings;
    this.clock = options.clock;
  }

  async createBackup(): Promise<TaktBackup> {
    const [workoutPlans, workoutSessions] = await Promise.all([
      this.storage.listPlans(),
      this.storage.listSessionRecords(),
    ]);
    const audio = this.settings.getAudioSettings();
    return {
      format: 'takt-backup',
      version: 1,
      exportedAtWallMs: Math.floor(Math.max(0, this.clock.wallNow())),
      workoutPlans,
      workoutSessions,
      userSettings: {
        id: 'default',
        ...audio,
        updatedAtWallMs: Math.floor(Math.max(0, this.clock.wallNow())),
      },
      uiSettings: this.settings.getUiSettings(),
    };
  }

  async importPayload(
    input: unknown,
    options: { readonly conflictPolicy?: 'overwrite' | 'skip' } = {},
  ): Promise<
    | {
        readonly ok: true;
        readonly plans: number;
        readonly sessions: number;
        readonly skipped: number;
      }
    | { readonly ok: false; readonly errors: readonly string[] }
  > {
    const parsed = parseBackupPayload(input);
    if (!parsed.ok) {
      return parsed;
    }
    const backup = parsed.backup;
    let counts;
    try {
      counts = await this.storage.importBackupData(
        {
          workoutPlans: backup.workoutPlans,
          workoutSessions: backup.workoutSessions,
          userSettings: backup.userSettings,
        },
        options.conflictPolicy ?? 'overwrite',
      );
    } catch (error) {
      return {
        ok: false,
        errors: [
          error instanceof StorageError || error instanceof Error ? error.message : String(error),
        ],
      };
    }
    this.settings.applyImportedSettings(backup.userSettings, backup.uiSettings);
    return {
      ok: true,
      plans: counts.plansImported,
      sessions: counts.sessionsImported,
      skipped: counts.plansSkipped + counts.sessionsSkipped,
    };
  }
}
