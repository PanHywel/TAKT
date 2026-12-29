export const LONG_PRESS_STOP_MS = 800;

export interface LongPressStopController {
  start(): void;
  /** 结束本次按住；若长按已完成触发则返回 true。 */
  end(): boolean;
  cancel(): void;
  isHolding(): boolean;
}

/**
 * 长按结束训练控制器：按住达到 durationMs 即触发 onStop；
 * 提前松手/取消不触发，重复 start 不重置计时。
 */
export function createLongPressStop(
  onStop: () => void,
  durationMs: number = LONG_PRESS_STOP_MS,
): LongPressStopController {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let active = false;
  let completed = false;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    start(): void {
      if (active) {
        return;
      }
      active = true;
      completed = false;
      timer = setTimeout(() => {
        timer = null;
        active = false;
        completed = true;
        onStop();
      }, durationMs);
    },

    end(): boolean {
      if (active) {
        clearTimer();
        active = false;
        return false;
      }
      return completed;
    },

    cancel(): void {
      clearTimer();
      active = false;
      completed = false;
    },

    isHolding(): boolean {
      return active;
    },
  };
}
