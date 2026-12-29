export type PageLifecycleEvent = 'visible' | 'hidden' | 'pagehide' | 'pageshow';

export interface PageLifecycle {
  isVisible(): boolean;
  subscribe(listener: (event: PageLifecycleEvent) => void): () => void;
}

/** 浏览器页面生命周期适配：visibilitychange、pagehide 与 pageshow。 */
export function createBrowserPageLifecycle(): PageLifecycle {
  return {
    isVisible(): boolean {
      if (typeof document === 'undefined') {
        return true;
      }
      return document.visibilityState === 'visible';
    },

    subscribe(listener: (event: PageLifecycleEvent) => void): () => void {
      if (typeof document === 'undefined' || typeof window === 'undefined') {
        return () => undefined;
      }
      const handleVisibilityChange = (): void => {
        listener(document.visibilityState === 'visible' ? 'visible' : 'hidden');
      };
      const handlePageHide = (): void => {
        listener('pagehide');
      };
      const handlePageShow = (): void => {
        listener('pageshow');
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('pagehide', handlePageHide);
      window.addEventListener('pageshow', handlePageShow);
      return () => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('pageshow', handlePageShow);
      };
    },
  };
}
