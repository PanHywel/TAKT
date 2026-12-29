import type { VoiceLanguage } from './AudioSettings';

export type VoicePhraseKey =
  | 'ready'
  | 'work'
  | 'rest'
  | 'countdown-3'
  | 'countdown-2'
  | 'countdown-1'
  | 'last-round'
  | 'workout-complete';

const PHRASES: Readonly<Record<VoiceLanguage, Readonly<Record<VoicePhraseKey, string>>>> = {
  'zh-CN': {
    ready: '准备开始',
    work: '运动',
    rest: '休息',
    'countdown-3': '三',
    'countdown-2': '二',
    'countdown-1': '一',
    'last-round': '最后一轮',
    'workout-complete': '训练完成',
  },
  'en-US': {
    ready: 'Get ready',
    work: 'Work',
    rest: 'Rest',
    'countdown-3': 'Three',
    'countdown-2': 'Two',
    'countdown-1': 'One',
    'last-round': 'Last round',
    'workout-complete': 'Workout complete',
  },
};

export function resolveVoicePhrase(key: VoicePhraseKey, language: VoiceLanguage): string {
  return PHRASES[language][key];
}
