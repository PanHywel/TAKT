export type MediaSessionAction = 'play' | 'pause' | 'stop' | 'nexttrack' | 'previoustrack';

export type MediaSessionPlaybackState = 'none' | 'paused' | 'playing';

export interface MediaSessionMetadata {
  readonly title: string;
  readonly artist?: string;
  readonly album?: string;
}

export type MediaSessionActionHandlers = Partial<Record<MediaSessionAction, () => void>>;

export interface MediaSessionAdapter {
  isSupported(): boolean;
  setMetadata(metadata: MediaSessionMetadata | null): void;
  setPlaybackState(state: MediaSessionPlaybackState): void;
  setActionHandlers(handlers: MediaSessionActionHandlers): void;
}

interface BrowserMediaSessionLike {
  metadata: unknown;
  playbackState: MediaSessionPlaybackState;
  setActionHandler(action: MediaSessionAction, handler: (() => void) | null): void;
}

function getBrowserMediaSession(): BrowserMediaSessionLike | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const nav = navigator as Navigator & { mediaSession?: BrowserMediaSessionLike };
  return nav.mediaSession ?? null;
}

/** 浏览器 Media Session 适配；不支持时静默禁用，不抛出异常。 */
export function createBrowserMediaSessionAdapter(): MediaSessionAdapter {
  return {
    isSupported(): boolean {
      return getBrowserMediaSession() !== null;
    },

    setMetadata(metadata: MediaSessionMetadata | null): void {
      const mediaSession = getBrowserMediaSession();
      if (!mediaSession) {
        return;
      }
      try {
        if (!metadata) {
          mediaSession.metadata = null;
          return;
        }
        const scope = globalThis as unknown as {
          MediaMetadata?: new (init: MediaSessionMetadata) => unknown;
        };
        const MetadataConstructor = scope.MediaMetadata;
        mediaSession.metadata = MetadataConstructor ? new MetadataConstructor(metadata) : metadata;
      } catch {
        // Media Session 更新失败不影响训练
      }
    },

    setPlaybackState(state: MediaSessionPlaybackState): void {
      const mediaSession = getBrowserMediaSession();
      if (!mediaSession) {
        return;
      }
      try {
        mediaSession.playbackState = state;
      } catch {
        // 忽略浏览器实现差异
      }
    },

    setActionHandlers(handlers: MediaSessionActionHandlers): void {
      const mediaSession = getBrowserMediaSession();
      if (!mediaSession) {
        return;
      }
      const actions: readonly MediaSessionAction[] = [
        'play',
        'pause',
        'stop',
        'nexttrack',
        'previoustrack',
      ];
      for (const action of actions) {
        try {
          mediaSession.setActionHandler(action, handlers[action] ?? null);
        } catch {
          // 某些浏览器不支持个别 action，逐个忽略
        }
      }
    },
  };
}
