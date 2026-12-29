import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { buildWorkoutSummary, type WorkoutSummary } from '../../core/domain/session/WorkoutSummary';
import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import type { Clock } from '../../core/timer/clock/Clock';
import type { WorkoutCommand } from '../../core/timer/commands/WorkoutCommand';
import type { RuntimeCommandResult } from '../../core/timer/engine/WorkoutRuntime';
import { DEFAULT_SNAPSHOT_MAX_AGE_MS } from '../../core/timer/recovery/SessionSnapshot';
import type { FrameScheduler } from '../../platform/scheduling/FrameScheduler';
import type { PageLifecycle } from '../../platform/visibility/PageLifecycle';
import { PlatformCoordinator } from '../../platform/visibility/PlatformCoordinator';
import type { MediaSessionAdapter } from '../../platform/media-session/MediaSessionAdapter';
import { MediaSessionController } from '../../platform/media-session/MediaSessionController';
import type { ScreenWakeLockController } from '../../platform/wake-lock/ScreenWakeLockController';
import { ObservableStore } from '../../shared/observableStore';
import type { AudioEngine } from '../../services/audio/AudioEngine';
import type { PwaUpdateManager } from '../../services/pwa/PwaUpdateManager';
import {
  createWorkoutRuntimeDriver,
  type WorkoutRuntimeDriver,
} from '../../services/runtime/WorkoutRuntimeDriver';
import { recoverWorkoutRuntimeDriver } from '../../services/runtime/recoverWorkoutRuntimeDriver';
import type { SessionOwnershipRegistry } from '../../services/runtime/SessionOwnershipRegistry';
import { buildStoredWorkoutSession } from '../../services/storage/StoredWorkoutSession';
import type { StoredWorkoutSession } from '../../services/storage/TaktDatabase';
import type { TaktStorage } from '../../services/storage/TaktStorage';

export interface WorkoutContext {
  readonly planId: string;
  readonly planName: string;
  readonly protocol: WorkoutProtocol;
}

export interface RestorableSessionInfo {
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly protocolKind: WorkoutProtocol['kind'];
  readonly savedAtWallMs: number;
  readonly snapshotStatus: 'running' | 'paused';
}

export type ActiveWorkoutSnapshot =
  | { readonly status: 'idle' }
  | { readonly status: 'restorable'; readonly info: RestorableSessionInfo }
  | {
      readonly status: 'active';
      readonly session: WorkoutSession;
      readonly context: WorkoutContext;
      readonly muted: boolean;
    }
  | {
      readonly status: 'summary';
      readonly summary: WorkoutSummary;
      readonly context: WorkoutContext;
    };

export interface ActiveWorkoutServiceOptions {
  readonly storage: TaktStorage;
  readonly clock: Clock;
  readonly lifecycle: PageLifecycle;
  readonly frameScheduler: FrameScheduler;
  readonly ownership: SessionOwnershipRegistry;
  readonly audioEngine: AudioEngine;
  readonly wakeLock: ScreenWakeLockController;
  readonly mediaSessionAdapter: MediaSessionAdapter;
  readonly pwaManager?: PwaUpdateManager;
  readonly snapshotIntervalMs?: number;
  readonly onError?: (message: string, error?: unknown) => void;
}

/**
 * 应用级训练会话协调服务：
 * 持有唯一有效 Driver，组合生命周期、常亮、音频、媒体控制、PWA 更新与恢复。
 */
export class ActiveWorkoutService {
  private readonly storage: TaktStorage;
  private readonly clock: Clock;
  private readonly lifecycle: PageLifecycle;
  private readonly frameScheduler: FrameScheduler;
  private readonly ownership: SessionOwnershipRegistry;
  private readonly audioEngine: AudioEngine;
  private readonly wakeLock: ScreenWakeLockController;
  private readonly mediaSessionAdapter: MediaSessionAdapter;
  private readonly pwaManager: PwaUpdateManager | undefined;
  private readonly snapshotIntervalMs: number | undefined;
  private readonly onError: ((message: string, error?: unknown) => void) | undefined;
  private readonly store = new ObservableStore<ActiveWorkoutSnapshot>({ status: 'idle' });

