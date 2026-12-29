import { ObservableStore } from '../../shared/observableStore';

export type NotificationKind = 'info' | 'success' | 'warning' | 'error';

export interface AppNotification {
  readonly id: number;
  readonly kind: NotificationKind;
  readonly message: string;
}

export class NotificationCenter {
  private nextId = 1;
  private readonly store = new ObservableStore<readonly AppNotification[]>([]);

  getSnapshot(): readonly AppNotification[] {
    return this.store.getSnapshot();
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  notify(message: string, kind: NotificationKind = 'info'): void {
    const item: AppNotification = { id: this.nextId, kind, message };
    this.nextId += 1;
    this.store.setState((previous) => [...previous.slice(-3), item]);
  }

  dismiss(id: number): void {
    this.store.setState((previous) => previous.filter((item) => item.id !== id));
  }
}
