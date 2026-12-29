import { detectBrowserAudioCapabilities } from '../audio/BrowserAudioCapabilities';

export interface PlatformCapabilityValue {
  readonly apiSupported: boolean;
  readonly usableNow: boolean;
  readonly note?: string;
}

export interface PlatformCapabilitiesReport {
  readonly wakeLock: PlatformCapabilityValue;
  readonly mediaSession: PlatformCapabilityValue;
  readonly serviceWorker: PlatformCapabilityValue;
  readonly visibility: PlatformCapabilityValue;
  readonly audioContext: PlatformCapabilityValue;
  readonly speechSynthesis: PlatformCapabilityValue;
  readonly indexedDb: PlatformCapabilityValue;
  readonly pwaStandalone: boolean;
  readonly secureContext: boolean;
  readonly online: boolean;
  readonly speechLanguages: readonly string[];
}

export interface PlatformCapabilityEnvironment {
  readonly secureContext: boolean;
  readonly documentVisible: boolean;
  readonly wakeLockApi: boolean;
  readonly mediaSessionApi: boolean;
  readonly serviceWorkerApi: boolean;
  readonly visibilityApi: boolean;
  readonly audioContextApi: boolean;
  readonly speechSynthesisApi: boolean;
  readonly speechLanguages: readonly string[];
  readonly indexedDbApi: boolean;
  readonly standalone: boolean;
  readonly online: boolean;
}

function capability(
  apiSupported: boolean,
  usableNow: boolean,
  note?: string,
): PlatformCapabilityValue {
  return {
    apiSupported,
    usableNow,
    ...(note !== undefined ? { note } : {}),
  };
}

export function buildPlatformCapabilities(
  environment: PlatformCapabilityEnvironment,
): PlatformCapabilitiesReport {
  let wakeLockNote: string | undefined;
  let wakeLockUsable = false;
  if (!environment.wakeLockApi) {
    wakeLockNote = 'api-unsupported';
  } else if (!environment.secureContext) {
    wakeLockNote = 'insecure-context';
  } else if (!environment.documentVisible) {
    wakeLockNote = 'page-hidden';
  } else {
    wakeLockUsable = true;
  }

  let mediaSessionNote: string | undefined;
  let mediaSessionUsable = false;
  if (!environment.mediaSessionApi) {
    mediaSessionNote = 'api-unsupported';
  } else if (!environment.documentVisible) {
    mediaSessionNote = 'page-hidden';
  } else {
    mediaSessionUsable = true;
  }

  let serviceWorkerNote: string | undefined;
  let serviceWorkerUsable = false;
  if (!environment.serviceWorkerApi) {
    serviceWorkerNote = 'api-unsupported';
  } else if (!environment.secureContext) {
    serviceWorkerNote = 'insecure-context';
  } else {
    serviceWorkerUsable = true;
  }

  let audioContextNote: string | undefined;
  let audioContextUsable = false;
  if (!environment.audioContextApi) {
    audioContextNote = 'api-unsupported';
  } else if (!environment.documentVisible) {
    audioContextNote = 'page-hidden';
  } else {
    audioContextUsable = true;
    audioContextNote = 'requires-user-gesture';
  }

  let speechNote: string | undefined;
  let speechUsable = false;
  if (!environment.speechSynthesisApi) {
    speechNote = 'api-unsupported';
  } else if (!environment.documentVisible) {
    speechNote = 'page-hidden';
  } else {
    speechUsable = true;
    if (environment.speechLanguages.length === 0) {
      speechNote = 'voice-dependent';
    }
  }

  return {
    wakeLock: capability(environment.wakeLockApi, wakeLockUsable, wakeLockNote),
    mediaSession: capability(environment.mediaSessionApi, mediaSessionUsable, mediaSessionNote),
    serviceWorker: capability(environment.serviceWorkerApi, serviceWorkerUsable, serviceWorkerNote),
    visibility: capability(
      environment.visibilityApi,
      environment.visibilityApi,
      environment.visibilityApi ? undefined : 'api-unsupported',
    ),
    audioContext: capability(environment.audioContextApi, audioContextUsable, audioContextNote),
    speechSynthesis: capability(environment.speechSynthesisApi, speechUsable, speechNote),
    indexedDb: capability(
      environment.indexedDbApi,
      environment.indexedDbApi,
      environment.indexedDbApi ? undefined : 'api-unsupported',
    ),
    pwaStandalone: environment.standalone,
    secureContext: environment.secureContext,
    online: environment.online,
    speechLanguages: environment.speechLanguages,
  };
}

function detectStandalone(): boolean {
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches
    ) {
      return true;
    }
    if (typeof navigator !== 'undefined') {
      const iosNavigator = navigator as Navigator & { standalone?: boolean };
      return iosNavigator.standalone === true;
    }
  } catch {
    return false;
  }
  return false;
}

export function detectBrowserPlatformCapabilities(): PlatformCapabilitiesReport {
  const audio = detectBrowserAudioCapabilities();
  const secureContext =
    typeof window !== 'undefined' && typeof window.isSecureContext === 'boolean'
      ? window.isSecureContext
      : false;
  const documentVisible =
    typeof document !== 'undefined' && typeof document.visibilityState === 'string'
      ? document.visibilityState === 'visible'
      : false;

  const wakeLockApi =
    typeof navigator !== 'undefined' &&
    typeof (navigator as Navigator & { wakeLock?: { request?: unknown } }).wakeLock?.request ===
      'function';
  const mediaSessionApi = typeof navigator !== 'undefined' && 'mediaSession' in navigator;
  const serviceWorkerApi = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const visibilityApi =
    typeof document !== 'undefined' &&
    typeof document.visibilityState === 'string' &&
    typeof document.addEventListener === 'function';
  const indexedDbApi = typeof indexedDB !== 'undefined';
  const online =
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? navigator.onLine
      : true;

  return buildPlatformCapabilities({
    secureContext,
    documentVisible,
    wakeLockApi,
    mediaSessionApi,
    serviceWorkerApi,
    visibilityApi,
    audioContextApi: audio.audioContextSupported,
    speechSynthesisApi: audio.speechSynthesisSupported,
    speechLanguages: audio.speechLanguages,
    indexedDbApi,
    standalone: detectStandalone(),
    online,
  });
}
