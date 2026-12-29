import { describe, expect, it } from 'vitest';

import {
  buildPlatformCapabilities,
  detectBrowserPlatformCapabilities,
  type PlatformCapabilityEnvironment,
} from './PlatformCapabilities';

const fullEnvironment: PlatformCapabilityEnvironment = {
  secureContext: true,
  documentVisible: true,
  wakeLockApi: true,
  mediaSessionApi: true,
  serviceWorkerApi: true,
  visibilityApi: true,
  audioContextApi: true,
  speechSynthesisApi: true,
  speechLanguages: ['zh-CN', 'en-US'],
  indexedDbApi: true,
  standalone: false,
  online: true,
};

describe('PlatformCapabilities', () => {
  it('区分 API 存在与实际可用状态', () => {
    const report = buildPlatformCapabilities({
      ...fullEnvironment,
      documentVisible: false,
      secureContext: false,
    });
    expect(report.wakeLock).toEqual({
      apiSupported: true,
      usableNow: false,
      note: 'insecure-context',
    });
    expect(report.mediaSession).toMatchObject({
      apiSupported: true,
      usableNow: false,
    });
    expect(report.serviceWorker).toEqual({
      apiSupported: true,
      usableNow: false,
      note: 'insecure-context',
    });
    expect(report.audioContext).toMatchObject({
      apiSupported: true,
      usableNow: false,
    });
    expect(report.speechSynthesis).toMatchObject({
      apiSupported: true,
      usableNow: false,
    });
  });

  it('可见且安全上下文时能力可用', () => {
    const report = buildPlatformCapabilities(fullEnvironment);
    expect(report.wakeLock).toEqual({ apiSupported: true, usableNow: true });
    expect(report.mediaSession).toEqual({ apiSupported: true, usableNow: true });
    expect(report.serviceWorker).toEqual({ apiSupported: true, usableNow: true });
    expect(report.visibility).toEqual({ apiSupported: true, usableNow: true });
    expect(report.audioContext).toEqual({
      apiSupported: true,
      usableNow: true,
      note: 'requires-user-gesture',
    });
    expect(report.speechSynthesis).toMatchObject({
      apiSupported: true,
      usableNow: true,
    });
    expect(report.indexedDb).toEqual({ apiSupported: true, usableNow: true });
    expect(report.pwaStandalone).toBe(false);
    expect(report.speechLanguages).toEqual(['zh-CN', 'en-US']);
  });

  it('API 不支持时 usableNow 一定为 false 并给出原因', () => {
    const report = buildPlatformCapabilities({
      ...fullEnvironment,
      wakeLockApi: false,
      serviceWorkerApi: false,
      mediaSessionApi: false,
      audioContextApi: false,
      speechSynthesisApi: false,
      visibilityApi: false,
      indexedDbApi: false,
    });
    for (const capability of [
      report.wakeLock,
      report.serviceWorker,
      report.mediaSession,
      report.audioContext,
      report.speechSynthesis,
      report.visibility,
      report.indexedDb,
    ]) {
      expect(capability.apiSupported).toBe(false);
      expect(capability.usableNow).toBe(false);
    }
    expect(report.wakeLock.note).toBe('api-unsupported');
  });

  it('Node 环境探测不抛出异常并返回完整结构', () => {
    const report = detectBrowserPlatformCapabilities();
    expect(typeof report.wakeLock.apiSupported).toBe('boolean');
    expect(typeof report.serviceWorker.apiSupported).toBe('boolean');
    expect(typeof report.pwaStandalone).toBe('boolean');
    expect(Array.isArray(report.speechLanguages)).toBe(true);
  });
});
