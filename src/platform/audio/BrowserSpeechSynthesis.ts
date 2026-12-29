import type { VoiceLanguage } from '../../services/audio/AudioSettings';
import type {
  SpeechPlayback,
  SpeechSynthesisAdapter,
  SpeechUtteranceRequest,
} from '../../services/audio/SpeechEngine';

const VOICE_WAIT_MS = 1_000;
const MIN_WATCHDOG_MS = 3_000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

/**
 * 浏览器 SpeechSynthesis 适配。可用性、音色和后台行为受浏览器/系统影响，
 * 上层必须将其视为可降级能力。
 *
 * 处理常见兼容问题：
 * - 首次调用时 voices 可能尚未加载：等待 voiceschanged 或短暂超时后再播报；
 * - 内嵌 iframe/移动端可能要求先有用户手势：prime() 在手势中播报一次静默语句；
 * - 个别环境 onend 不触发：看门狗超时结束当前播放，避免阻塞语音队列。
 */
export class BrowserSpeechSynthesis implements SpeechSynthesisAdapter {
  private primed = false;

  isSupported(): boolean {
    return (
      typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined'
    );
  }

  prime(): void {
    if (this.primed || !this.isSupported()) {
      return;
    }
    this.primed = true;
    try {
      speechSynthesis.getVoices();
      const utterance = new SpeechSynthesisUtterance(' ');
      utterance.lang = 'en-US';
      utterance.volume = 0;
      utterance.rate = 10;
      speechSynthesis.speak(utterance);
    } catch {
      this.primed = false;
    }
  }

  speak(request: SpeechUtteranceRequest): SpeechPlayback {
    if (!this.isSupported()) {
      throw new Error('SpeechSynthesis 不可用');
    }
    const utterance = new SpeechSynthesisUtterance(request.text);
    utterance.lang = request.language;
    utterance.volume = clamp(request.volume, 0, 1);
    utterance.rate = clamp(request.rate, 0.1, 10);

    let settled = false;
    let resolveFinished: (() => void) | null = null;
    let rejectFinished: ((error: Error) => void) | null = null;
    const finished = new Promise<void>((resolve, reject) => {
      resolveFinished = resolve;
      rejectFinished = reject;
    });
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let stopWaitingVoices: (() => void) | null = null;

    const cleanup = (): void => {
      if (watchdog !== null) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      if (stopWaitingVoices) {
        stopWaitingVoices();
        stopWaitingVoices = null;
      }
    };
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolveFinished?.();
    };
    const fail = (error: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      rejectFinished?.(error);
    };

    utterance.onend = () => {
      finish();
    };
    utterance.onerror = (event) => {
      fail(new Error(`SpeechSynthesis error: ${event.error ?? 'unknown'}`));
    };

    const begin = (): void => {
      if (settled) {
        return;
      }
      const voice = this.findVoice(request.language);
      if (voice) {
        utterance.voice = voice;
      }
      try {
        speechSynthesis.speak(utterance);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      const estimateMs = Math.max(
        MIN_WATCHDOG_MS,
        Math.ceil((request.text.length * 600) / Math.max(0.5, request.rate)) + 2_000,
      );
      watchdog = setTimeout(() => {
        if (settled) {
          return;
        }
        try {
          speechSynthesis.cancel();
        } catch {
          // 取消失败忽略，仍结束当前播放
        }
        finish();
      }, estimateMs);
    };

    if (this.getVoices().length > 0) {
      begin();
    } else {
      let started = false;
      const startOnce = (): void => {
        if (started || settled) {
          return;
        }
        started = true;
        cleanup();
        begin();
      };
      const timer = setTimeout(startOnce, VOICE_WAIT_MS);
      const removeListener = (): void => {
        try {
          speechSynthesis.removeEventListener('voiceschanged', startOnce);
        } catch {
          // 移除监听失败忽略
        }
      };
      stopWaitingVoices = () => {
        clearTimeout(timer);
        removeListener();
      };
      try {
        speechSynthesis.addEventListener('voiceschanged', startOnce);
      } catch {
        // 不支持事件时依赖超时
      }
      // 再次调用 getVoices() 可触发部分浏览器异步加载音色
      this.getVoices();
    }

    return {
      finished,
      cancel: () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        try {
          speechSynthesis.cancel();
        } catch {
          // 取消失败忽略，视为已完成
        }
        resolveFinished?.();
      },
    };
  }

  cancel(): void {
    if (!this.isSupported()) {
      return;
    }
    try {
      speechSynthesis.cancel();
    } catch {
      // 取消失败忽略
    }
  }

  private getVoices(): SpeechSynthesisVoice[] {
    try {
      return [...speechSynthesis.getVoices()];
    } catch {
      return [];
    }
  }

  private findVoice(language: VoiceLanguage): SpeechSynthesisVoice | null {
    const voices = this.getVoices();
    const lower = language.toLowerCase();
    const exact = voices.find((voice) => voice.lang.toLowerCase() === lower);
    if (exact) {
      return exact;
    }
    const prefix = lower.split('-')[0] ?? '';
    return voices.find((voice) => voice.lang.toLowerCase().startsWith(prefix)) ?? null;
  }
}
