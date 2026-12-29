import type { Clock } from '../../core/timer/clock/Clock';
import type { KeyValueStorage } from '../../platform/storage/BrowserKeyValueStorage';
import {
  mergeAudioSettings,
  normalizeAudioSettings,
  type AudioSettings,
} from '../audio/AudioSettings';
import type { AudioEngine } from '../audio/AudioEngine';
import type { AudioCueKind } from '../audio/AudioEventMapper';
import { StorageError } from '../storage/StorageError';
import type { StoredUserSettings } from '../storage/TaktDatabase';
import type { TaktStorage } from '../storage/TaktStorage';
import { ObservableStore } from '../../shared/observableStore';

export type MotionPreference = 'system' | 'reduced';

export interface UiSettings {
  readonly motion: MotionPreference;
  readonly showTenths: boolean;
  readonly largeCountdown: boolean;
  readonly defaultPrepareMs: number;
  readonly defaultWorkMs: number;
  readonly defaultRestMs: number;
  readonly defaultRounds: number;
}

export const DEFAULT_UI_SETTINGS: UiSettings = {
  motion: 'system',
  showTenths: true,
  largeCountdown: false,
  defaultPrepareMs: 10_000,
  defaultWorkMs: 30_000,
  defaultRestMs: 15_000,
  defaultRounds: 5,
};

export function normalizeUiSettings(input: unknown): UiSettings {
  const raw =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const positiveInt = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback;
  const nonNegativeInt = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
  return {
    motion: raw.motion === 'reduced' || raw.motion === 'system' ? raw.motion : 'system',
    showTenths:
      typeof raw.showTenths === 'boolean' ? raw.showTenths : DEFAULT_UI_SETTINGS.showTenths,
    largeCountdown:
      typeof raw.largeCountdown === 'boolean'
        ? raw.largeCountdown
        : DEFAULT_UI_SETTINGS.largeCountdown,
    defaultPrepareMs: nonNegativeInt(raw.defaultPrepareMs, DEFAULT_UI_SETTINGS.defaultPrepareMs),
    defaultWorkMs: positiveInt(raw.defaultWorkMs, DEFAULT_UI_SETTINGS.defaultWorkMs),
    defaultRestMs: positiveInt(raw.defaultRestMs, DEFAULT_UI_SETTINGS.defaultRestMs),
    defaultRounds: positiveInt(raw.defaultRounds, DEFAULT_UI_SETTINGS.defaultRounds),
  };
}

export interface SettingsSnapshot {
  readonly audio: AudioSettings;
  readonly ui: UiSettings;
  readonly lastError: string | null;
}

export interface SettingsServiceOptions {
  readonly storage: TaktStorage;
  readonly audioEngine: AudioEngine;
  readonly keyValue: KeyValueStorage;
  readonly clock: Clock;
}

const UI_SETTINGS_KEY = 'takt:ui-settings-v1';

export class SettingsService {
  private readonly storage: TaktStorage;
  private readonly audioEngine: AudioEngine;
  private readonly keyValue: KeyValueStorage;
  private readonly clock: Clock;
  private readonly store = new ObservableStore<SettingsSnapshot>({
    audio: normalizeAudioSettings(undefined),
    ui: DEFAULT_UI_SETTINGS,
    lastError: null,
  });

  constructor(options: SettingsServiceOptions) {
    this.storage = options.storage;
    this.audioEngine = options.audioEngine;
    this.keyValue = options.keyValue;
    this.clock = options.clock;
  }

  getSnapshot(): SettingsSnapshot {
    return this.store.getSnapshot();
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  getAudioSettings(): AudioSettings {
    return this.store.getSnapshot().audio;
  }

  getUiSettings(): UiSettings {
    return this.store.getSnapshot().ui;
  }

  async initialize(): Promise<void> {
    let audio: AudioSettings;
    try {
      audio = normalizeAudioSettings(await this.storage.getUserSettings());
    } catch (error) {
      audio = normalizeAudioSettings(undefined);
      this.setError(error);
    }
    const ui = this.loadUiSettings();
    this.store.setState({ audio, ui, lastError: this.store.getSnapshot().lastError });
    this.audioEngine.updateSettings(audio);
  }

  async updateAudioSettings(
    patch: Partial<AudioSettings> | Record<string, unknown>,
  ): Promise<void> {
    const next = mergeAudioSettings(this.store.getSnapshot().audio, patch);
    this.store.setState((previous) => ({ ...previous, audio: next, lastError: null }));
    this.audioEngine.updateSettings(next);
    const record: StoredUserSettings = {
      id: 'default',
      ...next,
      updatedAtWallMs: Math.floor(Math.max(0, this.clock.wallNow())),
    };
    try {
      await this.storage.saveUserSettings(record);
    } catch (error) {
      this.setError(error);
    }
  }

  updateUiSettings(patch: Partial<UiSettings> | Record<string, unknown>): void {
    const next = normalizeUiSettings({ ...this.store.getSnapshot().ui, ...patch });
    this.store.setState((previous) => ({ ...previous, ui: next, lastError: null }));
    try {
      this.keyValue.setItem(UI_SETTINGS_KEY, JSON.stringify(next));
    } catch (error) {
      this.setError(error);
    }
  }

  applyImportedSettings(audio: AudioSettings, ui: UiSettings): void {
    const normalizedAudio = normalizeAudioSettings(audio);
    const normalizedUi = normalizeUiSettings(ui);
    this.store.setState({
      audio: normalizedAudio,
      ui: normalizedUi,
      lastError: null,
    });
    this.audioEngine.updateSettings(normalizedAudio);
    try {
      this.keyValue.setItem(UI_SETTINGS_KEY, JSON.stringify(normalizedUi));
    } catch (error) {
      this.setError(error);
    }
  }

  previewSound(cueKind: AudioCueKind = 'work-start'): void {
    this.audioEngine.previewSound(cueKind);
  }

  previewVoice(): void {
    this.audioEngine.previewVoice();
  }

  private loadUiSettings(): UiSettings {
    try {
      const raw = this.keyValue.getItem(UI_SETTINGS_KEY);
      if (!raw) {
        return DEFAULT_UI_SETTINGS;
      }
      return normalizeUiSettings(JSON.parse(raw) as unknown);
    } catch {
      return DEFAULT_UI_SETTINGS;
    }
  }

  private setError(error: unknown): void {
    const message =
      error instanceof StorageError || error instanceof Error ? error.message : String(error);
    this.store.setState((previous) => ({ ...previous, lastError: message }));
  }
}
