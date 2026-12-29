import { describe, expect, it } from 'vitest';

import { FakeClock } from '../../core/timer/clock/FakeClock';
import type { AudioError } from './AudioError';
import {
  SpeechEngine,
  type SpeechPlayback,
  type SpeechRequest,
  type SpeechSynthesisAdapter,
  type SpeechUtteranceRequest,
} from './SpeechEngine';
import { SpeechQueue, type SpeechQueueItem } from './SpeechQueue';

class FakeSpeechPlayback implements SpeechPlayback {
  private resolveFn: (() => void) | null = null;
  private rejectFn: ((error: Error) => void) | null = null;
  readonly finished: Promise<void>;
  cancelled = false;

  constructor() {
    this.finished = new Promise<void>((resolve, reject) => {
      this.resolveFn = resolve;
      this.rejectFn = reject;
    });
  }

  complete(): void {
    this.resolveFn?.();
  }

  fail(error: Error): void {
    this.rejectFn?.(error);
  }

  cancel(): void {
    this.cancelled = true;
    this.resolveFn?.();
  }
}

class FakeSpeechSynthesisAdapter implements SpeechSynthesisAdapter {
  supported = true;
  readonly spoken: SpeechUtteranceRequest[] = [];
  readonly playbacks: FakeSpeechPlayback[] = [];
  cancelCount = 0;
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
}

function makeRequest(overrides: Partial<SpeechRequest> & Pick<SpeechRequest, 'id'>): SpeechRequest {
  return {
    priority: 2,
    text: '运动',
    language: 'zh-CN',
    volume: 0.8,
    rate: 1,
    ...overrides,
  };
}

function setup() {
  const clock = new FakeClock({ monotonicMs: 0, wallMs: 0 });
  const adapter = new FakeSpeechSynthesisAdapter();
  const errors: AudioError[] = [];
  const engine = new SpeechEngine({
    adapter,
    clock,
    maxQueueSize: 8,
    onError: (error) => errors.push(error),
  });
  return { engine, adapter, clock, errors };
}

describe('SpeechQueue', () => {
  function item(
    id: string,
    priority: 0 | 1 | 2,
    expiresAtMonotonicMs: number | null = null,
  ): SpeechQueueItem {
    return {
      id,
      priority,
      text: id,
      language: 'zh-CN',
      volume: 0.8,
      rate: 1,
      expiresAtMonotonicMs,
    };
  }

  it('按优先级与入队顺序排序，高优先级清理低优先级待播', () => {
    const queue = new SpeechQueue(5);
    queue.enqueue(item('mid', 1), 0);
    queue.enqueue(item('low', 2), 0);
    expect(queue.items().map((entry) => entry.id)).toEqual(['mid', 'low']);
    queue.enqueue(item('top', 0), 0);
    expect(queue.items().map((entry) => entry.id)).toEqual(['top']);
    expect(queue.dequeue(0)?.id).toBe('top');
  });

  it('丢弃过期项、重复 id 并限制最大长度', () => {
    const queue = new SpeechQueue(2);
    queue.enqueue(item('expired', 0, 100), 0);
    expect(queue.dequeue(100)).toBeNull();

    queue.enqueue(item('a', 1), 0);
    queue.enqueue(item('a', 1), 0);
    queue.enqueue(item('b', 1), 0);
    queue.enqueue(item('c', 1), 0);
    expect(queue.size).toBe(2);
    expect(queue.items().map((entry) => entry.id)).toEqual(['a', 'b']);
  });
});

