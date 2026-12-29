export type AudioWaveform = 'sine' | 'square' | 'triangle' | 'sawtooth';

export interface ToneStep {
  readonly offsetMs: number;
  readonly waveform: AudioWaveform;
  readonly frequencyHz: number;
  readonly durationMs: number;
  readonly gain: number;
}

export type TonePattern = readonly ToneStep[];

export interface TonePlayback {
  readonly finished: Promise<void>;
  stop(): void;
}

export interface PlayToneOptions {
  /** 继续使用 Runtime 提供的稳定事件 ID。 */
  readonly id: string;
  readonly volume: number;
}

export interface AudioRenderer {
  isAvailable(): boolean;
  playTone(pattern: TonePattern, options: PlayToneOptions): TonePlayback;
  stopAll(): void;
}
