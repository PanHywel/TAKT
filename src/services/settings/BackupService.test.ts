import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { FakeClock } from '../../core/timer/clock/FakeClock';
import {
  FakeAudioContextController,
  FakeAudioRenderer,
  FakeSpeechSynthesisAdapter,
} from '../../tests/fakeAudioDependencies';
import { AudioEngine } from '../audio/AudioEngine';
import { DEFAULT_AUDIO_SETTINGS } from '../audio/AudioSettings';
import { StorageError } from '../storage/StorageError';
import { TaktDatabase } from '../storage/TaktDatabase';
import { TaktStorage } from '../storage/TaktStorage';
import { BackupService, parseBackupPayload } from './BackupService';
import { DEFAULT_UI_SETTINGS, SettingsService } from './SettingsService';

class MemoryKeyValueStorage {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const opened: TaktDatabase[] = [];
let counter = 0;

const protocol: WorkoutProtocol = {
  kind: 'tabata',
  rounds: 4,
  workMs: 20_000,
  restMs: 10_000,
  prepareMs: 0,
};

async function setupBackup() {
  counter += 1;
  const db = new TaktDatabase(`backup-test-${counter}`);
  opened.push(db);
  const storage = new TaktStorage(db);
  await storage.initialize(1_000);
  const clock = new FakeClock({ monotonicMs: 0, wallMs: 10_000 });
  const audioEngine = new AudioEngine({
    renderer: new FakeAudioRenderer(),
    speechAdapter: new FakeSpeechSynthesisAdapter(),
    audioContext: new FakeAudioContextController(),
    clock,
    settings: DEFAULT_AUDIO_SETTINGS,
  });
  const settings = new SettingsService({
    storage,
    audioEngine,
    keyValue: new MemoryKeyValueStorage(),
    clock,
  });
  await settings.initialize();
  const backup = new BackupService({ storage, settings, clock });
  return { storage, settings, backup };
}

afterEach(async () => {
  while (opened.length > 0) {
    const db = opened.pop();
    if (db) {
      db.close();
      await db.delete();
    }
  }
});

describe('BackupService', () => {
  it('创建、导出并重新导入 JSON 备份，保留计划/记录/设置', async () => {
    const first = await setupBackup();
    await first.storage.createPlan({ id: 'plan-1', name: 'Tabata 4', protocol }, 1_000);
    await first.storage.saveSessionRecord({
      sessionId: 'session-1',
      workoutPlanId: 'plan-1',
      protocol,
      status: 'complete',
      startedAtWallMs: 1_000,
      endedAtWallMs: 9_000,
      totalPausedMs: 0,
      completedSegments: [],
      amrapProgress: null,
      updatedAtWallMs: 9_000,
    });
    await first.settings.updateAudioSettings({
      soundTheme: 'subtle',
      voiceEnabled: true,
      voiceLanguage: 'en-US',
    });
    first.settings.updateUiSettings({ motion: 'reduced', defaultRounds: 7 });

    const exported = await first.backup.createBackup();
    expect(exported).toMatchObject({
      format: 'takt-backup',
      version: 1,
      exportedAtWallMs: 10_000,
    });
    expect(exported.workoutPlans).toHaveLength(1);
    expect(exported.workoutSessions).toHaveLength(1);
    expect(exported.uiSettings.defaultRounds).toBe(7);

    const second = await setupBackup();
    const result = await second.backup.importPayload(JSON.stringify(exported));
    expect(result).toEqual({ ok: true, plans: 1, sessions: 1, skipped: 0 });
    expect(await second.storage.getPlan('plan-1')).toMatchObject({ name: 'Tabata 4' });
    expect(await second.storage.getSessionRecord('session-1')).toMatchObject({
      status: 'complete',
    });
    expect(second.settings.getAudioSettings()).toMatchObject({
      soundTheme: 'subtle',
      voiceEnabled: true,
      voiceLanguage: 'en-US',
    });
    expect(second.settings.getUiSettings()).toMatchObject({
      motion: 'reduced',
      defaultRounds: 7,
    });
  });

  it('解析旧备份缺失 uiSettings 时回退默认显示设置', () => {
    const legacy = {
      format: 'takt-backup',
      version: 1,
      exportedAtWallMs: 1_000,
      workoutPlans: [
        {
          id: 'p1',
          name: 'Old',
          protocol,
          createdAtWallMs: 100,
          updatedAtWallMs: 200,
        },
      ],
      workoutSessions: [],
      userSettings: {
        id: 'default',
        soundEnabled: true,
        soundTheme: 'classic',
        soundVolume: 0.4,
        voiceEnabled: false,
        voiceVolume: 0.5,
        updatedAtWallMs: 300,
      },
    };
    const result = parseBackupPayload(legacy);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.backup.uiSettings).toEqual(DEFAULT_UI_SETTINGS);
      expect(result.backup.userSettings).toMatchObject({
        soundTheme: 'classic',
        voiceLanguage: 'zh-CN',
        voiceRate: 1,
        announceExerciseNames: true,
        announceCountdown: true,
      });
    }
  });

  it('导入冲突支持跳过已存在数据与覆盖同 ID 数据', async () => {
    const source = await setupBackup();
    await source.storage.createPlan({ id: 'plan-1', name: '导入版本', protocol }, 1_000);
    const exported = await source.backup.createBackup();

    const target = await setupBackup();
    await target.storage.createPlan({ id: 'plan-1', name: '本地版本', protocol }, 1_000);

    const skipped = await target.backup.importPayload(exported, { conflictPolicy: 'skip' });
    expect(skipped).toEqual({ ok: true, plans: 0, sessions: 0, skipped: 1 });
    expect(await target.storage.getPlan('plan-1')).toMatchObject({ name: '本地版本' });

    const overwritten = await target.backup.importPayload(exported, {
      conflictPolicy: 'overwrite',
    });
    expect(overwritten).toEqual({ ok: true, plans: 1, sessions: 0, skipped: 0 });
    expect(await target.storage.getPlan('plan-1')).toMatchObject({ name: '导入版本' });
  });

  it('拒绝损坏 JSON、未知格式/版本及非法计划', () => {
    expect(parseBackupPayload('{bad').ok).toBe(false);
    expect(parseBackupPayload({ format: 'other', version: 1 }).ok).toBe(false);
    expect(parseBackupPayload({ format: 'takt-backup', version: 2 }).ok).toBe(false);
    const invalidPlan = parseBackupPayload({
      format: 'takt-backup',
      version: 1,
      exportedAtWallMs: 0,
      workoutPlans: [
        {
          id: 'bad',
          name: 'Bad',
          protocol: { kind: 'tabata', rounds: 0, workMs: 0, restMs: 0, prepareMs: 0 },
          createdAtWallMs: 0,
          updatedAtWallMs: 0,
        },
      ],
      workoutSessions: [],
      userSettings: DEFAULT_AUDIO_SETTINGS,
    });
    expect(invalidPlan.ok).toBe(false);
  });

  it('存储写入失败返回明确错误', async () => {
    const { backup, storage } = await setupBackup();
    vi.spyOn(storage, 'importBackupData').mockRejectedValue(
      new StorageError('importBackupData', 'disk full'),
    );
    const failed = await backup.importPayload({
      format: 'takt-backup',
      version: 1,
      exportedAtWallMs: 0,
      workoutPlans: [],
      workoutSessions: [],
      userSettings: {
        id: 'default',
        ...DEFAULT_AUDIO_SETTINGS,
        updatedAtWallMs: 0,
      },
      uiSettings: DEFAULT_UI_SETTINGS,
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.errors[0]).toContain('disk full');
    }
  });
});
