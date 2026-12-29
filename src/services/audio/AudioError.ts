export type AudioErrorCode =
  | 'AUDIO_CONTEXT_UNSUPPORTED'
  | 'AUDIO_UNLOCK_FAILED'
  | 'AUDIO_RESUME_FAILED'
  | 'AUDIO_INTERRUPTED'
  | 'AUDIO_PLAYBACK_FAILED'
  | 'SPEECH_UNAVAILABLE'
  | 'SPEECH_PLAYBACK_FAILED'
  | 'SPEECH_CANCEL_FAILED';

export class AudioError extends Error {
  readonly code: AudioErrorCode;
  readonly originalError: unknown;

  constructor(code: AudioErrorCode, message: string, originalError?: unknown) {
    super(`${code}: ${message}`);
    this.name = 'AudioError';
    this.code = code;
    this.originalError = originalError;
  }
}
