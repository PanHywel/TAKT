import { registerSW } from 'virtual:pwa-register';

import type { PwaAdapter, PwaRegistrationCallbacks } from '../../services/pwa/PwaUpdateManager';

/**
 * 浏览器 PWA 适配：通过 virtual:pwa-register 注册 Workbox Service Worker。
 * 使用 prompt 模式，新版本进入 waiting 状态，由 PwaUpdateManager 决定何时激活。
 */
export class BrowserPwaAdapter implements PwaAdapter {
  private updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
  private disposed = false;

  isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      typeof window !== 'undefined'
    );
  }

  start(callbacks: PwaRegistrationCallbacks): () => void {
    if (!this.isSupported()) {
      return () => undefined;
    }
    this.disposed = false;
    const update = registerSW({
      immediate: true,
      onNeedRefresh: () => {
        if (!this.disposed) {
          callbacks.onNeedRefresh();
        }
      },
      onOfflineReady: () => {
        if (!this.disposed) {
          callbacks.onOfflineReady();
        }
      },
      onRegisterError: (error: unknown) => {
        if (!this.disposed) {
          callbacks.onRegisterError(error instanceof Error ? error : new Error(String(error)));
        }
      },
    });
    this.updateSW = update;
    return () => {
      this.disposed = true;
      this.updateSW = null;
    };
  }

  async updateNow(): Promise<void> {
    if (!this.updateSW) {
      throw new Error('PWA 尚未注册或没有可用更新');
    }
    await this.updateSW(true);
  }
}
