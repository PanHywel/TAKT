import type { WorkoutEvent } from './WorkoutEvent';

export type WorkoutEventListener = (event: WorkoutEvent) => void;

/**
 * 事件去重与监听器派发。
 * 处理过的逻辑事件 ID 会一直保留（包括因过期被抑制的事件），保证同一事件只处理一次。
 * 监听器异常被隔离，不影响训练计时。
 */
export class WorkoutEventScheduler {
  private readonly processedIds: Set<string>;
  private readonly listeners = new Set<WorkoutEventListener>();

  constructor(initialProcessedEventIds: readonly string[] = []) {
    this.processedIds = new Set(initialProcessedEventIds);
  }

  addEventListener(listener: WorkoutEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  hasProcessed(eventId: string): boolean {
    return this.processedIds.has(eventId);
  }

  /** 首次接受事件返回 true；重复事件返回 false。 */
  accept(event: WorkoutEvent): boolean {
    if (this.processedIds.has(event.id)) {
      return false;
    }
    this.processedIds.add(event.id);
    return true;
  }

  markProcessed(eventId: string): void {
    this.processedIds.add(eventId);
  }

  removeProcessed(eventIds: readonly string[]): void {
    for (const eventId of eventIds) {
      this.processedIds.delete(eventId);
    }
  }

  getProcessedEventIds(): readonly string[] {
    return [...this.processedIds];
  }

  dispatch(events: readonly WorkoutEvent[]): void {
    for (const event of events) {
      const listeners = [...this.listeners];
      for (const listener of listeners) {
        try {
          listener(event);
        } catch {
          // 事件调度/监听器失败不得影响计时
        }
      }
    }
  }
}
