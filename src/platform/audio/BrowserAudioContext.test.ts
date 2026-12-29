import { describe, expect, it, vi } from 'vitest';

import { BrowserAudioContext } from './BrowserAudioContext';

function fakeAudioContext(options: { resume?: () => Promise<void> } = {}) {
  return {
    state: 'suspended',
    addEventListener: () => undefined,
    resume: options.resume ?? (() => new Promise<void>(() => undefined)),
  } as unknown as AudioContext;
}

describe('BrowserAudioContext', () => {
  it('resume 长时间不返回时按超时失败，避免阻塞训练开始', async () => {
    vi.useFakeTimers();
    try {
      const controller = new BrowserAudioContext({
        contextFactory: () => fakeAudioContext(),
        unlockTimeoutMs: 300,
      });
      const promise = controller.unlock();
      const expectation = expect(promise).rejects.toThrow('无法进入 running');
      await vi.advanceTimersByTimeAsync(400);
      await expectation;
      expect(controller.getState()).toBe('suspended');
    } finally {
      vi.useRealTimers();
    }
  });

  it('resume 成功后进入 running', async () => {
    const holder = {
      state: 'suspended',
      addEventListener: () => undefined,
      resume: async () => {
        holder.state = 'running';
      },
    };
    const controller = new BrowserAudioContext({
      contextFactory: () => holder as unknown as AudioContext,
      unlockTimeoutMs: 300,
    });
    await controller.unlock();
    expect(controller.getState()).toBe('running');
  });
});
