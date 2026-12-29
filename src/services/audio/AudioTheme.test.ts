import { describe, expect, it } from 'vitest';

import { getAudioTheme } from './AudioTheme';

const THEMES = ['tactical', 'classic', 'subtle'] as const;
const CUES = [
  'ready-ending',
  'work-start',
  'rest-start',
  'countdown',
  'segment-completed',
  'workout-completed',
] as const;

describe('AudioTheme', () => {
  it('提供 TACTICAL / CLASSIC / SUBTLE 三套完整主题', () => {
    for (const id of THEMES) {
      const theme = getAudioTheme(id);
      expect(theme.id).toBe(id);
      expect(theme.displayName.length).toBeGreaterThan(0);
      for (const cue of CUES) {
        const pattern = theme.patterns[cue];
        expect(pattern.length).toBeGreaterThan(0);
        for (const step of pattern) {
          expect(step.durationMs).toBeGreaterThan(0);
          expect(step.durationMs).toBeLessThanOrEqual(1_000);
          expect(step.frequencyHz).toBeGreaterThan(0);
          expect(step.gain).toBeGreaterThan(0);
          expect(step.gain).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('三套主题使用不同声音配置', () => {
    const tactical = getAudioTheme('tactical').patterns;
    const classic = getAudioTheme('classic').patterns;
    const subtle = getAudioTheme('subtle').patterns;
    expect(tactical['work-start']).not.toEqual(classic['work-start']);
    expect(tactical['work-start']).not.toEqual(subtle['work-start']);
    expect(classic['workout-completed']).not.toEqual(subtle['workout-completed']);
  });

  it('提示音保持短促，避免长时间占用通道', () => {
    for (const id of THEMES) {
      const patterns = getAudioTheme(id).patterns;
      for (const cue of CUES) {
        const last = patterns[cue].at(-1);
        expect(last).toBeDefined();
        if (last) {
          expect(last.offsetMs + last.durationMs).toBeLessThanOrEqual(1_200);
        }
      }
    }
  });
});
