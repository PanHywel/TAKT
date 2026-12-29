import { describe, expect, it } from 'vitest';

import type { Clock } from './Clock';
import { FakeClock } from './FakeClock';

describe('FakeClock', () => {
  it('默认从 0 开始，单调时间与墙上时间独立可读', () => {
    const clock = new FakeClock();
    expect(clock.monotonicNow()).toBe(0);
    expect(clock.wallNow()).toBe(0);
  });

  it('支持自定义初始时间', () => {
    const clock = new FakeClock({ monotonicMs: 1_000, wallMs: 1_700_000_000_000 });
    expect(clock.monotonicNow()).toBe(1_000);
    expect(clock.wallNow()).toBe(1_700_000_000_000);
  });

  it('advance 同时推进单调时间与墙上时间', () => {
    const clock = new FakeClock({ monotonicMs: 100, wallMs: 5_000 });
    clock.advance(250);
    expect(clock.monotonicNow()).toBe(350);
    expect(clock.wallNow()).toBe(5_250);
  });

  it('多次 advance 持续累加', () => {
    const clock = new FakeClock();
    clock.advance(30_000);
    clock.advance(500);
    clock.advance(0.5);
    expect(clock.monotonicNow()).toBe(30_500.5);
    expect(clock.wallNow()).toBe(30_500.5);
  });

  it('advance(0) 不改变时间', () => {
    const clock = new FakeClock({ monotonicMs: 42, wallMs: 99 });
    clock.advance(0);
    expect(clock.monotonicNow()).toBe(42);
    expect(clock.wallNow()).toBe(99);
  });

  it('setWallNow 只改变墙上时间，不影响单调时间', () => {
    const clock = new FakeClock({ monotonicMs: 100, wallMs: 10_000 });
    clock.setWallNow(2_000);
    expect(clock.monotonicNow()).toBe(100);
    expect(clock.wallNow()).toBe(2_000);

    clock.advance(50);
    expect(clock.monotonicNow()).toBe(150);
    expect(clock.wallNow()).toBe(2_050);
  });

  it('可作为 Clock 接口使用', () => {
    const clock: Clock = new FakeClock();
    clock.monotonicNow();
    expect(clock.monotonicNow()).toBe(0);
    expect(clock.wallNow()).toBe(0);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    '拒绝非法初始值 %s',
    (invalid) => {
      expect(() => new FakeClock({ monotonicMs: invalid })).toThrow(RangeError);
      expect(() => new FakeClock({ wallMs: invalid })).toThrow(RangeError);
    },
  );

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'advance 拒绝非法值 %s 且不改变状态',
    (invalid) => {
      const clock = new FakeClock({ monotonicMs: 10, wallMs: 20 });
      expect(() => clock.advance(invalid)).toThrow(RangeError);
      expect(clock.monotonicNow()).toBe(10);
      expect(clock.wallNow()).toBe(20);
    },
  );

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'setWallNow 拒绝非法值 %s 且不改变状态',
    (invalid) => {
      const clock = new FakeClock({ monotonicMs: 10, wallMs: 20 });
      expect(() => clock.setWallNow(invalid)).toThrow(RangeError);
      expect(clock.monotonicNow()).toBe(10);
      expect(clock.wallNow()).toBe(20);
    },
  );
});
