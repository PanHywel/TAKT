export class DriverSessionConflictError extends Error {
  readonly sessionId: string;

  constructor(sessionId: string) {
    super(`Session ${sessionId} 已由另一个 Runtime Driver 驱动`);
    this.name = 'DriverSessionConflictError';
    this.sessionId = sessionId;
  }
}

/**
 * 驱动所有权注册表：确保同一 Session 同时只有一个活动 Driver。
 * 由上层显式创建并注入，不使用全局单例 Runtime。
 */
export class SessionOwnershipRegistry {
  private readonly owners = new Map<string, symbol>();

  tryAcquire(sessionId: string): symbol | null {
    if (this.owners.has(sessionId)) {
      return null;
    }
    const token = Symbol(sessionId);
    this.owners.set(sessionId, token);
    return token;
  }

  release(sessionId: string, token: symbol): void {
    if (this.owners.get(sessionId) === token) {
      this.owners.delete(sessionId);
    }
  }

  isOwned(sessionId: string): boolean {
    return this.owners.has(sessionId);
  }
}
