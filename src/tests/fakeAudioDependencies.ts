import type {
  AudioContextController,
  AudioContextState,
} from '../services/audio/AudioContextController';
import type {
  AudioRenderer,
  PlayToneOptions,
  TonePattern,
  TonePlayback,
} from '../services/audio/AudioRenderer';
import type {
  SpeechPlayback,
  SpeechSynthesisAdapter,
  SpeechUtteranceRequest,
} from '../services/audio/SpeechEngine';

export class FakeTonePlayback implements TonePlayback {
  private resolveFn: (() => void) | null = null;
  private rejectFn: ((error: Error) => void) | null = null;
  readonly finished: Promise<void>;
  settled = false;
  stopCount = 0;

  constructor() {
    this.finished = new Promise<void>((resolve, reject) => {
      this.resolveFn = resolve;
      this.rejectFn = reject;
    });
  }

  complete(): void {
    if (this.settled) {
      return;
    }
    this.settled = true;
    this.resolveFn?.();
  }

  fail(error: Error): void {
    if (this.settled) {
      return;
    }
    this.settled = true;
    this.rejectFn?.(error);
  }

  stop(): void {
    this.stopCount += 1;
    if (this.settled) {
      return;
    }
    this.settled = true;
    this.resolveFn?.();
  }
}

export interface RecordedTonePlay {
  readonly id: string;
  readonly pattern: TonePattern;
  readonly volume: number;
}

export class FakeAudioRenderer implements AudioRenderer {
  available = true;
  readonly plays: RecordedTonePlay[] = [];
  readonly playbacks: FakeTonePlayback[] = [];
  stopAllCount = 0;
  throwOnPlay: Error | null = null;

  isAvailable(): boolean {
    return this.available;
  }

  playTone(pattern: TonePattern, options: PlayToneOptions): TonePlayback {
    if (this.throwOnPlay) {
      throw this.throwOnPlay;
    }
    const playback = new FakeTonePlayback();
    this.plays.push({ id: options.id, pattern, volume: options.volume });
    this.playbacks.push(playback);
    return playback;
  }

  stopAll(): void {
    this.stopAllCount += 1;
    for (const playback of this.playbacks) {
      if (!playback.settled) {
        playback.stop();
      }
    }
  }
}

export class FakeAudioContextController implements AudioContextController {
  supported = true;
  private state: AudioContextState = 'uninitialized';
  private readonly listeners = new Set<(state: AudioContextState) => void>();
  unlockCalls = 0;
  resumeCalls = 0;
  suspendCalls = 0;
  unlockError: Error | null = null;
  resumeError: Error | null = null;

  getState(): AudioContextState {
    return this.state;
  }

  isSupported(): boolean {
    return this.supported;
  }

  subscribe(listener: (state: AudioContextState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setState(state: AudioContextState): void {
    this.state = state;
    for (const listener of [...this.listeners]) {
      listener(state);
    }
  }

  async unlock(): Promise<void> {
    this.unlockCalls += 1;
    if (this.unlockError) {
      throw this.unlockError;
    }
    if (!this.supported) {
      this.setState('unavailable');
      throw new Error('AudioContext unsupported');
    }
    this.setState('running');
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.resumeError) {
      throw this.resumeError;
    }
    if (!this.supported) {
      this.setState('unavailable');
      throw new Error('AudioContext unsupported');
    }
    this.setState('running');
  }

  async suspend(): Promise<void> {
    this.suspendCalls += 1;
    this.setState('suspended');
  }
}

export class FakeSpeechPlayback implements SpeechPlayback {
  private resolveFn: (() => void) | null = null;
  private rejectFn: ((error: Error) => void) | null = null;
  readonly finished: Promise<void>;
  settled = false;
  cancelled = false;

  constructor() {
    this.finished = new Promise<void>((resolve, reject) => {
      this.resolveFn = resolve;
      this.rejectFn = reject;
    });
  }

  complete(): void {
    if (this.settled) {
      return;
    }
    this.settled = true;
    this.resolveFn?.();
  }

  fail(error: Error): void {
    if (this.settled) {
      return;
    }
    this.settled = true;
    this.rejectFn?.(error);
  }

  cancel(): void {
    this.cancelled = true;
    if (this.settled) {
      return;
    }
    this.settled = true;
    this.resolveFn?.();
  }
}

export class FakeSpeechSynthesisAdapter implements SpeechSynthesisAdapter {
  supported = true;
  readonly spoken: SpeechUtteranceRequest[] = [];
  readonly playbacks: FakeSpeechPlayback[] = [];
  cancelCount = 0;
  primeCount = 0;
  throwOnSpeak: Error | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  speak(request: SpeechUtteranceRequest): SpeechPlayback {
    if (this.throwOnSpeak) {
      throw this.throwOnSpeak;
    }
    const playback = new FakeSpeechPlayback();
    this.spoken.push(request);
    this.playbacks.push(playback);
    return playback;
  }

  cancel(): void {
    this.cancelCount += 1;
  }

  prime(): void {
    this.primeCount += 1;
  }
}

export async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