  private driver: WorkoutRuntimeDriver | null = null;
  private context: WorkoutContext | null = null;
  private coordinator: PlatformCoordinator | null = null;
  private mediaSession: MediaSessionController | null = null;
  private audioDetach: (() => void) | null = null;
  private sessionUnsub: (() => void) | null = null;
  private terminalSessionId: string | null = null;
  private terminalSummaryCache: {
    readonly sessionId: string;
    readonly summary: WorkoutSummary;
  } | null = null;
  private sessionCounter = 0;

  constructor(options: ActiveWorkoutServiceOptions) {
    this.storage = options.storage;
    this.clock = options.clock;
    this.lifecycle = options.lifecycle;
    this.frameScheduler = options.frameScheduler;
    this.ownership = options.ownership;
    this.audioEngine = options.audioEngine;
    this.wakeLock = options.wakeLock;
    this.mediaSessionAdapter = options.mediaSessionAdapter;
    this.pwaManager = options.pwaManager;
    this.snapshotIntervalMs = options.snapshotIntervalMs;
    this.onError = options.onError;
  }

  getSnapshot(): ActiveWorkoutSnapshot {
    return this.store.getSnapshot();
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  getActiveDriver(): WorkoutRuntimeDriver | null {
    return this.driver;
  }

  async checkRecoverableSession(): Promise<void> {
    if (this.driver !== null || this.store.getSnapshot().status === 'summary') {
      return;
    }
    try {
      const loaded = await this.storage.loadLatestSessionSnapshot();
      if (loaded.status === 'none') {
        this.store.setState({ status: 'idle' });
        return;
      }
      if (loaded.status === 'corrupt') {
        this.report('发现损坏的训练快照，已忽略');
        try {
          await this.storage.deleteSessionSnapshot(loaded.sessionId);
        } catch {
          // 清理失败不影响启动
        }
        this.store.setState({ status: 'idle' });
        return;
      }
      const snapshot = loaded.snapshot;
      const nowWall = Math.floor(Math.max(0, this.clock.wallNow()));
      if (nowWall - snapshot.savedAtWallMs > DEFAULT_SNAPSHOT_MAX_AGE_MS) {
        try {
          await this.storage.deleteSessionSnapshot(snapshot.sessionId);
        } catch {
          // 清理失败不影响启动
        }
        this.report('上一次训练快照已过期，已清理');
        this.store.setState({ status: 'idle' });
        return;
      }
      this.store.setState({
        status: 'restorable',
        info: {
          sessionId: snapshot.sessionId,
          workoutPlanId: snapshot.workoutPlanId,
          protocolKind: snapshot.protocol.kind,
          savedAtWallMs: snapshot.savedAtWallMs,
          snapshotStatus: snapshot.status,
        },
      });
    } catch (error) {
      this.report('读取训练快照失败', error);
      this.store.setState({ status: 'idle' });
    }
  }

  async discardRecoverableSession(): Promise<void> {
    const state = this.store.getSnapshot();
    if (state.status !== 'restorable') {
      return;
    }
    const nowWall = Math.floor(Math.max(0, this.clock.wallNow()));
    try {
      const record = await this.storage.getSessionRecord(state.info.sessionId);
      if (record && (record.status === 'running' || record.status === 'paused')) {
        await this.storage.saveTerminalSession({
          ...record,
          status: 'cancelled',
          endedAtWallMs: nowWall,
          updatedAtWallMs: nowWall,
        });
      } else {
        await this.storage.deleteSessionSnapshot(state.info.sessionId);
      }
    } catch (error) {
      this.report('放弃恢复训练时清理快照失败', error);
    }
    this.store.setState({ status: 'idle' });
  }

  async startWorkout(input: WorkoutContext): Promise<RuntimeCommandResult | null> {
    this.releaseActiveResources();
    this.audioEngine.resetSession();
    this.audioEngine.setMuted(false);
    // 必须在同一用户手势调用栈中同步发起解锁，并等待其完成后再派发 START 事件，
    // 否则 AudioContext 尚未 running 时首个提示音会被丢弃。
    await this.audioEngine.unlock();

    this.sessionCounter += 1;
    const sessionId = `workout-${Math.floor(Math.max(0, this.clock.wallNow()))}-${this.sessionCounter}-${Math.random()
      .toString(36)
      .slice(2, 7)}`;
    const driver = createWorkoutRuntimeDriver({
      sessionId,
      workoutPlanId: input.planId,
      protocol: input.protocol,
      clock: this.clock,
      storage: this.storage,
      lifecycle: this.lifecycle,
      frameScheduler: this.frameScheduler,
      ownership: this.ownership,
      manageLifecycle: false,
      ...(this.snapshotIntervalMs !== undefined
        ? { snapshotIntervalMs: this.snapshotIntervalMs }
        : {}),
      buildSessionRecord: (session, protocol, wallNowMs) =>
        this.buildSessionRecordForContext(session, protocol, wallNowMs),
      onPersistenceError: (error) => {
        this.report('训练进度保存失败，计时仍在继续', error);
      },
    });
    this.driver = driver;
    this.context = input;
    this.composeSession(driver, input);
    driver.start();
    const result = driver.dispatch({ type: 'START' });
    if (!result.ok) {
      this.report('无法开始训练');
      this.releaseActiveResources();
      this.store.setState({ status: 'idle' });
      return result;
    }
    return result;
  }

  async resumeWorkout(): Promise<boolean> {
    if (this.driver !== null) {
      return false;
    }
    await this.audioEngine.unlock();
    const result = await recoverWorkoutRuntimeDriver({
      storage: this.storage,
      ownership: this.ownership,
      clock: this.clock,
      lifecycle: this.lifecycle,
      frameScheduler: this.frameScheduler,
      manageLifecycle: false,
      autoStart: false,
      ...(this.snapshotIntervalMs !== undefined
        ? { snapshotIntervalMs: this.snapshotIntervalMs }
        : {}),
      buildSessionRecord: (session, protocol, wallNowMs) =>
        this.buildSessionRecordForContext(session, protocol, wallNowMs),
      onPersistenceError: (error) => {
        this.report('训练进度保存失败，计时仍在继续', error);
      },
    });

    if (result.status === 'none') {
      this.store.setState({ status: 'idle' });
      return false;
    }
    if (result.status === 'corrupt') {
      this.report('训练快照损坏，无法恢复');
      this.store.setState({ status: 'idle' });
      return false;
    }
    if (result.status === 'expired') {
      this.report('训练快照已过期，无法恢复');
      this.store.setState({ status: 'idle' });
      return false;
    }
    if (result.status === 'storage-error' || result.status === 'failed') {
      this.report(
        result.status === 'failed' && result.reason === 'DRIVER_CONFLICT'
          ? '已有正在运行的训练会话'
          : '恢复训练失败',
        result.status === 'storage-error' ? result.error : result.errors,
      );
      this.store.setState({ status: 'idle' });
      return false;
    }

    const driver = result.driver;
    const session = driver.getSession();
    let planName = '恢复的训练';
    try {
      const plan = await this.storage.getPlan(session.workoutPlanId);
      if (plan) {
        planName = plan.name;
      }
    } catch {
      // 读取计划失败时使用通用名称，不影响基于快照协议恢复
    }
    const context: WorkoutContext = {
      planId: session.workoutPlanId,
      planName,
      protocol: result.protocol,
    };
    this.driver = driver;
    this.context = context;
    this.composeSession(driver, context);
    driver.start();
    this.publishSession(driver.getSession());
    return true;
  }

  dispatch(command: WorkoutCommand): RuntimeCommandResult | null {
    if (!this.driver) {
      return null;
    }
    return this.driver.dispatch(command);
  }

  setMuted(muted: boolean): void {
    this.audioEngine.setMuted(muted);
    const state = this.store.getSnapshot();
    if (state.status === 'active') {
      this.store.setState({ ...state, muted: this.audioEngine.isMuted() });
    }
  }

  dismissSummary(): void {
    this.releaseActiveResources();
    this.store.setState({ status: 'idle' });
  }

  releaseActiveResources(): void {
    if (this.sessionUnsub) {
      this.sessionUnsub();
      this.sessionUnsub = null;
    }
    if (this.audioDetach) {
      this.audioDetach();
      this.audioDetach = null;
    }
    if (this.coordinator) {
      this.coordinator.stop();
      this.coordinator = null;
    }
    if (this.mediaSession) {
      this.mediaSession.stop();
      this.mediaSession = null;
    }
    this.pwaManager?.attachDriver(undefined);
    if (this.driver) {
      this.driver.stop();
      this.driver = null;
    }
    this.audioEngine.cancelAll();
    this.audioEngine.resetSession();
    this.audioEngine.setMuted(false);
    this.context = null;
    this.terminalSessionId = null;
    this.terminalSummaryCache = null;
  }

  private buildSessionRecordForContext(
    session: WorkoutSession,
    protocol: WorkoutContext['protocol'],
    nowWallMs: number,
  ): StoredWorkoutSession {
    const context = this.context;
    const planName = context?.planName ?? '训练记录';
    const isTerminal = session.status === 'complete' || session.status === 'cancelled';
    const cached =
      isTerminal && this.terminalSummaryCache?.sessionId === session.sessionId
        ? this.terminalSummaryCache.summary
        : null;
    const summary = isTerminal
      ? (cached ??
        buildWorkoutSummary({
          session,
          protocol,
          planName,
          endedAtWallMs: Math.floor(nowWallMs),
        }))
      : null;
    return buildStoredWorkoutSession(session, protocol, nowWallMs, { planName, summary });
  }

  private composeSession(driver: WorkoutRuntimeDriver, context: WorkoutContext): void {
    this.sessionUnsub = driver.addSessionChangeListener((session) => {
      this.publishSession(session);
    });
    this.audioDetach = this.audioEngine.attach(driver.getRuntime());

    const mediaSession = new MediaSessionController({
      adapter: this.mediaSessionAdapter,
      driver,
      metadata: { title: context.planName, artist: 'TAKT' },
      onError: (error) => this.report('系统媒体控制不可用', error),
    });
    this.mediaSession = mediaSession;
    mediaSession.start();

    const coordinator = new PlatformCoordinator({
      lifecycle: this.lifecycle,
      driver,
      audioEngine: this.audioEngine,
      wakeLock: this.wakeLock,
    });
    this.coordinator = coordinator;
    coordinator.start();
    this.pwaManager?.attachDriver(driver);
  }

  private publishSession(session: WorkoutSession): void {
    const context = this.context;
    if (!context) {
      return;
    }
    if (session.status === 'complete' || session.status === 'cancelled') {
      if (this.terminalSessionId === session.sessionId) {
        return;
      }
      this.terminalSessionId = session.sessionId;
      const endedAtWallMs = Math.floor(Math.max(0, this.clock.wallNow()));
      const summary = buildWorkoutSummary({
        session,
        protocol: context.protocol,
        planName: context.planName,
        endedAtWallMs,
      });
      this.terminalSummaryCache = { sessionId: session.sessionId, summary };
      this.audioEngine.cancelAll();
      this.store.setState({ status: 'summary', summary, context });
      return;
    }
    if (session.status === 'running' || session.status === 'paused') {
      this.store.setState({
        status: 'active',
        session,
        context,
        muted: this.audioEngine.isMuted(),
      });
    }
  }

  private report(message: string, error?: unknown): void {
    try {
      this.onError?.(message, error);
    } catch {
      // 错误回调失败不得影响训练服务
    }
  }
}
