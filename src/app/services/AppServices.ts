import { BrowserClock } from '../../platform/clock/BrowserClock';
import { createBrowserAudioEngine } from '../../platform/audio/BrowserAudioEngine';
import { detectBrowserPlatformCapabilities } from '../../platform/capabilities/PlatformCapabilities';
import type { PlatformCapabilitiesReport } from '../../platform/capabilities/PlatformCapabilities';
import { createBrowserMediaSessionAdapter } from '../../platform/media-session/MediaSessionAdapter';
import { BrowserPwaAdapter } from '../../platform/pwa/BrowserPwaAdapter';
import { createBrowserFrameScheduler } from '../../platform/scheduling/FrameScheduler';
import { BrowserKeyValueStorage } from '../../platform/storage/BrowserKeyValueStorage';
import { createBrowserPageLifecycle } from '../../platform/visibility/PageLifecycle';
import { createBrowserWakeLockAdapter } from '../../platform/wake-lock/WakeLockAdapter';
import { ScreenWakeLockController } from '../../platform/wake-lock/ScreenWakeLockController';
import { AudioEngine } from '../../services/audio/AudioEngine';
import { PwaUpdateManager, type PwaUpdateState } from '../../services/pwa/PwaUpdateManager';
import { ObservableStore } from '../../shared/observableStore';
import { SessionOwnershipRegistry } from '../../services/runtime/SessionOwnershipRegistry';
import { BuilderDraftStore } from '../../services/storage/BuilderDraftStore';
import { TaktDatabase } from '../../services/storage/TaktDatabase';
import { TaktStorage } from '../../services/storage/TaktStorage';
import { BackupService } from '../../services/settings/BackupService';
import { SettingsService } from '../../services/settings/SettingsService';
import { ActiveWorkoutService } from './ActiveWorkoutService';
import { NotificationCenter } from './NotificationCenter';

export interface AppServices {
  readonly storage: TaktStorage;
  readonly clock: BrowserClock;
  readonly audioEngine: AudioEngine;
  readonly settings: SettingsService;
  readonly draftStore: BuilderDraftStore;
  readonly backup: BackupService;
  readonly workout: ActiveWorkoutService;
  readonly pwaManager: PwaUpdateManager;
  readonly pwaStatus: ObservableStore<PwaUpdateState>;
  readonly applyPwaUpdate: () => Promise<boolean>;
  readonly notifications: NotificationCenter;
  readonly capabilities: PlatformCapabilitiesReport;
}

/** 应用级服务只创建一次；React 通过 Context 使用，不在 render 中重建。 */
export async function createAppServices(): Promise<AppServices> {
  const notifications = new NotificationCenter();
  const clock = new BrowserClock();
  const db = new TaktDatabase();
  const storage = new TaktStorage(db);
  await storage.initialize(Math.floor(Math.max(0, clock.wallNow())));

  const keyValue = new BrowserKeyValueStorage();
  const lifecycle = createBrowserPageLifecycle();
  const frameScheduler = createBrowserFrameScheduler();
  const ownership = new SessionOwnershipRegistry();

  const audioEngine = createBrowserAudioEngine({
    clock,
    onError: (error) => {
      notifications.notify(error.message, 'warning');
    },
  });
  const settings = new SettingsService({
    storage,
    audioEngine,
    keyValue,
    clock,
  });
  await settings.initialize();

  const wakeLock = new ScreenWakeLockController({
    adapter: createBrowserWakeLockAdapter(),
    onError: (error) => notifications.notify(error.message, 'warning'),
  });

  const pwaStatus = new ObservableStore<PwaUpdateState>({
    supported: true,
    updateAvailable: false,
    offlineReady: false,
    deferredByActiveWorkout: false,
  });
  const pwaManager = new PwaUpdateManager({
    adapter: new BrowserPwaAdapter(),
    onUpdateAvailable: (deferred) => {
      pwaStatus.setState({
        ...pwaStatus.getSnapshot(),
        updateAvailable: true,
        deferredByActiveWorkout: deferred,
      });
      notifications.notify(
        deferred ? '发现新版本，将在训练结束后提示更新' : '发现新版本，可在提示中应用更新',
        'info',
      );
    },
    onUpdateReadyAfterWorkout: () => {
      pwaStatus.setState({
        ...pwaStatus.getSnapshot(),
        deferredByActiveWorkout: false,
      });
      notifications.notify('训练已结束，可以更新到新版本', 'info');
    },
    onOfflineReady: () => {
      pwaStatus.setState({ ...pwaStatus.getSnapshot(), offlineReady: true });
      notifications.notify('TAKT 已可离线使用', 'success');
    },
    onError: (error) => notifications.notify(error.message, 'error'),
  });
  pwaManager.start();
  pwaStatus.setState(pwaManager.getState());
  const applyPwaUpdate = async (): Promise<boolean> => {
    const applied = await pwaManager.applyUpdate();
    pwaStatus.setState(pwaManager.getState());
    return applied;
  };

  const workout = new ActiveWorkoutService({
    storage,
    clock,
    lifecycle,
    frameScheduler,
    ownership,
    audioEngine,
    wakeLock,
    mediaSessionAdapter: createBrowserMediaSessionAdapter(),
    pwaManager,
    onError: (message, error) => {
      const detail =
        error instanceof Error && error.message && error.message !== message
          ? `（${error.message}）`
          : '';
      notifications.notify(`${message}${detail}`, 'error');
    },
  });
  await workout.checkRecoverableSession();

  return {
    storage,
    clock,
    audioEngine,
    settings,
    draftStore: new BuilderDraftStore(keyValue),
    backup: new BackupService({ storage, settings, clock }),
    workout,
    pwaManager,
    pwaStatus,
    applyPwaUpdate,
    notifications,
    capabilities: detectBrowserPlatformCapabilities(),
  };
}
