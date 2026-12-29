export interface BrowserAudioCapabilitiesReport {
  readonly audioContextSupported: boolean;
  readonly speechSynthesisSupported: boolean;
  readonly speechLanguages: readonly string[];
}

/**
 * 仅表示 API 是否存在，不代表系统一定允许持续执行、解锁成功或具有所需音色。
 */
export function detectBrowserAudioCapabilities(): BrowserAudioCapabilitiesReport {
  const audioContextSupported =
    typeof AudioContext !== 'undefined' ||
    (typeof window !== 'undefined' &&
      typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext ===
        'function');

  const speechSynthesisSupported =
    typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';

  const speechLanguages = new Set<string>();
  if (speechSynthesisSupported) {
    try {
      for (const voice of speechSynthesis.getVoices()) {
        if (voice.lang) {
          speechLanguages.add(voice.lang);
        }
      }
    } catch {
      // 获取 voices 失败时按空能力处理
    }
  }

  return {
    audioContextSupported,
    speechSynthesisSupported,
    speechLanguages: [...speechLanguages],
  };
}
