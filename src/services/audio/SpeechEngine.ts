import type { Clock } from '../../core/timer/clock/Clock';
import { AudioError } from './AudioError';
import type { VoiceLanguage } from './AudioSettings';
import type { AudioPriority } from './AudioEventMapper';
import { DEFAULT_MAX_SPEECH_QUEUE_SIZE, SpeechQueue, type SpeechQueueItem } from './SpeechQueue';

export interface SpeechUtteranceRequest {
  readonly text: string;
  readonly language: VoiceLanguage;
  readonly volume: number;
  readonly rate: number;
}

export interface SpeechPlayback {
  readonly finished: Promise<void>;
  cancel(): void;
}

export interface SpeechSynthesisAdapter {
  isSupported(): boolean;
  speak(request: SpeechUtteranceRequest): SpeechPlayback;
  cancel(): void;
  /** 可选：在用户手势中预热语音引擎（例如移动端需在 gesture 内触发 speak）。 */
  prime?(): void;
}

export interface SpeechRequest extends SpeechUtteranceRequest {
  readonly id: string;
  readonly priority: AudioPriority;
  readonly ttlMs?: number;
}

export interface SpeechEngineOptions {
  readonly adapter: SpeechSynthesisAdapter;
  readonly clock: Clock;
  readonly maxQueueSize?: number;
  readonly onError?: (error: AudioError) => void;
}

interface ActiveSpeech {
  readonly token: object;
  readonly item: SpeechQueueItem;
  readonly playback: SpeechPlayback;
}

/**
 * 独立语音引擎：与提示音完全解耦，队列/异常不会阻塞音频提示或 Runtime。
 * SpeechSynthesis 的可用性与实际音色受浏览器和操作系统影响，失败时安全降级。
 */
export class SpeechEngine {
  private readonly adapter: SpeechSynthesisAdapter;
  private readonly clock: Clock;
  private readonly queue: SpeechQueue;
  private readonly onError: ((error: AudioError) => void) | undefined;
  private active: ActiveSpeech | null = null;

  constructor(options: SpeechEngineOptions) {
    this.adapter = options.adapter;
    this.clock = options.clock;
    this.queue = new SpeechQueue(options.maxQueueSize ?? DEFAULT_MAX_SPEECH_QUEUE_SIZE);
    this.onError = options.onError;
  }

  isAvailable(): boolean {
    return this.adapter.isSupported();
  }

  isSpeaking(): boolean {
    return this.active !== null;
  }

  getQueueSize(): number {
    return this.queue.size;
  }

  getPendingIds(): readonly string[] {
    return this.queue.items().map((item) => item.id);
  }

  enqueue(request: SpeechRequest): void {
    try {
      if (!this.adapter.isSupported()) {
        this.report(new AudioError('SPEECH_UNAVAILABLE', '当前设备不支持 SpeechSynthesis'));
        return;
      }
      const now = this.currentMonotonicMs();
      const expiresAtMonotonicMs =
        request.ttlMs !== undefined ? now + Math.max(0, request.ttlMs) : null;
      if (expiresAtMonotonicMs !== null && expiresAtMonotonicMs <= now) {
        return;
      }
      const item: SpeechQueueItem = {
        id: request.id,
        priority: request.priority,
        text: request.text,
        language: request.language,
        volume: request.volume,
        rate: request.rate,
        expiresAtMonotonicMs,
      };

      if (this.active && item.priority < this.active.item.priority) {
        this.stopActive();
      }
      this.queue.enqueue(item, now);
      this.processQueue();
    } catch (error) {
      this.report(
        new AudioError(
          'SPEECH_PLAYBACK_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
    }
  }

  prime(): void {
    try {
      this.adapter.prime?.();
    } catch {
      // 预热失败不影响后续语音与提示音
    }
  }

  cancelAll(): void {
    this.stopActive();
    this.queue.clear();
  }

  clearQueue(): void {
    this.queue.clear();
  }

  dispose(): void {
    this.cancelAll();
  }

  private stopActive(): void {
    const active = this.active;
    if (!active) {
      return;
    }
    this.active = null;
    try {
      active.playback.cancel();
    } catch (error) {
      this.report(
        new AudioError(
          'SPEECH_CANCEL_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
    }
  }

  private processQueue(): void {
    if (this.active) {
      return;
    }
    for (;;) {
      const item = this.queue.dequeue(this.currentMonotonicMs());
      if (!item) {
        return;
      }
      if (!this.adapter.isSupported()) {
        this.report(new AudioError('SPEECH_UNAVAILABLE', '当前设备不支持 SpeechSynthesis'));
        return;
      }
      let playback: SpeechPlayback;
      try {
        playback = this.adapter.speak({
          text: item.text,
          language: item.language,
          volume: item.volume,
          rate: item.rate,
        });
      } catch (error) {
        this.report(
          new AudioError(
            'SPEECH_PLAYBACK_FAILED',
            error instanceof Error ? error.message : String(error),
            error,
          ),
        );
        continue;
      }

      const active: ActiveSpeech = { token: {}, item, playback };
      this.active = active;
      playback.finished.then(
        () => {
          if (this.active === active) {
            this.active = null;
            this.processQueue();
          }
        },
        (error: unknown) => {
          if (this.active === active) {
            this.active = null;
            this.report(
              new AudioError(
                'SPEECH_PLAYBACK_FAILED',
                error instanceof Error ? error.message : String(error),
                error,
              ),
            );
            this.processQueue();
          }
        },
      );
      return;
    }
  }

  private currentMonotonicMs(): number {
    const value = this.clock.monotonicNow();
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }

  private report(error: AudioError): void {
    try {
      this.onError?.(error);
    } catch {
      // 上层错误回调失败不得影响语音引擎
    }
  }
}
