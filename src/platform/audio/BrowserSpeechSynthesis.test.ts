import { afterEach, describe, expect, it, vi } from 'vitest';

import { BrowserSpeechSynthesis } from './BrowserSpeechSynthesis';

class FakeUtterance {
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  volume = 1;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  constructor(public readonly text: string) {}
}

class FakeSpeechSynthesis {
  voices: SpeechSynthesisVoice[] = [];
  spoken: FakeUtterance[] = [];
  cancelCount = 0;
  getVoicesCount = 0;
  private readonly listeners = new Set<() => void>();

  getVoices(): SpeechSynthesisVoice[] {
    this.getVoicesCount += 1;
    return this.voices;
  }

  speak(utterance: FakeUtterance): void {
    this.spoken.push(utterance);
  }

  cancel(): void {
    this.cancelCount += 1;
  }

  addEventListener(type: string, listener: () => void): void {
    if (type === 'voiceschanged') {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: string, listener: () => void): void {
    if (type === 'voiceschanged') {
      this.listeners.delete(listener);
    }
  }

  emitVoicesChanged(): void {
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

function installFake(): FakeSpeechSynthesis {
  const fake = new FakeSpeechSynthesis();
  vi.stubGlobal('speechSynthesis', fake);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  return fake;
}

function voice(lang: string): SpeechSynthesisVoice {
  return {
    lang,
    name: lang,
    default: false,
    localService: true,
    voiceURI: lang,
  } as SpeechSynthesisVoice;
}

const request = { text: '运动', language: 'zh-CN' as const, volume: 0.8, rate: 1 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('BrowserSpeechSynthesis', () => {
  it('voices 尚未加载时等待 voiceschanged 后再播报并选中匹配音色', async () => {
    const fake = installFake();
    const adapter = new BrowserSpeechSynthesis();
    const playback = adapter.speak(request);
    expect(fake.spoken).toHaveLength(0);

    fake.voices = [voice('zh-CN')];
    fake.emitVoicesChanged();
    await Promise.resolve();
    expect(fake.spoken).toHaveLength(1);
    expect(fake.spoken[0]?.text).toBe('运动');
    expect(fake.spoken[0]?.voice?.lang).toBe('zh-CN');
    fake.spoken[0]?.onend?.();
    await expect(playback.finished).resolves.toBeUndefined();
  });

  it('等待音色期间取消则不再播报', async () => {
    const fake = installFake();
    const adapter = new BrowserSpeechSynthesis();
    const playback = adapter.speak(request);
    playback.cancel();
    fake.voices = [voice('zh-CN')];
    fake.emitVoicesChanged();
    await Promise.resolve();
    expect(fake.spoken).toHaveLength(0);
    await expect(playback.finished).resolves.toBeUndefined();
  });

  it('utterance 永不结束时有看门狗超时，避免阻塞后续语音', async () => {
    vi.useFakeTimers();
    const fake = installFake();
    fake.voices = [voice('zh-CN')];
    const adapter = new BrowserSpeechSynthesis();
    const playback = adapter.speak(request);
    expect(fake.spoken).toHaveLength(1);
    const expectation = expect(playback.finished).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    await expectation;
    expect(fake.cancelCount).toBeGreaterThan(0);
  });

  it('prime 在用户手势中执行一次静默预热', () => {
    const fake = installFake();
    const adapter = new BrowserSpeechSynthesis();
    adapter.prime();
    adapter.prime();
    expect(fake.spoken).toHaveLength(1);
    expect(fake.spoken[0]?.volume).toBe(0);
  });
});
