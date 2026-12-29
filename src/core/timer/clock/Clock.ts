/**
 * 可注入的时间源抽象。
 *
 * - monotonicNow(): 页面运行时的单调时钟（毫秒），用于当前页面内的绝对时间锚点。
 *   不可持久化后跨页面比较。
 * - wallNow(): 墙上时钟时间戳（毫秒），用于跨页面/重载恢复。
 *   可能受用户调整系统时间影响。
 */
export interface Clock {
  monotonicNow(): number;
  wallNow(): number;
}
