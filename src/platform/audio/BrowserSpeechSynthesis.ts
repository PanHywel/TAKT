import type { VoiceLanguage } from '../../services/audio/AudioSettings';
import type {
  SpeechPlayback,
  SpeechSynthesisAdapter,
  SpeechUtteranceRequest,
} from '../../services/audio/SpeechEngine';

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

/**
 * 浏览器 SpeechSynthesis 适配。可用性、音色和后台行为受浏览器/系统影响，
 * 上层必须将其视为可降级能力。
 */
export class BrowserSpeechSynthesis implements SpeechSynthesisAdapter {
  isSupported(): boolean {
    return (
      typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined'
    );
  }

  speak(request: SpeechUtteranceRequest): SpeechPlayback {
    if (!this.isSupported()) {
      throw new Error('SpeechSynthesis 不可用');
    }
    const utterance = new SpeechSynthesisUtterance(request.text);
    utterance.lang = request.language;
    utterance.volume = clamp(request.volume, 0, 1);
    utterance.rate = clamp(request.rate, 0.1, 10);
    const voice = this.findVoice(request.language);
    if (voice) {
      utterance.voice = voice;
    }

    let settled = false;
    let resolveFinished: (() => void) | null = null;
    let rejectFinished: ((error: Error) => void) | null = null;
    const finished = new Promise<void>((resolve, reject) => {
      resolveFinished = resolve;
      rejectFinished = reject;
    });

    utterance.onend = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolveFinished?.();
    };
    utterance.onerror = (event) => {
      if (settled) {
        return;
      }
      settled = true;
      rejectFinished?.(new Error(`SpeechSynthesis error: ${event.error ?? 'unknown'}`));
    };

    try {
      speechSynthesis.speak(utterance);
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }

    return {
      finished,
      cancel: () => {
        if (settled) {
          return;
        }
        settled = true;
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

  private findVoice(language: VoiceLanguage): SpeechSynthesisVoice | null {
    try {
      const voices = speechSynthesis.getVoices();
      const lower = language.toLowerCase();
      const exact = voices.find((voice) => voice.lang.toLowerCase() === lower);
      if (exact) {
        return exact;
      }
      const prefix = lower.split('-')[0] ?? '';
      return voices.find((voice) => voice.lang.toLowerCase().startsWith(prefix)) ?? null;
    } catch {
      return null;
    }
  }
}
