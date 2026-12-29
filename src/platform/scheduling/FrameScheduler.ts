export interface FrameScheduler {
  requestFrame(callback: (frameTimeMs: number) => void): number;
  cancelFrame(handle: number): void;
}

/** 浏览器 rAF 适配。仅用于前台视觉/驱动节奏，不代表可靠后台计时器。 */
export function createBrowserFrameScheduler(): FrameScheduler {
  return {
    requestFrame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (handle) => cancelAnimationFrame(handle),
  };
}
