export interface WakeLockSentinelLike {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
  removeEventListener(type: 'release', listener: () => void): void;
}

export interface WakeLockAdapter {
  isSupported(): boolean;
  request(): Promise<WakeLockSentinelLike>;
}

/** 浏览器 Screen Wake Lock API 适配；仅在 API 存在时可用，不代表系统一定批准。 */
export function createBrowserWakeLockAdapter(): WakeLockAdapter {
  return {
    isSupported(): boolean {
      if (typeof navigator === 'undefined') {
        return false;
      }
      const nav = navigator as Navigator & {
        wakeLock?: { request?: (type: 'screen') => Promise<unknown> };
      };
      return typeof nav.wakeLock?.request === 'function';
    },

    request(): Promise<WakeLockSentinelLike> {
      if (typeof navigator === 'undefined') {
        return Promise.reject(new Error('Screen Wake Lock 不受支持'));
      }
      const nav = navigator as Navigator & {
        wakeLock?: { request?: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (typeof nav.wakeLock?.request !== 'function') {
        return Promise.reject(new Error('Screen Wake Lock 不受支持'));
      }
      return nav.wakeLock.request('screen');
    },
  };
}
