import type {
  AudioContextController,
  AudioContextState,
} from '../../services/audio/AudioContextController';

type AudioContextConstructor = new () => AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
  const scope = globalThis as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  if (typeof scope.AudioContext === 'function') {
    return scope.AudioContext;
  }
  if (typeof scope.webkitAudioContext === 'function') {
    return scope.webkitAudioContext;
  }
  return null;
}

function detectAudioContextSupport(): boolean {
  return getAudioContextConstructor() !== null;
}

function createContext(): AudioContext | null {
  const Constructor = getAudioContextConstructor();
  return Constructor ? new Constructor() : null;
}

function mapContextState(state: string | undefined): AudioContextState {
  switch (state) {
    case 'running':
      return 'running';
    case 'suspended':
      return 'suspended';
    case 'interrupted':
      return 'interrupted';
    case 'closed':
      return 'closed';
    default:
      return 'uninitialized';
  }
}

export interface BrowserAudioContextOptions {
  readonly contextFactory?: () => AudioContext;
  readonly unlockTimeoutMs?: number;
}

const DEFAULT_UNLOCK_TIMEOUT_MS = 500;

/**
 * 浏览器 AudioContext 生命周期适配：延迟创建、按用户手势 unlock、状态同步。
 * 不包含静音音频保活等 Hack。
 */
export class BrowserAudioContext implements AudioContextController {
  private readonly contextFactory: (() => AudioContext) | null;
  private readonly unlockTimeoutMs: number;
  private context: AudioContext | null = null;
  private state: AudioContextState;
  private readonly listeners = new Set<(state: AudioContextState) => void>();

  constructor(options: BrowserAudioContextOptions = {}) {
    this.contextFactory = options.contextFactory ?? null;
    this.unlockTimeoutMs = options.unlockTimeoutMs ?? DEFAULT_UNLOCK_TIMEOUT_MS;
    this.state = this.isSupported() ? 'uninitialized' : 'unavailable';
  }

  isSupported(): boolean {
    return this.contextFactory !== null || detectAudioContextSupport();
  }

  getState(): AudioContextState {
    return this.state;
  }

  subscribe(listener: (state: AudioContextState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async unlock(): Promise<void> {
    if (!this.isSupported()) {
      this.setState('unavailable');
      throw new Error('AudioContext 不受支持');
    }
    if (!this.context) {
      this.context = this.createContext();
      if (!this.context) {
        this.setState('unavailable');
        throw new Error('无法创建 AudioContext');
      }
      this.context.addEventListener('statechange', this.handleStateChange);
    }
    this.handleStateChange();
    if (this.context.state !== 'running') {
      await this.resumeWithTimeout(this.context);
    }
    this.handleStateChange();
    if (this.state !== 'running') {
      throw new Error(`AudioContext 无法进入 running，当前状态 ${this.state}`);
    }
  }

  async resume(): Promise<void> {
    if (!this.context) {
      throw new Error('AudioContext 尚未创建');
    }
    if (this.context.state !== 'running') {
      await this.resumeWithTimeout(this.context);
    }
    this.handleStateChange();
  }

  async suspend(): Promise<void> {
    if (this.context && this.context.state === 'running') {
      await this.context.suspend();
    }
    this.handleStateChange();
  }

  getContext(): AudioContext | null {
    return this.context;
  }

  private async resumeWithTimeout(context: AudioContext): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) {
          return;
        }
        done = true;
        resolve();
      }, this.unlockTimeoutMs);
      context.resume().then(
        () => {
          if (done) {
            return;
          }
          done = true;
          clearTimeout(timer);
          resolve();
        },
        (error: unknown) => {
          if (done) {
            return;
          }
          done = true;
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  private createContext(): AudioContext | null {
    if (this.contextFactory) {
      return this.contextFactory();
    }
    return createContext();
  }

  private readonly handleStateChange = (): void => {
    const next = this.context
      ? mapContextState(this.context.state)
      : this.isSupported()
        ? 'uninitialized'
        : 'unavailable';
    this.setState(next);
  };

  private setState(state: AudioContextState): void {
    if (state === this.state) {
      return;
    }
    this.state = state;
    for (const listener of [...this.listeners]) {
      listener(state);
    }
  }
}
