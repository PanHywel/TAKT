import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import type { WorkoutSession } from '../../core/domain/session/WorkoutSession';
import type { WorkoutEventListener } from '../../core/events/WorkoutEventScheduler';
import type { Clock } from '../../core/timer/clock/Clock';
import type { WorkoutCommand } from '../../core/timer/commands/WorkoutCommand';
import {
  createWorkoutRuntime,
  type RuntimeCommandResult,
  type WorkoutRuntime,
} from '../../core/timer/engine/WorkoutRuntime';
import {
  createSessionSnapshot,
  type SessionSnapshot,
} from '../../core/timer/recovery/SessionSnapshot';
import type { FrameScheduler } from '../../platform/scheduling/FrameScheduler';
import type { PageLifecycle, PageLifecycleEvent } from '../../platform/visibility/PageLifecycle';
import { StorageError } from '../storage/StorageError';
import { buildStoredWorkoutSession } from '../storage/StoredWorkoutSession';
import type { StoredWorkoutSession } from '../storage/TaktDatabase';
import {
  DriverSessionConflictError,
  type SessionOwnershipRegistry,
} from './SessionOwnershipRegistry';

export type SaveReason =
  | 'start'
  | 'pause'
  | 'resume'
  | 'skip'
  | 'previous'
  | 'adjust'
  | 'progress'
  | 'cancel'
  | 'complete'
  | 'phase-transition'
  | 'periodic'
  | 'visibility-hidden'
  | 'pagehide'
  | 'visible-recovery'
  | 'manual';

export interface PersistenceErrorContext {
  readonly sessionId: string;
  readonly reason: SaveReason;
}

export type PersistOutcome =
  { readonly ok: true } | { readonly ok: false; readonly error: StorageError };

export interface PersistenceStatus {
  readonly pending: number;
  readonly lastError: StorageError | null;
}

export interface RuntimePersistenceStore {
  saveActiveSession(record: StoredWorkoutSession, snapshot: SessionSnapshot): Promise<void>;
  saveTerminalSession(record: StoredWorkoutSession): Promise<void>;
}

export interface DriverCommandResult {
  readonly result: RuntimeCommandResult;
  readonly persistence: PersistOutcome | null;
}

export type SessionStatusListener = (session: WorkoutSession) => void;
export type SessionChangeListener = (session: WorkoutSession) => void;
export type SessionRecordBuilder = (
  session: WorkoutSession,
  protocol: WorkoutProtocol,
  nowWallMs: number,
) => StoredWorkoutSession;

export interface WorkoutRuntimeDriver {
  getRuntime(): WorkoutRuntime;
  getSession(): WorkoutSession;
  isStarted(): boolean;
  start(): void;
  stop(): void;
  dispatch(command: WorkoutCommand): RuntimeCommandResult;
  dispatchAndPersist(command: WorkoutCommand): Promise<DriverCommandResult>;
  saveNow(reason?: SaveReason): Promise<PersistOutcome>;
  flushPersistence(): Promise<void>;
  getPersistenceStatus(): PersistenceStatus;
  handleLifecycleEvent(event: PageLifecycleEvent): void;
  addSessionStatusListener(listener: SessionStatusListener): () => void;
  addSessionChangeListener(listener: SessionChangeListener): () => void;
}

export interface WorkoutRuntimeDriverOptions {
  readonly runtime: WorkoutRuntime;
  readonly protocol: WorkoutProtocol;
  readonly clock: Clock;
  readonly storage: RuntimePersistenceStore;
  readonly lifecycle: PageLifecycle;
  readonly frameScheduler: FrameScheduler;
  readonly ownership: SessionOwnershipRegistry;
  readonly onEvent?: WorkoutEventListener;
  readonly onPersistenceError?: (error: StorageError, context: PersistenceErrorContext) => void;
  readonly snapshotIntervalMs?: number;
  /** 默认 true：Driver 自行订阅 PageLifecycle；由 PlatformCoordinator 协调时设为 false。 */
  readonly manageLifecycle?: boolean;
  /** 自定义 Session 持久化记录构造（例如附加 planName / summary）。 */
  readonly buildSessionRecord?: SessionRecordBuilder;
}

export interface CreateWorkoutRuntimeDriverOptions {
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly protocol: WorkoutProtocol;
  readonly clock: Clock;
  readonly storage: RuntimePersistenceStore;
  readonly lifecycle: PageLifecycle;
  readonly frameScheduler: FrameScheduler;
  readonly ownership: SessionOwnershipRegistry;
  readonly onEvent?: WorkoutEventListener;
  readonly onPersistenceError?: (error: StorageError, context: PersistenceErrorContext) => void;
  readonly snapshotIntervalMs?: number;
  readonly eventStalenessToleranceMs?: number;
  readonly manageLifecycle?: boolean;
  readonly buildSessionRecord?: SessionRecordBuilder;
}

