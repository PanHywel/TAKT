import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import { PlatformError } from '../../platform/capabilities/PlatformError';

export interface PwaRegistrationCallbacks {
  readonly onNeedRefresh: () => void;
  readonly onOfflineReady: () => void;
  readonly onRegisterError: (error: Error) => void;
}

export interface PwaAdapter {
  isSupported(): boolean;
  start(callbacks: PwaRegistrationCallbacks): () => void;
  updateNow(): Promise<void>;
}

export interface PwaSessionSource {
  getSession(): WorkoutSession;
  addSessionStatusListener(listener: (session: WorkoutSession) => void): () => void;
}

export interface PwaUpdateState {
  readonly supported: boolean;
  readonly updateAvailable: boolean;
  readonly offlineReady: boolean;
  readonly deferredByActiveWorkout: boolean;
}

export interface PwaUpdateManagerOptions {
  readonly adapter: PwaAdapter;
  readonly driver?: PwaSessionSource;
  readonly onUpdateAvailable?: (deferred: boolean) => void;
  readonly onUpdateReadyAfterWorkout?: () => void;
  readonly onOfflineReady?: () => void;
  readonly onError?: (error: PlatformError) => void;
}

/**
 * PWA 更新协调：
 * - 新版本 Service Worker 进入 waiting 时不自动激活；
 * - 训练 running/paused 期间延迟激活，训练结束（complete/cancelled/idle）后提示用户更新；
 * - 由上层在合适时机调用 applyUpdate()。
 */
export class PwaUpdateManager {
  private readonly adapter: PwaAdapter;
  private driver: PwaSessionSource | undefined;
  private readonly onUpdateAvailable: ((deferred: boolean) => void) | undefined;
  private readonly onUpdateReadyAfterWorkout: (() => void) | undefined;
  private readonly onOfflineReady: (() => void) | undefined;
  private readonly onError: ((error: PlatformError) => void) | undefined;

  private supported: boolean;
  private updateAvailable = false;
  private offlineReady = false;
  private deferredByActiveWorkout = false;
  private started = false;
  private adapterUnsubscribe: (() => void) | null = null;
  private statusUnsubscribe: (() => void) | null = null;

  constructor(options: PwaUpdateManagerOptions) {
    this.adapter = options.adapter;
    this.driver = options.driver;
    this.onUpdateAvailable = options.onUpdateAvailable;
    this.onUpdateReadyAfterWorkout = options.onUpdateReadyAfterWorkout;
    this.onOfflineReady = options.onOfflineReady;
    this.onError = options.onError;
    this.supported = options.adapter.isSupported();
  }

  getState(): PwaUpdateState {
    return {
      supported: this.supported,
      updateAvailable: this.updateAvailable,
      offlineReady: this.offlineReady,
      deferredByActiveWorkout: this.deferredByActiveWorkout,
    };
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.supported = this.adapter.isSupported();
    if (!this.supported) {
      return;
    }
    if (this.driver) {
      this.statusUnsubscribe = this.driver.addSessionStatusListener(() => {
        this.handleSessionStatus();
      });
    }
    this.adapterUnsubscribe = this.adapter.start({
      onNeedRefresh: () => {
        this.handleNeedRefresh();
      },
      onOfflineReady: () => {
        this.handleOfflineReady();
      },
      onRegisterError: (error) => {
        this.report(new PlatformError('PWA_REGISTER_FAILED', error.message, error));
      },
    });
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    if (this.adapterUnsubscribe) {
      this.adapterUnsubscribe();
      this.adapterUnsubscribe = null;
    }
    this.detachDriver();
    this.started = false;
  }

  /** 允许在应用启动后再接入 Runtime Driver，用于训练期间延迟更新。 */
  attachDriver(driver: PwaSessionSource | undefined): void {
    this.detachDriver();
    this.driver = driver;
    if (!driver || !this.started || !this.supported) {
      return;
    }
    this.statusUnsubscribe = driver.addSessionStatusListener(() => {
      this.handleSessionStatus();
    });
    if (this.updateAvailable && this.isWorkoutActive()) {
      this.deferredByActiveWorkout = true;
    }
  }

  private detachDriver(): void {
    if (this.statusUnsubscribe) {
      this.statusUnsubscribe();
      this.statusUnsubscribe = null;
    }
    this.driver = undefined;
  }

  async applyUpdate(): Promise<boolean> {
    if (!this.supported || !this.updateAvailable) {
      return false;
    }
    if (this.isWorkoutActive()) {
      this.deferredByActiveWorkout = true;
      return false;
    }
    try {
      await this.adapter.updateNow();
      this.updateAvailable = false;
      this.deferredByActiveWorkout = false;
      return true;
    } catch (error) {
      this.report(
        new PlatformError(
          'PWA_UPDATE_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
      return false;
    }
  }

  private handleNeedRefresh(): void {
    this.updateAvailable = true;
    const active = this.isWorkoutActive();
    this.deferredByActiveWorkout = active;
    try {
      this.onUpdateAvailable?.(active);
    } catch {
      // 回调失败不得影响更新状态管理
    }
  }

  private handleOfflineReady(): void {
    this.offlineReady = true;
    try {
      this.onOfflineReady?.();
    } catch {
      // 回调失败不得影响更新状态管理
    }
  }

  private handleSessionStatus(): void {
    if (!this.updateAvailable || !this.deferredByActiveWorkout) {
      return;
    }
    if (!this.isWorkoutActive()) {
      this.deferredByActiveWorkout = false;
      try {
        this.onUpdateReadyAfterWorkout?.();
      } catch {
        // 回调失败不得影响更新状态管理
      }
    }
  }

  private isWorkoutActive(): boolean {
    if (!this.driver) {
      return false;
    }
    const status = this.driver.getSession().status;
    return status === 'running' || status === 'paused';
  }

  private report(error: PlatformError): void {
    try {
      this.onError?.(error);
    } catch {
      // 错误回调失败不得影响更新状态管理
    }
  }
}
