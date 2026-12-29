import type {
  AudioRenderer,
  PlayToneOptions,
  TonePattern,
  TonePlayback,
} from '../../services/audio/AudioRenderer';
import type { BrowserAudioContext } from './BrowserAudioContext';

interface ActivePlayback {
  stop(): void;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function silentPlayback(): TonePlayback {
  return {
    finished: Promise.resolve(),
    stop: () => undefined,
  };
}

/** 基于 Web Audio API 的短提示音渲染器，复用 BrowserAudioContext。 */
export class BrowserAudioRenderer implements AudioRenderer {
  private readonly active = new Set<ActivePlayback>();

  constructor(private readonly audioContext: BrowserAudioContext) {}

  isAvailable(): boolean {
    return this.audioContext.isSupported();
  }

  playTone(pattern: TonePattern, options: PlayToneOptions): TonePlayback {
    const context = this.audioContext.getContext();
    if (!context || context.state !== 'running') {
      throw new Error('AudioContext 未解锁或未处于 running 状态');
    }
    if (pattern.length === 0 || options.volume <= 0) {
      return silentPlayback();
    }

    const master = context.createGain();
    master.gain.value = clamp01(options.volume);
    master.connect(context.destination);

    const oscillators: OscillatorNode[] = [];
    const nodes: AudioNode[] = [master];
    let lastOscillator: OscillatorNode | null = null;

    try {
      for (const step of pattern) {
        const startTime = context.currentTime + step.offsetMs / 1_000;
        const durationSec = Math.max(0.01, step.durationMs / 1_000);
        const endTime = startTime + durationSec;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = step.waveform;
        oscillator.frequency.setValueAtTime(step.frequencyHz, startTime);
        const attackSec = Math.min(0.01, durationSec / 2);
        const releaseStart = Math.max(startTime + attackSec, endTime - 0.01);
        const peak = Math.max(0.0001, Math.min(1, step.gain));
        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.exponentialRampToValueAtTime(peak, startTime + attackSec);
        gain.gain.setValueAtTime(peak, releaseStart);
        gain.gain.exponentialRampToValueAtTime(0.0001, endTime);
        oscillator.connect(gain);
        gain.connect(master);
        oscillator.start(startTime);
        oscillator.stop(endTime);
        oscillators.push(oscillator);
        nodes.push(oscillator, gain);
        lastOscillator = oscillator;
      }
    } catch (error) {
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          // 清理失败忽略
        }
      }
      throw error;
    }

    let settled = false;
    let resolveFinished: (() => void) | null = null;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });

    const cleanup = (): void => {
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          // 断开已完成节点失败忽略
        }
      }
    };

    const playback: ActivePlayback = {
      stop: () => {
        if (settled) {
          return;
        }
        settled = true;
        this.active.delete(playback);
        for (const oscillator of oscillators) {
          try {
            oscillator.stop();
          } catch {
            // 已停止的节点忽略
          }
        }
        cleanup();
        resolveFinished?.();
      },
    };
    this.active.add(playback);

    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      this.active.delete(playback);
      cleanup();
      resolveFinished?.();
    };

    if (lastOscillator) {
      lastOscillator.onended = finish;
    } else {
      finish();
    }

    return {
      finished,
      stop: playback.stop,
    };
  }

  stopAll(): void {
    for (const playback of [...this.active]) {
      playback.stop();
    }
    this.active.clear();
  }
}
