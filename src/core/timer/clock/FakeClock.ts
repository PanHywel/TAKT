import type { Clock } from './Clock';

export interface FakeClockInit {
  /** 初始单调时间（毫秒），默认 0。 */
  monotonicMs?: number;
  /** 初始墙上时间（毫秒），默认 0。 */
  wallMs?: number;
}

function assertValidTime(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} 必须是非负有限数字，实际为 ${String(value)}`);
  }
}

/**
 * 确定性测试用时钟。时间只由测试显式推进，不依赖真实系统时钟或定时器。
 */
export class FakeClock implements Clock {
  private monotonicMs: number;
  private wallMs: number;

  constructor(init: FakeClockInit = {}) {
    const monotonicMs = init.monotonicMs ?? 0;
    const wallMs = init.wallMs ?? 0;
    assertValidTime(monotonicMs, 'monotonicMs');
    assertValidTime(wallMs, 'wallMs');
    this.monotonicMs = monotonicMs;
    this.wallMs = wallMs;
  }

  monotonicNow(): number {
    return this.monotonicMs;
  }

  wallNow(): number {
    return this.wallMs;
  }

  /** 同时推进单调时钟与墙上时钟（毫秒）。 */
  advance(ms: number): void {
    assertValidTime(ms, 'ms');
    this.monotonicMs += ms;
    this.wallMs += ms;
  }

  /**
   * 仅设置墙上时钟，不改变单调时钟。
   * 用于模拟用户调整系统时间或设备时钟异常。
   */
  setWallNow(wallMs: number): void {
    assertValidTime(wallMs, 'wallMs');
    this.wallMs = wallMs;
  }
}