export const DEFAULT_PERIODIC_SNAPSHOT_INTERVAL_MS = 4_000;

export function createWorkoutRuntimeDriver(
  options: CreateWorkoutRuntimeDriverOptions,
): WorkoutRuntimeDriver {
  const runtime = createWorkoutRuntime({
    sessionId: options.sessionId,
    workoutPlanId: options.workoutPlanId,
    protocol: options.protocol,
    clock: options.clock,
    ...(options.eventStalenessToleranceMs !== undefined
      ? { eventStalenessToleranceMs: options.eventStalenessToleranceMs }
      : {}),
  });
  return createWorkoutRuntimeDriverForRuntime({
    runtime,
    protocol: options.protocol,
    clock: options.clock,
    storage: options.storage,
    lifecycle: options.lifecycle,
    frameScheduler: options.frameScheduler,
    ownership: options.ownership,
    ...(options.onEvent ? { onEvent: options.onEvent } : {}),
    ...(options.onPersistenceError ? { onPersistenceError: options.onPersistenceError } : {}),
    ...(options.snapshotIntervalMs !== undefined
      ? { snapshotIntervalMs: options.snapshotIntervalMs }
      : {}),
    ...(options.manageLifecycle !== undefined ? { manageLifecycle: options.manageLifecycle } : {}),
    ...(options.buildSessionRecord ? { buildSessionRecord: options.buildSessionRecord } : {}),
  });
}

export function createWorkoutRuntimeDriverForRuntime(
  options: WorkoutRuntimeDriverOptions,
): WorkoutRuntimeDriver {
  return new WorkoutRuntimeDriverImpl(options);
}

class WorkoutRuntimeDriverImpl implements WorkoutRuntimeDriver {
  private readonly runtime: WorkoutRuntime;
  private readonly protocol: WorkoutProtocol;
  private readonly clock: Clock;
  private readonly storage: RuntimePersistenceStore;
  private readonly lifecycle: PageLifecycle;
  private readonly frameScheduler: FrameScheduler;
  private readonly ownership: SessionOwnershipRegistry;
  private readonly onEvent: WorkoutEventListener | undefined;
  private readonly onPersistenceError:
    ((error: StorageError, context: PersistenceErrorContext) => void) | undefined;
  private readonly snapshotIntervalMs: number;
  private readonly sessionId: string;
  private readonly manageLifecycle: boolean;
  private readonly buildRecord: SessionRecordBuilder;
  private readonly statusListeners = new Set<SessionStatusListener>();
  private readonly sessionListeners = new Set<SessionChangeListener>();

  private started = false;
  private ownershipToken: symbol | null = null;
  private frameHandle: number | null = null;
  private lifecycleUnsubscribe: (() => void) | null = null;
  private eventUnsubscribe: (() => void) | null = null;
  private persistenceTail: Promise<void> = Promise.resolve();
  private pendingSaveCount = 0;
  private lastPersistenceError: StorageError | null = null;
  private lastPeriodicSaveMonotonicMs = 0;

  constructor(options: WorkoutRuntimeDriverOptions) {
    this.runtime = options.runtime;
    this.protocol = options.protocol;
    this.clock = options.clock;
    this.storage = options.storage;
    this.lifecycle = options.lifecycle;
    this.frameScheduler = options.frameScheduler;
    this.ownership = options.ownership;
    this.onEvent = options.onEvent;
    this.onPersistenceError = options.onPersistenceError;
    const interval = options.snapshotIntervalMs ?? DEFAULT_PERIODIC_SNAPSHOT_INTERVAL_MS;
    if (!Number.isSafeInteger(interval) || interval <= 0) {
      throw new RangeError('snapshotIntervalMs 必须是正整数');
    }
    this.snapshotIntervalMs = interval;
    this.sessionId = this.runtime.getSession().sessionId;
    this.manageLifecycle = options.manageLifecycle ?? true;
    this.buildRecord = options.buildSessionRecord ?? buildStoredWorkoutSession;
  }

  getRuntime(): WorkoutRuntime {
    return this.runtime;
  }

  getSession(): WorkoutSession {
    return this.runtime.getSession();
  }

  isStarted(): boolean {
    return this.started;
  }

