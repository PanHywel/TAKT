export type PlatformErrorCode =
  | 'WAKE_LOCK_UNSUPPORTED'
  | 'WAKE_LOCK_REQUEST_FAILED'
  | 'WAKE_LOCK_RELEASE_FAILED'
  | 'MEDIA_SESSION_UNSUPPORTED'
  | 'MEDIA_SESSION_FAILED'
  | 'PWA_REGISTER_FAILED'
  | 'PWA_UPDATE_FAILED';

export class PlatformError extends Error {
  readonly code: PlatformErrorCode;
  readonly originalError: unknown;

  constructor(code: PlatformErrorCode, message: string, originalError?: unknown) {
    super(`${code}: ${message}`);
    this.name = 'PlatformError';
    this.code = code;
    this.originalError = originalError;
  }
}
