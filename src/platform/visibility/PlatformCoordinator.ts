import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import type { WorkoutRuntimeDriver } from '../../services/runtime/WorkoutRuntimeDriver';
import type { PageLifecycle, PageLifecycleEvent } from './PageLifecycle';

export interface PlatformAudioVisibility {
  handlePageVisible(): Promise<void>;
}

export interface PlatformWakeLock {
  syncWithSession(session: WorkoutSession, visible: boolean): Promise<void>;
  release(): Promise<void>;
}

export interface PlatformCoordinatorOptions {
  readonly lifecycle: PageLifecycle;
  readonly driver: WorkoutRuntimeDriver;
  readonly audioEngine?: PlatformAudioVisibility;
  readonly wakeLock?: PlatformWakeLock;
}

/**
 * 统一协调页面生命周期、Runtime Driver、AudioEngine 与 Screen Wake Lock。
 * 使用本协调器时 Driver 应以 manageLifecycle=false 创建，避免重复订阅。
 */
export class PlatformCoordinator {
  private readonly lifecycle: PageLifecycle;
  private readonly driver: WorkoutRuntimeDriver;
  private readonly audioEngine: PlatformAudioVisibility | undefined;
  private readonly wakeLock: PlatformWakeLock | undefined;
  private started = false;
  private lifecycleUnsubscribe: (() => void) | null = null;
  private statusUnsubscribe: (() => void) | null = null;

  constructor(options: PlatformCoordinatorOptions) {
    this.lifecycle = options.lifecycle;
    this.driver = options.driver;
    this.audioEngine = options.audioEngine;
    this.wakeLock = options.wakeLock;
  }

  isStarted(): boolean {
    return this.started;
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.statusUnsubscribe = this.driver.addSessionStatusListener((session) => {
      this.syncWakeLock(session);
    });
    this.lifecycleUnsubscribe = this.lifecycle.subscribe((event) => {
      this.handleLifecycleEvent(event);
    });
    this.syncWakeLock(this.driver.getSession());
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    if (this.lifecycleUnsubscribe) {
      this.lifecycleUnsubscribe();
      this.lifecycleUnsubscribe = null;
    }
    if (this.statusUnsubscribe) {
      this.statusUnsubscribe();
      this.statusUnsubscribe = null;
    }
    this.started = false;
    if (this.wakeLock) {
      try {
        void this.wakeLock.release().catch(() => undefined);
      } catch {
        // 释放失败不得影响协调器停止
      }
    }
  }

  private handleLifecycleEvent(event: PageLifecycleEvent): void {
    if (!this.started) {
      return;
    }
    this.driver.handleLifecycleEvent(event);
    if ((event === 'visible' || event === 'pageshow') && this.audioEngine) {
      try {
        void this.audioEngine.handlePageVisible().catch(() => undefined);
      } catch {
        // 音频恢复检查失败不得影响 Runtime 与 Wake Lock
      }
    }
    this.syncWakeLock(this.driver.getSession());
  }

  private syncWakeLock(session: WorkoutSession): void {
    if (!this.wakeLock) {
      return;
    }
    try {
      const visible = this.lifecycle.isVisible();
      void this.wakeLock.syncWithSession(session, visible).catch(() => undefined);
    } catch {
      // Wake Lock 失败不得影响 Runtime
    }
  }
}