  start(): void {
    if (this.started) {
      return;
    }
    const token = this.ownership.tryAcquire(this.sessionId);
    if (!token) {
      throw new DriverSessionConflictError(this.sessionId);
    }
    this.ownershipToken = token;
    this.started = true;
    this.subscribeEvents();
    if (this.manageLifecycle) {
      this.lifecycleUnsubscribe = this.lifecycle.subscribe((event) => {
        this.handleLifecycleEvent(event);
      });
    }
    this.lastPeriodicSaveMonotonicMs = this.readMonotonicNow();
    try {
      this.recomputeAndPersistBestEffort('visible-recovery');
    } catch (error) {
      this.stop();
      throw error;
    }
    this.scheduleFrame();
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    this.cancelFrame();
    if (this.lifecycleUnsubscribe) {
      this.lifecycleUnsubscribe();
      this.lifecycleUnsubscribe = null;
    }
    if (this.eventUnsubscribe) {
      this.eventUnsubscribe();
      this.eventUnsubscribe = null;
    }
    if (this.ownershipToken !== null) {
      this.ownership.release(this.sessionId, this.ownershipToken);
      this.ownershipToken = null;
    }
    this.started = false;
  }

  dispatch(command: WorkoutCommand): RuntimeCommandResult {
    const executed = this.executeCommand(command);
    return executed.result;
  }

  async dispatchAndPersist(command: WorkoutCommand): Promise<DriverCommandResult> {
    const executed = this.executeCommand(command);
    const persistence = executed.savePromise ? await executed.savePromise : null;
    return { result: executed.result, persistence };
  }

  async saveNow(reason: SaveReason = 'manual'): Promise<PersistOutcome> {
    const before = this.runtime.getSession();
    if (before.status === 'running') {
      const after = this.runtime.update();
      this.notifySessionChanged(before, after);
    }
    const session = this.runtime.getSession();
    const effectiveReason: SaveReason =
      session.status === 'complete'
        ? 'complete'
        : session.status === 'cancelled'
          ? 'cancel'
          : reason;
    const savePromise = this.queueCurrentSnapshotSave(effectiveReason);
    return savePromise ?? { ok: true };
  }

  async flushPersistence(): Promise<void> {
    await this.persistenceTail;
  }

  getPersistenceStatus(): PersistenceStatus {
    return { pending: this.pendingSaveCount, lastError: this.lastPersistenceError };
  }

