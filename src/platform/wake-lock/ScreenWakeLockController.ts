import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import { PlatformError } from '../capabilities/PlatformError';
import type { WakeLockAdapter, WakeLockSentinelLike } from './WakeLockAdapter';

export type WakeLockStatus = 'unsupported' | 'released' | 'requesting' | 'active' | 'error';

export interface ScreenWakeLockControllerOptions {
  readonly adapter: WakeLockAdapter;
  readonly onError?: (error: PlatformError) => void;
  readonly onStatusChange?: (status: WakeLockStatus) => void;
}

/**
 * 屏幕常亮控制器：按 Session 状态与页面可见性申请/释放 Screen Wake Lock。
 * Wake Lock 失败或系统撤销不影响 Runtime 计时，仅报告并更新状态。
 */
export class ScreenWakeLockController {
  private readonly adapter: WakeLockAdapter;
  private readonly onError: ((error: PlatformError) => void) | undefined;
  private readonly onStatusChange: ((status: WakeLockStatus) => void) | undefined;
  private status: WakeLockStatus;
  private sentinel: WakeLockSentinelLike | null = null;
  private releaseListener: (() => void) | null = null;
  private desiredActive = false;
  private pendingAcquire: Promise<boolean> | null = null;

  constructor(options: ScreenWakeLockControllerOptions) {
    this.adapter = options.adapter;
    this.onError = options.onError;
    this.onStatusChange = options.onStatusChange;
    this.status = this.adapter.isSupported() ? 'released' : 'unsupported';
  }

  isSupported(): boolean {
    return this.adapter.isSupported();
  }

  getStatus(): WakeLockStatus {
    return this.status;
  }

  async syncWithSession(session: WorkoutSession, visible: boolean): Promise<void> {
    const desired = session.status === 'running' && visible;
    this.desiredActive = desired;
    if (desired) {
      await this.acquire();
    } else {
      await this.release();
    }
  }

  async acquire(): Promise<boolean> {
    if (!this.adapter.isSupported()) {
      this.desiredActive = false;
      this.setStatus('unsupported');
      return false;
    }
    if (this.sentinel && !this.sentinel.released) {
      this.setStatus('active');
      return true;
    }
    if (this.pendingAcquire) {
      return this.pendingAcquire;
    }

    this.desiredActive = true;
    this.setStatus('requesting');
    const requestPromise = (async (): Promise<boolean> => {
      try {
        const sentinel = await this.adapter.request();
        if (!this.desiredActive || sentinel.released) {
          try {
            await sentinel.release();
          } catch (error) {
            this.report(
              new PlatformError(
                'WAKE_LOCK_RELEASE_FAILED',
                error instanceof Error ? error.message : String(error),
                error,
              ),
            );
          }
          this.setStatus(this.adapter.isSupported() && !this.sentinel ? 'released' : this.status);
          return false;
        }
        this.sentinel = sentinel;
        this.releaseListener = () => {
          this.handleSystemRelease(sentinel);
        };
        sentinel.addEventListener('release', this.releaseListener);
        this.setStatus('active');
        return true;
      } catch (error) {
        if (this.desiredActive) {
          this.setStatus('error');
        } else {
          this.setStatus(this.adapter.isSupported() ? 'released' : 'unsupported');
        }
        this.report(
          new PlatformError(
            'WAKE_LOCK_REQUEST_FAILED',
            error instanceof Error ? error.message : String(error),
            error,
          ),
        );
        return false;
      } finally {
        this.pendingAcquire = null;
      }
    })();
    this.pendingAcquire = requestPromise;
    return requestPromise;
  }

  async release(): Promise<void> {
    this.desiredActive = false;
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (sentinel) {
      if (this.releaseListener) {
        try {
          sentinel.removeEventListener('release', this.releaseListener);
        } catch {
          // 移除监听失败忽略
        }
        this.releaseListener = null;
      }
      if (!sentinel.released) {
        try {
          await sentinel.release();
        } catch (error) {
          this.report(
            new PlatformError(
              'WAKE_LOCK_RELEASE_FAILED',
              error instanceof Error ? error.message : String(error),
              error,
            ),
          );
        }
      }
    }
    this.setStatus(this.adapter.isSupported() ? 'released' : 'unsupported');
  }

  dispose(): void {
    void this.release();
  }

  private handleSystemRelease(sentinel: WakeLockSentinelLike): void {
    if (this.sentinel !== sentinel) {
      return;
    }
    this.sentinel = null;
    this.releaseListener = null;
    this.setStatus(this.adapter.isSupported() ? 'released' : 'unsupported');
  }

  private setStatus(status: WakeLockStatus): void {
    if (status === this.status) {
      return;
    }
    this.status = status;
    try {
      this.onStatusChange?.(status);
    } catch {
      // 状态回调失败不得影响控制逻辑
    }
  }

  private report(error: PlatformError): void {
    try {
      this.onError?.(error);
    } catch {
      // 错误回调失败不得影响控制逻辑
    }
  }
}
