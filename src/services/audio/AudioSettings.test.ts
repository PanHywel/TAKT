import { describe, expect, it } from 'vitest';

import {
  DEFAULT_AUDIO_SETTINGS,
  mergeAudioSettings,
  normalizeAudioSettings,
  validateAudioSettings,
  type AudioSettings,
} from './AudioSettings';

describe('AudioSettings', () => {
  it('提供完整且合理的默认值', () => {
    expect(DEFAULT_AUDIO_SETTINGS).toEqual({
      soundEnabled: true,
      soundTheme: 'tactical',
      soundVolume: 0.8,
      voiceEnabled: false,
      voiceLanguage: 'zh-CN',
      voiceVolume: 0.8,
      voiceRate: 1,
      announceExerciseNames: true,
      announceCountdown: true,
    });
    expect(validateAudioSettings(DEFAULT_AUDIO_SETTINGS)).toEqual([]);
  });

  it('为旧版本缺失字段补齐默认值，同时保留已有合法字段', () => {
    const legacy = {
      soundEnabled: false,
      soundTheme: 'classic',
      soundVolume: 0.5,
      voiceEnabled: true,
      voiceVolume: 0.6,
    };
    expect(normalizeAudioSettings(legacy)).toEqual({
      ...DEFAULT_AUDIO_SETTINGS,
      soundEnabled: false,
      soundTheme: 'classic',
      soundVolume: 0.5,
      voiceEnabled: true,
      voiceVolume: 0.6,
    });
  });

  it('非法字段回退默认值，不抛出异常', () => {
    const normalized = normalizeAudioSettings({
      soundEnabled: 'yes',
      soundTheme: 'unknown',
      soundVolume: 2,
      voiceEnabled: null,
      voiceLanguage: 'fr-FR',
      voiceVolume: -1,
      voiceRate: 99,
      announceExerciseNames: 1,
      announceCountdown: 0,
    });
    expect(normalized).toEqual(DEFAULT_AUDIO_SETTINGS);
  });

  it('validateAudioSettings 报告所有非法字段', () => {
    const invalid: AudioSettings = {
      soundEnabled: true,
      soundTheme: 'tactical',
      soundVolume: 1.5,
      voiceEnabled: true,
      voiceLanguage: 'zh-CN',
      voiceVolume: -0.1,
      voiceRate: 0.1,
      announceExerciseNames: true,
      announceCountdown: false,
    };
    const errors = validateAudioSettings(invalid);
    expect(errors.some((error) => error.includes('soundVolume'))).toBe(true);
    expect(errors.some((error) => error.includes('voiceVolume'))).toBe(true);
    expect(errors.some((error) => error.includes('voiceRate'))).toBe(true);
  });

  it('mergeAudioSettings 支持局部更新并立即得到规范化结果', () => {
    const updated = mergeAudioSettings(DEFAULT_AUDIO_SETTINGS, {
      soundEnabled: false,
      voiceLanguage: 'en-US',
      voiceRate: 1.25,
    });
    expect(updated).toEqual({
      ...DEFAULT_AUDIO_SETTINGS,
      soundEnabled: false,
      voiceLanguage: 'en-US',
      voiceRate: 1.25,
    });
    expect(mergeAudioSettings(updated, { soundVolume: 9 }).soundVolume).toBe(0.8);
  });
});
