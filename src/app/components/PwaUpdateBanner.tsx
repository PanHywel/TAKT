import { useAppServices, useStoreSnapshot } from '../providers/appServicesHooks';

export function PwaUpdateBanner() {
  const services = useAppServices();
  const status = useStoreSnapshot(services.pwaStatus);

  if (!status.updateAvailable) {
    return null;
  }
  const deferred = status.deferredByActiveWorkout;
  return (
    <div className="update-banner" role="status">
      <div className="update-banner__text">
        <strong>{deferred ? '新版本已准备' : '发现 TAKT 新版本'}</strong>
        <span>
          {deferred
            ? '训练进行中，暂不切换版本；训练结束后再更新。'
            : '立即更新会重新加载应用，请确认当前没有未保存操作。'}
        </span>
      </div>
      <button
        type="button"
        className="button button--small button--primary"
        disabled={deferred}
        onClick={() => {
          void services.applyPwaUpdate();
        }}
      >
        立即更新
      </button>
    </div>
  );
}
