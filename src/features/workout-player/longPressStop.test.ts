import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLongPressStop, LONG_PRESS_STOP_MS } from './longPressStop';

afterEach(() => {
  vi.useRealTimers();
});

describe('createLongPressStop', () => {
  it('800ms 后触发完成，799ms 时尚未触发', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    const controller = createLongPressStop(onStop);
    expect(LONG_PRESS_STOP_MS).toBe(800);

    controller.start();
    expect(controller.isHolding()).toBe(true);
    vi.advanceTimersByTime(799);
    expect(onStop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(controller.isHolding()).toBe(false);
  });

  it('提前松手时取消，不触发完成', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    const controller = createLongPressStop(onStop);

    controller.start();
    vi.advanceTimersByTime(400);
    expect(controller.end()).toBe(false);
    expect(controller.isHolding()).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(onStop).not.toHaveBeenCalled();
  });

  it('完成后 end 返回 true 且不重复触发', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    const controller = createLongPressStop(onStop);

    controller.start();
    vi.advanceTimersByTime(800);
    expect(controller.end()).toBe(true);
    vi.advanceTimersByTime(2_000);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('cancel 会复位并可重新开始', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    const controller = createLongPressStop(onStop);

    controller.start();
    vi.advanceTimersByTime(300);
    controller.cancel();
    expect(controller.isHolding()).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(onStop).not.toHaveBeenCalled();

    controller.start();
    vi.advanceTimersByTime(800);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('按住期间重复 start 不重启计时', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    const controller = createLongPressStop(onStop);

    controller.start();
    vi.advanceTimersByTime(400);
    controller.start();
    vi.advanceTimersByTime(400);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('支持自定义时长', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    const controller = createLongPressStop(onStop, 200);
    controller.start();
    vi.advanceTimersByTime(200);
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
