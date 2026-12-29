import type { Clock } from '../../core/timer/clock/Clock';
import { AudioEngine, type AudioEngineOptions } from '../../services/audio/AudioEngine';
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from '../../services/audio/AudioSettings';
import { BrowserAudioContext } from './BrowserAudioContext';
import { BrowserAudioRenderer } from './BrowserAudioRenderer';
import { BrowserSpeechSynthesis } from './BrowserSpeechSynthesis';

export type BrowserAudioEngineOptions = Omit<
  AudioEngineOptions,
  'renderer' | 'speechAdapter' | 'audioContext'
> & {
  readonly settings?: AudioSettings | Partial<AudioSettings> | unknown;
  readonly clock: Clock;
};

/** 浏览器音频栈组合入口：共享一个 BrowserAudioContext，避免重复创建 AudioContext。 */
export function createBrowserAudioEngine(options: BrowserAudioEngineOptions): AudioEngine {
  const audioContext = new BrowserAudioContext();
  const renderer = new BrowserAudioRenderer(audioContext);
  const speechAdapter = new BrowserSpeechSynthesis();
  return new AudioEngine({
    ...options,
    renderer,
    speechAdapter,
    audioContext,
    settings: options.settings ?? DEFAULT_AUDIO_SETTINGS,
  });
}
