export interface ReadableStore<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

export class ObservableStore<T> implements ReadableStore<T> {
  private state: T;
  private readonly listeners = new Set<() => void>();

  constructor(initialState: T) {
    this.state = initialState;
  }

  getSnapshot(): T {
    return this.state;
  }

  setState(next: T | ((previous: T) => T)): void {
    const value = typeof next === 'function' ? (next as (previous: T) => T)(this.state) : next;
    if (Object.is(value, this.state)) {
      return;
    }
    this.state = value;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // 订阅者异常不得破坏其他订阅者
      }
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
