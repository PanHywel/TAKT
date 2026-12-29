import type { SessionSnapshot } from '../core/timer/recovery/SessionSnapshot';
import type { FrameScheduler } from '../platform/scheduling/FrameScheduler';
import type { PageLifecycle, PageLifecycleEvent } from '../platform/visibility/PageLifecycle';
import type { RuntimePersistenceStore } from '../services/runtime/WorkoutRuntimeDriver';
import type { StoredWorkoutSession } from '../services/storage/TaktDatabase';

export class FakeFrameScheduler implements FrameScheduler {
  private nextHandle = 1;
  private readonly callbacks = new Map<number, (frameTimeMs: number) => void>();
  requestCount = 0;
  cancelCount = 0;

  requestFrame(callback: (frameTimeMs: number) => void): number {
    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.requestCount += 1;
    this.callbacks.set(handle, callback);
    return handle;
  }

  cancelFrame(handle: number): void {
    this.cancelCount += 1;
    this.callbacks.delete(handle);
  }

  pendingCount(): number {
    return this.callbacks.size;
  }

  runNextFrame(): boolean {
    const first = this.callbacks.entries().next();
    if (first.done) {
      return false;
    }
    const [handle, callback] = first.value;
    this.callbacks.delete(handle);
    callback(0);
    return true;
  }
}

export class FakePageLifecycle implements PageLifecycle {
  visible = true;
  private readonly listeners = new Set<(event: PageLifecycleEvent) => void>();

  isVisible(): boolean {
    return this.visible;
  }

  subscribe(listener: (event: PageLifecycleEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  listenerCount(): number {
    return this.listeners.size;
  }

  emit(event: PageLifecycleEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) {
      return;
    }
    this.visible = visible;
    this.emit(visible ? 'visible' : 'hidden');
  }

  emitPageHide(): void {
    this.emit('pagehide');
  }
}

export interface RecordedActiveSave {
  readonly record: StoredWorkoutSession;
  readonly snapshot: SessionSnapshot;
}

export class RecordingRuntimeStorage implements RuntimePersistenceStore {
  readonly activeSaves: RecordedActiveSave[] = [];
  readonly terminalSaves: StoredWorkoutSession[] = [];
  failNextActive: Error | null = null;
  failNextTerminal: Error | null = null;

  async saveActiveSession(record: StoredWorkoutSession, snapshot: SessionSnapshot): Promise<void> {
    if (this.failNextActive) {
      const error = this.failNextActive;
      this.failNextActive = null;
      throw error;
    }
    this.activeSaves.push({ record, snapshot });
  }

  async saveTerminalSession(record: StoredWorkoutSession): Promise<void> {
    if (this.failNextTerminal) {
      const error = this.failNextTerminal;
      this.failNextTerminal = null;
      throw error;
    }
    this.terminalSaves.push(record);
  }
}

export interface PendingManualSave {
  readonly kind: 'active' | 'terminal';
  readonly record: StoredWorkoutSession;
  readonly snapshot?: SessionSnapshot;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

/** 每次保存都挂起，由测试显式按顺序释放，用于验证串行保存队列。 */
export class ManualRuntimeStorage implements RuntimePersistenceStore {
  readonly pending: PendingManualSave[] = [];
  readonly completed: PendingManualSave[] = [];

  saveActiveSession(record: StoredWorkoutSession, snapshot: SessionSnapshot): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pending.push({ kind: 'active', record, snapshot, resolve, reject });
    });
  }

  saveTerminalSession(record: StoredWorkoutSession): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pending.push({ kind: 'terminal', record, resolve, reject });
    });
  }

  resolveNext(): void {
    const next = this.pending.shift();
    if (!next) {
      throw new Error('没有待处理保存');
    }
    this.completed.push(next);
    next.resolve();
  }

  rejectNext(error: Error): void {
    const next = this.pending.shift();
    if (!next) {
      throw new Error('没有待处理保存');
    }
    this.completed.push(next);
    next.reject(error);
  }
}

export async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
