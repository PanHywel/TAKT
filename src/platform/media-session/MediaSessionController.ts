import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import type { WorkoutCommand } from '../../core/timer/commands/WorkoutCommand';
import type { WorkoutRuntimeDriver } from '../../services/runtime/WorkoutRuntimeDriver';
import { PlatformError } from '../capabilities/PlatformError';
import type {
  MediaSessionActionHandlers,
  MediaSessionAdapter,
  MediaSessionMetadata,
  MediaSessionPlaybackState,
} from './MediaSessionAdapter';

export type {
  MediaSessionAction,
  MediaSessionActionHandlers,
  MediaSessionAdapter,
  MediaSessionMetadata,
  MediaSessionPlaybackState,
} from './MediaSessionAdapter';

export interface MediaSessionControllerOptions {
  readonly adapter: MediaSessionAdapter;
  readonly driver: WorkoutRuntimeDriver;
  readonly metadata?: MediaSessionMetadata;
  readonly onError?: (error: PlatformError) => void;
}

export const DEFAULT_MEDIA_SESSION_METADATA: MediaSessionMetadata = {
  title: 'TAKT',
  artist: 'CONTROL YOUR RHYTHM.',
};

/**
 * 将系统媒体控制映射到 Runtime 命令。
 * 仅在浏览器支持 Media Session 时启用；操作失败不影响计时。
 */
export class MediaSessionController {
  private readonly adapter: MediaSessionAdapter;
  private readonly driver: WorkoutRuntimeDriver;
  private readonly metadata: MediaSessionMetadata;
  private readonly onError: ((error: PlatformError) => void) | undefined;
  private started = false;
  private unsubscribeStatus: (() => void) | null = null;

  constructor(options: MediaSessionControllerOptions) {
    this.adapter = options.adapter;
    this.driver = options.driver;
    this.metadata = options.metadata ?? DEFAULT_MEDIA_SESSION_METADATA;
    this.onError = options.onError;
  }

  isEnabled(): boolean {
    return this.started;
  }

  start(): void {
    if (this.started || !this.adapter.isSupported()) {
      return;
    }
    this.started = true;
    this.apply(() => this.adapter.setMetadata(this.metadata));
    this.apply(() => this.adapter.setActionHandlers(this.createHandlers()));
    this.unsubscribeStatus = this.driver.addSessionStatusListener((session) => {
      this.syncPlaybackState(session);
    });
    this.syncPlaybackState(this.driver.getSession());
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    if (this.unsubscribeStatus) {
      this.unsubscribeStatus();
      this.unsubscribeStatus = null;
    }
    this.apply(() => this.adapter.setActionHandlers({}));
    this.apply(() => this.adapter.setPlaybackState('none'));
    this.apply(() => this.adapter.setMetadata(null));
    this.started = false;
  }

  private createHandlers(): MediaSessionActionHandlers {
    return {
      play: () => this.executeCommand({ type: 'RESUME' }),
      pause: () => this.executeCommand({ type: 'PAUSE' }),
      stop: () => this.executeCommand({ type: 'CANCEL' }),
      nexttrack: () => this.executeCommand({ type: 'SKIP' }),
      previoustrack: () => this.executeCommand({ type: 'PREVIOUS' }),
    };
  }

  private executeCommand(command: WorkoutCommand): void {
    try {
      // 命令被拒绝（如非法状态）属于正常边界，不视为平台错误
      this.driver.dispatch(command);
    } catch (error) {
      this.report(
        new PlatformError(
          'MEDIA_SESSION_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
    }
  }

  private syncPlaybackState(session: WorkoutSession): void {
    if (!this.started) {
      return;
    }
    const state: MediaSessionPlaybackState =
      session.status === 'running' ? 'playing' : session.status === 'paused' ? 'paused' : 'none';
    this.apply(() => this.adapter.setPlaybackState(state));
  }

  private apply(run: () => void): void {
    try {
      run();
    } catch (error) {
      this.report(
        new PlatformError(
          'MEDIA_SESSION_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
    }
  }

  private report(error: PlatformError): void {
    try {
      this.onError?.(error);
    } catch {
      // 错误回调失败不得影响平台控制逻辑
    }
  }
}
