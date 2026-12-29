import { afterEach, describe, expect, it, vi } from 'vitest';

import { FakeClock } from '../../core/timer/clock/FakeClock';
import {
  FakeAudioContextController,
  FakeAudioRenderer,
  FakeSpeechSynthesisAdapter,
} from '../../tests/fakeAudioDependencies';
import { AudioEngine } from '../audio/AudioEngine';
import { DEFAULT_AUDIO_SETTINGS } from '../audio/AudioSettings';
import { TaktDatabase } from '../storage/TaktDatabase';
import { TaktStorage } from '../storage/TaktStorage';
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

async function setup() {
  counter += 1;
  const db = new TaktDatabase(`settings-test-${counter}`);
  opened.push(db);
  const storage = new TaktStorage(db);
  await storage.initialize(1_000);
  const clock = new FakeClock({ monotonicMs: 0, wallMs: 5_000 });
  const renderer = new FakeAudioRenderer();
  const speech = new FakeSpeechSynthesisAdapter();
  const context = new FakeAudioContextController();
  context.setState('running');
  const audioEngine = new AudioEngine({
    renderer,
    speechAdapter: speech,
    audioContext: context,
    clock,
    settings: DEFAULT_AUDIO_SETTINGS,
  });
  const keyValue = new MemoryKeyValueStorage();
  const settings = new SettingsService({ storage, audioEngine, keyValue, clock });
  await settings.initialize();
  return { storage, clock, renderer, speech, context, audioEngine, keyValue, settings };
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

describe('SettingsService', () => {
  it('初始化加载默认音频与显示设置', async () => {
    const { settings } = await setup();
    expect(settings.getAudioSettings()).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(settings.getUiSettings()).toEqual(DEFAULT_UI_SETTINGS);
    expect(settings.getSnapshot().lastError).toBeNull();
  });

  it('更新音频设置立即生效并持久化到 IndexedDB，重新初始化可恢复', async () => {
    const first = await setup();
    await first.settings.updateAudioSettings({
      soundTheme: 'classic',
      voiceEnabled: true,
      voiceLanguage: 'en-US',
      voiceRate: 1.25,
    });
    expect(first.audioEngine.getSettings()).toMatchObject({
      soundTheme: 'classic',
      voiceEnabled: true,
      voiceLanguage: 'en-US',
      voiceRate: 1.25,
    });
    const stored = await first.storage.getUserSettings();
    expect(stored).toMatchObject({
      id: 'default',
      soundTheme: 'classic',
      voiceEnabled: true,
      voiceLanguage: 'en-US',
      voiceRate: 1.25,
      updatedAtWallMs: 5_000,
    });

    const reloaded = new SettingsService({
      storage: first.storage,
      audioEngine: first.audioEngine,
      keyValue: first.keyValue,
      clock: first.clock,
    });
    await reloaded.initialize();
    expect({
      id: 'default',
      ...reloaded.getAudioSettings(),
      updatedAtWallMs: stored.updatedAtWallMs,
    }).toEqual(stored);
  });

  it('显示/默认训练偏好写入本地键值存储并立即更新快照', async () => {
    const first = await setup();
    first.settings.updateUiSettings({
      motion: 'reduced',
      showTenths: false,
      largeCountdown: true,
      defaultPrepareMs: 20_000,
      defaultRounds: 8,
    });
    expect(first.settings.getUiSettings()).toEqual({
      ...DEFAULT_UI_SETTINGS,
      motion: 'reduced',
      showTenths: false,
      largeCountdown: true,
      defaultPrepareMs: 20_000,
      defaultRounds: 8,
    });

    const reloaded = new SettingsService({
      storage: first.storage,
      audioEngine: first.audioEngine,
      keyValue: first.keyValue,
      clock: first.clock,
    });
    await reloaded.initialize();
    expect(reloaded.getUiSettings()).toMatchObject({
      motion: 'reduced',
      showTenths: false,
      largeCountdown: true,
      defaultPrepareMs: 20_000,
      defaultRounds: 8,
    });
  });

  it('保存失败暴露 lastError 但不阻止内存设置与音频引擎更新', async () => {
    const { settings, storage, audioEngine } = await setup();
    vi.spyOn(storage, 'saveUserSettings').mockRejectedValue(new Error('db write failed'));
    await settings.updateAudioSettings({ soundEnabled: false });
    expect(settings.getAudioSettings().soundEnabled).toBe(false);
    expect(audioEngine.getSettings().soundEnabled).toBe(false);
    expect(settings.getSnapshot().lastError).toContain('db write failed');
  });

  it('试听调用 AudioEngine 的提示音与语音能力', async () => {
    const { settings, renderer, speech } = await setup();
    settings.previewSound('work-start');
    expect(renderer.plays).toHaveLength(1);
    settings.previewVoice();
    expect(speech.spoken).toHaveLength(1);
  });
});
