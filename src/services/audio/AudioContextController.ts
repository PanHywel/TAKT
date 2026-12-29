export type AudioContextState =
  'unavailable' | 'uninitialized' | 'suspended' | 'running' | 'interrupted' | 'closed';

/**
 * AudioContext 生命周期抽象。
 * 浏览器实现位于 platform/audio；测试使用 Fake 实现。
 */
export interface AudioContextController {
  getState(): AudioContextState;
  isSupported(): boolean;
  subscribe(listener: (state: AudioContextState) => void): () => void;
  /** 在用户手势中调用：创建并 resume AudioContext。 */
  unlock(): Promise<void>;
  resume(): Promise<void>;
  suspend(): Promise<void>;
}