describe('SpeechEngine', () => {
  it('SpeechSynthesis 不可用时安全降级并报告错误', () => {
    const { engine, adapter, errors } = setup();
    adapter.supported = false;
    expect(engine.isAvailable()).toBe(false);
    expect(() => engine.enqueue(makeRequest({ id: 's1' }))).not.toThrow();
    expect(errors[0]?.code).toBe('SPEECH_UNAVAILABLE');
    expect(adapter.spoken).toEqual([]);
  });

  it('按队列顺序播报并传递语言/音量/语速配置', async () => {
    const { engine, adapter } = setup();
    engine.enqueue(
      makeRequest({
        id: 'top',
        priority: 0,
        text: '运动',
        language: 'en-US',
        volume: 0.4,
        rate: 1.3,
      }),
    );
    engine.enqueue(makeRequest({ id: 'mid', priority: 1, text: '休息' }));
    engine.enqueue(makeRequest({ id: 'low', priority: 2, text: '三' }));

    expect(adapter.spoken).toHaveLength(1);
    expect(adapter.spoken[0]).toEqual({
      text: '运动',
      language: 'en-US',
      volume: 0.4,
      rate: 1.3,
    });
    expect(engine.isSpeaking()).toBe(true);
    expect(engine.getPendingIds()).toEqual(['mid', 'low']);

    adapter.playbacks[0]?.complete();
    await Promise.resolve();
    expect(adapter.spoken[1]?.text).toBe('休息');
    adapter.playbacks[1]?.complete();
    await Promise.resolve();
    expect(adapter.spoken[2]?.text).toBe('三');
    adapter.playbacks[2]?.complete();
    await Promise.resolve();
    expect(engine.isSpeaking()).toBe(false);
  });

  it('高优先级语音打断当前低优先级语音并清理低优先级队列', () => {
    const { engine, adapter } = setup();
    engine.enqueue(makeRequest({ id: 'low-1', priority: 2, text: '三' }));
    engine.enqueue(makeRequest({ id: 'low-2', priority: 2, text: '二' }));
    expect(adapter.playbacks[0]?.cancelled).toBe(false);

    engine.enqueue(makeRequest({ id: 'top', priority: 0, text: '运动' }));
    expect(adapter.playbacks[0]?.cancelled).toBe(true);
    expect(adapter.spoken.map((entry) => entry.text)).toEqual(['三', '运动']);
    expect(engine.getPendingIds()).toEqual([]);
  });

  it('过期语音在队列中不补播', async () => {
    const { engine, adapter, clock } = setup();
    engine.enqueue(makeRequest({ id: 'blocker', priority: 0, text: '运动' }));
    engine.enqueue(makeRequest({ id: 'expiring', priority: 1, text: '休息', ttlMs: 100 }));
    clock.advance(200);
    adapter.playbacks[0]?.complete();
    await Promise.resolve();
    expect(adapter.spoken).toHaveLength(1);
    expect(engine.getPendingIds()).toEqual([]);
    expect(engine.isSpeaking()).toBe(false);
  });

  it('播放失败被隔离并报告，队列继续处理下一项', () => {
    const { engine, adapter, errors } = setup();
    engine.enqueue(makeRequest({ id: 'first', priority: 0, text: '一' }));
    engine.enqueue(makeRequest({ id: 'second', priority: 1, text: '二' }));
    adapter.playbacks[0]?.fail(new Error('speech error'));
    return Promise.resolve().then(() => {
      expect(errors[0]?.code).toBe('SPEECH_PLAYBACK_FAILED');
      expect(adapter.spoken[1]?.text).toBe('二');
    });
  });

  it('adapter.speak 同步抛错不会中断引擎', () => {
    const { engine, adapter, errors } = setup();
    adapter.throwOnSpeak = new Error('sync failure');
    engine.enqueue(makeRequest({ id: 'first', priority: 0, text: '一' }));
    adapter.throwOnSpeak = null;
    engine.enqueue(makeRequest({ id: 'second', priority: 1, text: '二' }));
    expect(errors[0]?.code).toBe('SPEECH_PLAYBACK_FAILED');
    expect(adapter.spoken[0]?.text).toBe('二');
  });

  it('cancelAll 立即停止当前语音并清空待播队列', () => {
    const { engine, adapter } = setup();
    engine.enqueue(makeRequest({ id: 'first', priority: 0 }));
    engine.enqueue(makeRequest({ id: 'second', priority: 1 }));
    engine.cancelAll();
    expect(adapter.playbacks[0]?.cancelled).toBe(true);
    expect(engine.isSpeaking()).toBe(false);
    expect(engine.getPendingIds()).toEqual([]);
  });

  it('队列长度有上限，避免无限增长', async () => {
    const { engine, adapter, clock } = setup();
    engine.enqueue(makeRequest({ id: 'blocker', priority: 0, ttlMs: 10_000 }));
    for (let i = 0; i < 20; i += 1) {
      engine.enqueue(makeRequest({ id: `q-${i}`, priority: 2, ttlMs: 10_000 }));
    }
    expect(engine.getPendingIds().length).toBeLessThanOrEqual(8);
    adapter.playbacks[0]?.complete();
    await Promise.resolve();
    expect(adapter.spoken).toHaveLength(2);
    expect(clock.monotonicNow()).toBe(0);
  });
});
