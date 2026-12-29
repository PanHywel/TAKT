import { useNavigate } from 'react-router-dom';

import { Icon } from '../../design-system/components/Icons';
import { StatusChip } from '../../design-system/components/Controls';
import { useAppServices, useStoreSnapshot } from '../../app/providers/appServicesHooks';
import { formatWallTime } from '../../shared/format';
import { WorkoutSummaryStats } from './WorkoutSummaryStats';

export function WorkoutSummaryPage() {
  const services = useAppServices();
  const state = useStoreSnapshot(services.workout);
  const navigate = useNavigate();

  if (state.status !== 'summary') {
    return (
      <div className="page summary-page summary-page--empty">
        <p className="eyebrow">WORKOUT SUMMARY</p>
        <h1 className="page-title">没有可显示的训练总结</h1>
        <p className="muted">完成一次训练后，总结会自动显示在这里，也可以查看历史记录。</p>
        <div className="sticky-actions summary-empty-actions">
          <button type="button" className="button button--primary" onClick={() => navigate('/')}>
            返回首页
          </button>
          <button
            type="button"
            className="button button--ghost"
            onClick={() => navigate('/history')}
          >
            查看训练历史
          </button>
        </div>
      </div>
    );
  }

  const { summary, context } = state;
  const isOpenTimer = summary.protocolKind === 'open';
  const statusLabel =
    summary.status === 'complete' ? '训练完成' : isOpenTimer ? '训练结束' : '提前结束';
  const statusTone: 'success' | 'warning' = summary.status === 'complete' ? 'success' : 'warning';

  const retrain = async (): Promise<void> => {
    void services.audioEngine.unlock();
    const result = await services.workout.startWorkout({
      planId: context.planId,
      planName: context.planName,
      protocol: context.protocol,
    });
    if (result?.ok) {
      navigate('/player');
    } else {
      services.notifications.notify('无法开始新训练', 'error');
    }
  };

  const goHome = (): void => {
    services.workout.dismissSummary();
    navigate('/');
  };

  return (
    <div className="page summary-page">
      <header className="summary-header">
        <p className="eyebrow">WORKOUT SUMMARY</p>
        <div className="summary-header__status">
          <h1 className="summary-title">{summary.planName}</h1>
          <StatusChip tone={statusTone}>{statusLabel}</StatusChip>
        </div>
        <p className="muted">完成于 {formatWallTime(summary.endedAtWallMs)}</p>
      </header>

      <WorkoutSummaryStats summary={summary} />

      <div className="sticky-actions">
        <button
          type="button"
          className="button button--primary button--large"
          onClick={() => void retrain()}
        >
          <Icon name="play" size={18} /> 再次训练
        </button>
        <button type="button" className="button button--ghost button--large" onClick={goHome}>
          <Icon name="home" size={18} /> 返回首页
        </button>
      </div>
    </div>
  );
}
