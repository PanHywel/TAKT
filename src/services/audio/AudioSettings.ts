export type SoundTheme = 'tactical' | 'classic' | 'subtle';
export type VoiceLanguage = 'zh-CN' | 'en-US';

export interface AudioSettings {
  readonly soundEnabled: boolean;
  readonly soundTheme: SoundTheme;
  readonly soundVolume: number;
  readonly voiceEnabled: boolean;
  readonly voiceLanguage: VoiceLanguage;
  readonly voiceVolume: number;
  readonly voiceRate: number;
  readonly announceExerciseNames: boolean;
  readonly announceCountdown: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  soundEnabled: true,
  soundTheme: 'tactical',
  soundVolume: 0.8,
  voiceEnabled: false,
  voiceLanguage: 'zh-CN',
  voiceVolume: 0.8,
  voiceRate: 1,
  announceExerciseNames: true,
  announceCountdown: true,
};

const SOUND_THEMES: readonly SoundTheme[] = ['tactical', 'classic', 'subtle'];
const VOICE_LANGUAGES: readonly VoiceLanguage[] = ['zh-CN', 'en-US'];

export function isSoundTheme(value: unknown): value is SoundTheme {
  return typeof value === 'string' && (SOUND_THEMES as readonly string[]).includes(value);
}

export function isVoiceLanguage(value: unknown): value is VoiceLanguage {
  return typeof value === 'string' && (VOICE_LANGUAGES as readonly string[]).includes(value);
}

export function isValidVolume(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function isValidVoiceRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0.5 && value <= 2;
}

export function validateAudioSettings(settings: AudioSettings): readonly string[] {
  const errors: string[] = [];
  if (typeof settings.soundEnabled !== 'boolean') {
    errors.push('soundEnabled 必须是布尔值');
  }
  if (!isSoundTheme(settings.soundTheme)) {
    errors.push('soundTheme 非法');
  }
  if (!isValidVolume(settings.soundVolume)) {
    errors.push('soundVolume 必须在 0 到 1 之间');
  }
  if (typeof settings.voiceEnabled !== 'boolean') {
    errors.push('voiceEnabled 必须是布尔值');
  }
  if (!isVoiceLanguage(settings.voiceLanguage)) {
    errors.push('voiceLanguage 非法');
  }
  if (!isValidVolume(settings.voiceVolume)) {
    errors.push('voiceVolume 必须在 0 到 1 之间');
  }
  if (!isValidVoiceRate(settings.voiceRate)) {
    errors.push('voiceRate 必须在 0.5 到 2 之间');
  }
  if (typeof settings.announceExerciseNames !== 'boolean') {
    errors.push('announceExerciseNames 必须是布尔值');
  }
  if (typeof settings.announceCountdown !== 'boolean') {
    errors.push('announceCountdown 必须是布尔值');
  }
  return errors;
}

/**
 * 将任意（包括旧版本缺失字段的）设置对象规范化为完整 AudioSettings。
 * 缺失或非法字段回退默认值，绝不抛出异常。
 */
export function normalizeAudioSettings(input: unknown): AudioSettings {
  const raw =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  return {
    soundEnabled:
      typeof raw.soundEnabled === 'boolean'
        ? raw.soundEnabled
        : DEFAULT_AUDIO_SETTINGS.soundEnabled,
    soundTheme: isSoundTheme(raw.soundTheme) ? raw.soundTheme : DEFAULT_AUDIO_SETTINGS.soundTheme,
    soundVolume: isValidVolume(raw.soundVolume)
      ? raw.soundVolume
      : DEFAULT_AUDIO_SETTINGS.soundVolume,
    voiceEnabled:
      typeof raw.voiceEnabled === 'boolean'
        ? raw.voiceEnabled
        : DEFAULT_AUDIO_SETTINGS.voiceEnabled,
    voiceLanguage: isVoiceLanguage(raw.voiceLanguage)
      ? raw.voiceLanguage
      : DEFAULT_AUDIO_SETTINGS.voiceLanguage,
    voiceVolume: isValidVolume(raw.voiceVolume)
      ? raw.voiceVolume
      : DEFAULT_AUDIO_SETTINGS.voiceVolume,
    voiceRate: isValidVoiceRate(raw.voiceRate) ? raw.voiceRate : DEFAULT_AUDIO_SETTINGS.voiceRate,
    announceExerciseNames:
      typeof raw.announceExerciseNames === 'boolean'
        ? raw.announceExerciseNames
        : DEFAULT_AUDIO_SETTINGS.announceExerciseNames,
    announceCountdown:
      typeof raw.announceCountdown === 'boolean'
        ? raw.announceCountdown
        : DEFAULT_AUDIO_SETTINGS.announceCountdown,
  };
}

export function mergeAudioSettings(
  current: AudioSettings,
  patch: Partial<AudioSettings> | Record<string, unknown>,
): AudioSettings {
  return normalizeAudioSettings({ ...current, ...patch });
}
