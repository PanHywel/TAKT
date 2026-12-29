import type { VoiceLanguage } from './AudioSettings';
import type { AudioPriority } from './AudioEventMapper';

export interface SpeechQueueItem {
  readonly id: string;
  readonly priority: AudioPriority;
  readonly text: string;
  readonly language: VoiceLanguage;
  readonly volume: number;
  readonly rate: number;
  readonly expiresAtMonotonicMs: number | null;
}

interface SpeechQueueEntry {
  readonly item: SpeechQueueItem;
  readonly sequence: number;
}

export const DEFAULT_MAX_SPEECH_QUEUE_SIZE = 16;

export class SpeechQueue {
  private entries: SpeechQueueEntry[] = [];
  private nextSequence = 1;

  constructor(private readonly maxSize: number = DEFAULT_MAX_SPEECH_QUEUE_SIZE) {
    if (!Number.isSafeInteger(maxSize) || maxSize <= 0) {
      throw new RangeError('maxSize 必须是正整数');
    }
  }

  get size(): number {
    return this.entries.length;
  }

  items(): readonly SpeechQueueItem[] {
    return this.entries.map((entry) => entry.item);
  }

  enqueue(item: SpeechQueueItem, nowMonotonicMs: number): void {
    this.dropExpired(nowMonotonicMs);
    if (this.entries.some((entry) => entry.item.id === item.id)) {
      return;
    }
    if (item.expiresAtMonotonicMs !== null && item.expiresAtMonotonicMs <= nowMonotonicMs) {
      return;
    }
    // 高优先级语音取消队列中较低优先级内容
    this.entries = this.entries.filter((entry) => entry.item.priority <= item.priority);
    this.entries.push({ item, sequence: this.nextSequence });
    this.nextSequence += 1;
    this.entries.sort((a, b) => a.item.priority - b.item.priority || a.sequence - b.sequence);
    while (this.entries.length > this.maxSize) {
      this.entries.pop();
    }
  }

  dequeue(nowMonotonicMs: number): SpeechQueueItem | null {
    this.dropExpired(nowMonotonicMs);
    const next = this.entries.shift();
    return next?.item ?? null;
  }

  dropExpired(nowMonotonicMs: number): void {
    this.entries = this.entries.filter(
      (entry) =>
        entry.item.expiresAtMonotonicMs === null ||
        entry.item.expiresAtMonotonicMs > nowMonotonicMs,
    );
  }

  clear(): void {
    this.entries = [];
  }
}
