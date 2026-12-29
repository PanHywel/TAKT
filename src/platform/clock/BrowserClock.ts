import type { Clock } from '../../core/timer/clock/Clock';

/** 浏览器生产环境 Clock：页面内单调时间使用 performance.now，跨页面恢复使用 Date.now。 */
export class BrowserClock implements Clock {
  monotonicNow(): number {
    return performance.now();
  }

  wallNow(): number {
    return Date.now();
  }
}
