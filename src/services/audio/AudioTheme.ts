import type { AudioCueKind } from './AudioEventMapper';
import type { TonePattern } from './AudioRenderer';
import type { SoundTheme } from './AudioSettings';

export interface AudioThemeDefinition {
  readonly id: SoundTheme;
  readonly displayName: string;
  readonly description: string;
  readonly patterns: Readonly<Record<AudioCueKind, TonePattern>>;
}

/**
 * 三套主题仅定义音色/节奏/频率/音量配置，最终商业级素材可在后续阶段替换。
 */
export const AUDIO_THEMES: Readonly<Record<SoundTheme, AudioThemeDefinition>> = {
  tactical: {
    id: 'tactical',
    displayName: 'TACTICAL',
    description: '专业电子设备风格，清晰、低延迟',
    patterns: {
      'ready-ending': [
        { offsetMs: 0, waveform: 'square', frequencyHz: 660, durationMs: 80, gain: 0.5 },
        { offsetMs: 100, waveform: 'square', frequencyHz: 880, durationMs: 80, gain: 0.55 },
      ],
      'work-start': [
        { offsetMs: 0, waveform: 'square', frequencyHz: 1_040, durationMs: 110, gain: 0.6 },
      ],
      'rest-start': [
        { offsetMs: 0, waveform: 'triangle', frequencyHz: 440, durationMs: 120, gain: 0.5 },
        { offsetMs: 140, waveform: 'triangle', frequencyHz: 330, durationMs: 100, gain: 0.45 },
      ],
      countdown: [{ offsetMs: 0, waveform: 'square', frequencyHz: 920, durationMs: 60, gain: 0.5 }],
      'segment-completed': [
        { offsetMs: 0, waveform: 'sine', frequencyHz: 760, durationMs: 90, gain: 0.45 },
      ],
      'workout-completed': [
        { offsetMs: 0, waveform: 'triangle', frequencyHz: 660, durationMs: 150, gain: 0.55 },
        { offsetMs: 170, waveform: 'triangle', frequencyHz: 880, durationMs: 150, gain: 0.6 },
        { offsetMs: 340, waveform: 'triangle', frequencyHz: 1_100, durationMs: 220, gain: 0.65 },
      ],
    },
  },
  classic: {
    id: 'classic',
    displayName: 'CLASSIC',
    description: '传统电子计时器风格',
    patterns: {
      'ready-ending': [
        { offsetMs: 0, waveform: 'square', frequencyHz: 1_000, durationMs: 120, gain: 0.55 },
        { offsetMs: 150, waveform: 'square', frequencyHz: 1_000, durationMs: 120, gain: 0.55 },
      ],
      'work-start': [
        { offsetMs: 0, waveform: 'square', frequencyHz: 1_200, durationMs: 160, gain: 0.65 },
      ],
      'rest-start': [
        { offsetMs: 0, waveform: 'square', frequencyHz: 600, durationMs: 150, gain: 0.5 },
      ],
      countdown: [
        { offsetMs: 0, waveform: 'square', frequencyHz: 800, durationMs: 100, gain: 0.55 },
      ],
      'segment-completed': [
        { offsetMs: 0, waveform: 'square', frequencyHz: 500, durationMs: 120, gain: 0.45 },
      ],
      'workout-completed': [
        { offsetMs: 0, waveform: 'square', frequencyHz: 600, durationMs: 150, gain: 0.55 },
        { offsetMs: 170, waveform: 'square', frequencyHz: 800, durationMs: 150, gain: 0.6 },
        { offsetMs: 340, waveform: 'square', frequencyHz: 1_000, durationMs: 220, gain: 0.65 },
      ],
    },
  },
  subtle: {
    id: 'subtle',
    displayName: 'SUBTLE',
    description: '轻柔、低刺激风格',
    patterns: {
      'ready-ending': [
        { offsetMs: 0, waveform: 'sine', frequencyHz: 520, durationMs: 100, gain: 0.25 },
      ],
      'work-start': [
        { offsetMs: 0, waveform: 'sine', frequencyHz: 700, durationMs: 130, gain: 0.3 },
      ],
      'rest-start': [
        { offsetMs: 0, waveform: 'sine', frequencyHz: 420, durationMs: 140, gain: 0.25 },
      ],
      countdown: [{ offsetMs: 0, waveform: 'sine', frequencyHz: 660, durationMs: 70, gain: 0.22 }],
      'segment-completed': [
        { offsetMs: 0, waveform: 'sine', frequencyHz: 560, durationMs: 100, gain: 0.2 },
      ],
      'workout-completed': [
        { offsetMs: 0, waveform: 'sine', frequencyHz: 480, durationMs: 180, gain: 0.25 },
        { offsetMs: 200, waveform: 'sine', frequencyHz: 640, durationMs: 240, gain: 0.28 },
      ],
    },
  },
};

export function getAudioTheme(theme: SoundTheme): AudioThemeDefinition {
  return AUDIO_THEMES[theme];
}