  addSessionStatusListener(listener: SessionStatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  addSessionChangeListener(listener: SessionChangeListener): () => void {
    this.sessionListeners.add(listener);
    return () => {
      this.sessionListeners.delete(listener);
    };
  }

  /** 公开生命周期处理入口；manageLifecycle=false 时由 PlatformCoordinator 调用。 */
  handleLifecycleEvent(event: PageLifecycleEvent): void {
    if (!this.started) {
      return;
    }
    if (event === 'visible' || event === 'pageshow') {
      this.cancelFrame();
      this.recomputeAndPersistBestEffort('visible-recovery');
      this.scheduleFrame();
      return;
    }
    this.cancelFrame();
    this.recomputeAndPersistBestEffort(event === 'hidden' ? 'visibility-hidden' : 'pagehide');
  }

  private executeCommand(command: WorkoutCommand): {
    result: RuntimeCommandResult;
    savePromise: Promise<PersistOutcome> | null;
  } {
    const before = this.runtime.getSession();
    const result = this.runtime.dispatch(command);
    const after = result.session;
    this.notifySessionChanged(before, after);
    let savePromise: Promise<PersistOutcome> | null = null;
    if (result.ok || after !== before) {
      const reason = this.saveReasonForCommand(command, result.ok);
      savePromise = this.queueCurrentSnapshotSave(reason);
    }
    this.updateFrameLoop();
    return { result, savePromise };
  }

  private saveReasonForCommand(command: WorkoutCommand, ok: boolean): SaveReason {
    const session = this.runtime.getSession();
    if (session.status === 'complete') {
      return 'complete';
    }
    if (session.status === 'cancelled') {
      return 'cancel';
    }
    if (!ok) {
      return 'phase-transition';
    }
    switch (command.type) {
      case 'START':
        return 'start';
      case 'PAUSE':
        return 'pause';
      case 'RESUME':
        return 'resume';
      case 'SKIP':
        return 'skip';
      case 'PREVIOUS':
        return 'previous';
      case 'ADJUST_TIME':
        return 'adjust';
      case 'CANCEL':
        return 'cancel';
      case 'RECORD_AMRAP_ROUND':
      case 'UPDATE_AMRAP_EXERCISE_PROGRESS':
        return 'progress';
    }
  }

  private updateFrameLoop(): void {
    if (this.runtime.getSession().status === 'running') {
      if (this.started && this.lifecycle.isVisible()) {
        this.scheduleFrame();
      }
    } else {
      this.cancelFrame();
    }
  }

  private scheduleFrame(): void {
    if (!this.started || this.frameHandle !== null || !this.lifecycle.isVisible()) {
      return;
    }
    if (this.runtime.getSession().status !== 'running') {
      return;
    }
    this.frameHandle = this.frameScheduler.requestFrame(() => {
      this.frameHandle = null;
      this.onFrame();
    });
  }

  private cancelFrame(): void {
    if (this.frameHandle !== null) {
      this.frameScheduler.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }
  }

  private onFrame(): void {
    if (!this.started || !this.lifecycle.isVisible()) {
      return;
    }
    const before = this.runtime.getSession();
    const after = this.runtime.update();
    this.notifySessionChanged(before, after);
    this.persistOnTransition(before, after);
    if (after.status !== 'running') {
      return;
    }
    if (this.isPeriodicSaveDue()) {
      void this.queueCurrentSnapshotSave('periodic');
    }
    this.scheduleFrame();
  }

  private persistOnTransition(before: WorkoutSession, after: WorkoutSession): void {
    if (before.status === after.status && before.segmentIndex === after.segmentIndex) {
      return;
    }
    const reason: SaveReason =
      after.status === 'complete'
        ? 'complete'
        : after.status === 'cancelled'
          ? 'cancel'
          : 'phase-transition';
    void this.queueCurrentSnapshotSave(reason);
  }

  /**
   * 页面恢复/隐藏时的立即重算与尽力保存：
   * 这里只入队，不等待异步保存完成，避免阻塞页面生命周期事件。
   */
  private recomputeAndPersistBestEffort(reason: SaveReason): void {
    const before = this.runtime.getSession();
    if (before.status === 'running') {
      const after = this.runtime.update();
      this.notifySessionChanged(before, after);
    }
    const session = this.runtime.getSession();
    if (session.status === 'idle') {
      return;
    }
    const effectiveReason: SaveReason =
      session.status === 'complete'
        ? 'complete'
        : session.status === 'cancelled'
          ? 'cancel'
          : reason;
    void this.queueCurrentSnapshotSave(effectiveReason);
  }

  private isPeriodicSaveDue(): boolean {
    return this.readMonotonicNow() - this.lastPeriodicSaveMonotonicMs >= this.snapshotIntervalMs;
  }

  /**
   * 捕获当前状态并加入单 Session 串行保存队列。
   * 每个任务在入队时捕获当时的快照/记录，队列严格按入队顺序执行，避免旧快照覆盖新快照。
   */
  private queueCurrentSnapshotSave(reason: SaveReason): Promise<PersistOutcome> | null {
    const session = this.runtime.getSession();
    if (session.status === 'idle') {
      return null;
    }
    const wallNowMs = this.readWallNowMs();
    const record = this.buildRecord(session, this.protocol, wallNowMs);
    let task: () => Promise<void>;
    if (session.status === 'running' || session.status === 'paused') {
      const snapshot = createSessionSnapshot(session, this.protocol, wallNowMs);
      if (!snapshot) {
        task = () => Promise.reject(new Error('无法为活动 Session 创建快照'));
      } else {
        task = () => this.storage.saveActiveSession(record, snapshot);
      }
    } else {
      task = () => this.storage.saveTerminalSession(record);
    }
    this.lastPeriodicSaveMonotonicMs = this.readMonotonicNow();
    return this.enqueueSave(reason, task);
  }

  private enqueueSave(reason: SaveReason, task: () => Promise<void>): Promise<PersistOutcome> {
    this.pendingSaveCount += 1;
    const operation = `save:${reason}`;
    const run = this.persistenceTail.then(async (): Promise<PersistOutcome> => {
      try {
        await task();
        this.lastPersistenceError = null;
        return { ok: true };
      } catch (error) {
        const storageError =
          error instanceof StorageError
            ? error
            : new StorageError(
                operation,
                error instanceof Error ? error.message : String(error),
                error,
              );
        this.lastPersistenceError = storageError;
        try {
          this.onPersistenceError?.(storageError, { sessionId: this.sessionId, reason });
        } catch {
          // 上层错误回调失败不得影响后续保存或计时
        }
        return { ok: false, error: storageError };
      } finally {
        this.pendingSaveCount -= 1;
      }
    });
    this.persistenceTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private notifySessionChanged(before: WorkoutSession, after: WorkoutSession): void {
    if (before === after) {
      return;
    }
    for (const listener of [...this.sessionListeners]) {
      try {
        listener(after);
      } catch {
        // Session 更新监听器失败不得影响 Runtime 或 Driver
      }
    }
    if (before.status !== after.status) {
      for (const listener of [...this.statusListeners]) {
        try {
          listener(after);
        } catch {
          // 状态监听器失败不得影响 Runtime 或 Driver
        }
      }
    }
  }

  private subscribeEvents(): void {
    if (this.eventUnsubscribe || !this.onEvent) {
      return;
    }
    this.eventUnsubscribe = this.runtime.addEventListener(this.onEvent);
  }

  private readMonotonicNow(): number {
    const value = this.clock.monotonicNow();
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }

  private readWallNowMs(): number {
    const value = this.clock.wallNow();
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  }
}
