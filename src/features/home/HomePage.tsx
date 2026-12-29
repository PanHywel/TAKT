import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { generateTimeline } from '../../core/timer/timeline/generateTimeline';
import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { Icon } from '../../design-system/components/Icons';
import { ConfirmDialog, EmptyState, StatusChip } from '../../design-system/components/Controls';
import { useAppServices, useStoreSnapshot } from '../../app/providers/appServicesHooks';
import { formatDurationLabel, formatWallTime, protocolKindLabel } from '../../shared/format';
import type { StoredWorkoutPlan, StoredWorkoutSession } from '../../services/storage/TaktDatabase';
import {
  QUICK_MODES,
  buildQuickProtocol,
  createDefaultQuickValues,
  modeForSavedPlan,
} from '../quick-setup/protocolPresets';

function planDurationLabel(protocol: WorkoutProtocol): string {
  if (protocol.kind === 'open') {
    return '不限时';
  }
  const timeline = generateTimeline(protocol);
  return formatDurationLabel(timeline.at(-1)?.endMs ?? 0);
}

export function HomePage() {
  const services = useAppServices();
  const workoutState = useStoreSnapshot(services.workout);
  const settingsState = useStoreSnapshot(services.settings);
  const navigate = useNavigate();
  const [plans, setPlans] = useState<readonly StoredWorkoutPlan[]>([]);
  const [recentSessions, setRecentSessions] = useState<readonly StoredWorkoutSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [planToDelete, setPlanToDelete] = useState<StoredWorkoutPlan | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshLibrary = useCallback(async () => {
    try {
      const [storedPlans, sessions] = await Promise.all([
        services.storage.listPlans(),
        services.storage.listSessionRecords(),
      ]);
      setPlans(
        [...storedPlans].sort(
          (a, b) =>
            Number(b.favorite) - Number(a.favorite) || b.updatedAtWallMs - a.updatedAtWallMs,
        ),
      );
      setRecentSessions(
        [...sessions]
          .filter((item) => item.status === 'complete' || item.status === 'cancelled')
          .sort((a, b) => b.updatedAtWallMs - a.updatedAtWallMs)
          .slice(0, 4),
      );
    } catch {
      services.notifications.notify('读取训练计划失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [services]);

  useEffect(() => {
    // 数据在异步读取完成后才更新状态
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshLibrary();
    if (workoutState.status === 'idle') {
      void services.workout.checkRecoverableSession();
    }
  }, [refreshLibrary, services.workout, workoutState.status]);

  const startPlan = async (
    plan: StoredWorkoutPlan | { id: string; name: string; protocol: WorkoutProtocol },
  ) => {
    if (busy) {
      return;
    }
    setBusy(true);
    // 在用户手势中触发音频解锁
    void services.audioEngine.unlock();
    const result = await services.workout.startWorkout({
      planId: plan.id,
      planName: plan.name,
      protocol: plan.protocol,
    });
    setBusy(false);
    if (result?.ok) {
      navigate('/player');
    } else {
      services.notifications.notify('无法开始训练，请检查训练配置', 'error');
    }
  };

  const resumeRestorable = async (): Promise<void> => {
    if (busy) {
      return;
    }
    setBusy(true);
    void services.audioEngine.unlock();
    const restored = await services.workout.resumeWorkout();
    setBusy(false);
    if (restored) {
      navigate('/player');
    }
  };

  const planById = new Map(plans.map((plan) => [plan.id, plan]));

  return (
    <div className="page home-page">
      <header className="home-hero">
        <div className="home-hero__top">
          <div>
            <p className="eyebrow">PERFORMANCE TIMER</p>
            <h1 className="brand-mark">TAKT</h1>
            <p className="brand-slogan">CONTROL YOUR RHYTHM.</p>
          </div>
          <button
            type="button"
            className="icon-button icon-button--framed"
            aria-label="设置"
            onClick={() => navigate('/settings')}
          >
            <Icon name="settings" />
          </button>
        </div>
        <p className="home-hero__lead">专业运动间歇计时。打开即用，离线可用，节奏由你掌控。</p>
      </header>

      {workoutState.status === 'restorable' ? (
        <section className="recovery-card" aria-label="恢复未完成训练">
          <div className="recovery-card__body">
            <p className="eyebrow">UNFINISHED SESSION</p>
            <h2>发现未完成的训练</h2>
            <p className="muted">
              保存于 {formatWallTime(workoutState.info.savedAtWallMs)} ·{' '}
              {protocolKindLabel(workoutState.info.protocolKind)} ·{' '}
              {workoutState.info.snapshotStatus === 'paused' ? '已暂停' : '进行中'}
            </p>
          </div>
          <div className="recovery-card__actions">
            <button
              type="button"
              className="button button--primary"
              disabled={busy}
              onClick={() => void resumeRestorable()}
            >
              继续训练
            </button>
            <button
              type="button"
              className="button button--ghost"
              disabled={busy}
              onClick={() => {
                void services.workout.discardRecoverableSession().then(() => refreshLibrary());
              }}
            >
              放弃
            </button>
          </div>
        </section>
      ) : null}

      {workoutState.status === 'active' ? (
        <section className="recovery-card recovery-card--active" aria-label="训练进行中">
          <div className="recovery-card__body">
            <p className="eyebrow">TRAINING IN PROGRESS</p>
            <h2>{workoutState.context.planName}</h2>
            <p className="muted">训练正在后台继续运行。返回播放器查看当前阶段。</p>
          </div>
          <button
            type="button"
            className="button button--primary"
            onClick={() => navigate('/player')}
          >
            返回训练
          </button>
        </section>
      ) : null}

      {workoutState.status === 'summary' ? (
        <section className="recovery-card" aria-label="训练总结">
          <div className="recovery-card__body">
            <p className="eyebrow">LAST WORKOUT</p>
            <h2>{workoutState.summary.planName}</h2>
            <p className="muted">
              刚刚完成 · 有效训练 {formatDurationLabel(workoutState.summary.effectiveTrainingMs)}
            </p>
          </div>
          <button
            type="button"
            className="button button--primary"
            onClick={() => navigate('/summary')}
          >
            查看总结
          </button>
        </section>
      ) : null}

      <section className="section-block" aria-labelledby="quick-start-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">QUICK START</p>
            <h2 id="quick-start-title">选择训练模式</h2>
          </div>
          <button type="button" className="text-link" onClick={() => navigate('/builder')}>
            <Icon name="edit" size={16} /> 自定义编辑
          </button>
        </div>
        <div className="quick-grid">
          {QUICK_MODES.map((mode) => {
            const defaults = createDefaultQuickValues(mode.id, settingsState.ui);
            const protocol = buildQuickProtocol(mode.id, defaults);
            return (
              <button
                key={mode.id}
                type="button"
                className={`quick-card quick-card--${mode.accent}`}
                onClick={() => navigate(`/quick/${mode.id}`)}
              >
                <span className="quick-card__label">{mode.label}</span>
                <span className="quick-card__meta">{planDurationLabel(protocol)}</span>
                <span className="quick-card__desc">{mode.description}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="section-block" aria-labelledby="saved-plans-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">SAVED PLANS</p>
            <h2 id="saved-plans-title">训练计划</h2>
          </div>
          <div className="heading-actions">
            <button type="button" className="text-link" onClick={() => navigate('/plans')}>
              全部计划
            </button>
            <button
              type="button"
              className="button button--small button--ghost"
              onClick={() => navigate('/builder')}
            >
              <Icon name="plus" size={16} /> 新建
            </button>
          </div>
        </div>
        {loading ? (
          <p className="muted">正在读取训练计划…</p>
        ) : plans.length === 0 ? (
          <EmptyState
            title="还没有保存的训练计划"
            description="通过快捷模式保存，或在训练编辑器中创建自定义训练。"
            action={
              <button
                type="button"
                className="button button--primary"
                onClick={() => navigate('/builder')}
              >
                创建自定义训练
              </button>
            }
          />
        ) : (
          <div className="plan-list">
            {plans.map((plan) => (
              <article key={plan.id} className="plan-card">
                <div className="plan-card__main">
                  <div className="plan-card__title-row">
                    <h3 className="plan-card__name">{plan.name}</h3>
                    {plan.favorite ? <StatusChip tone="accent">常用</StatusChip> : null}
                  </div>
                  <p className="plan-card__meta">
                    {protocolKindLabel(plan.protocol.kind)} · {planDurationLabel(plan.protocol)}
                  </p>
                </div>
                <div className="plan-card__actions">
                  <button
                    type="button"
                    className="button button--small button--primary"
                    disabled={busy}
                    onClick={() => void startPlan(plan)}
                  >
                    <Icon name="play" size={16} /> 开始
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button--small"
                    aria-label={`编辑 ${plan.name}`}
                    onClick={() =>
                      navigate(
                        plan.protocol.kind === 'custom'
                          ? `/builder/${plan.id}`
                          : `/quick/${modeForSavedPlan(plan)}?planId=${encodeURIComponent(plan.id)}`,
                      )
                    }
                  >
                    <Icon name="edit" size={18} />
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button--small"
                    aria-label={`删除 ${plan.name}`}
                    onClick={() => setPlanToDelete(plan)}
                  >
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="section-block" aria-labelledby="recent-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">RECENT</p>
            <h2 id="recent-title">最近训练</h2>
          </div>
          <button type="button" className="text-link" onClick={() => navigate('/history')}>
            <Icon name="clock" size={16} /> 全部历史
          </button>
        </div>
        {recentSessions.length === 0 ? (
          <p className="muted">完成一次训练后，这里会显示最近记录。</p>
        ) : (
          <div className="recent-list">
            {recentSessions.map((session) => {
              const linkedPlan = planById.get(session.workoutPlanId);
              const name = linkedPlan?.name ?? session.planName ?? '自由训练';
              return (
                <article key={session.sessionId} className="recent-card">
                  <div className="recent-card__main">
                    <h3>{name}</h3>
                    <p className="muted">
                      {formatWallTime(session.updatedAtWallMs)} ·{' '}
                      {protocolKindLabel(session.protocol.kind)}
                    </p>
                  </div>
                  <StatusChip tone={session.status === 'complete' ? 'success' : 'warning'}>
                    {session.status === 'complete' ? '完成' : '提前结束'}
                  </StatusChip>
                  <button
                    type="button"
                    className="button button--small button--ghost"
                    disabled={busy}
                    onClick={() =>
                      void startPlan({
                        id: linkedPlan?.id ?? session.workoutPlanId,
                        name: linkedPlan?.name ?? session.planName ?? '最近训练',
                        protocol: session.protocol,
                      })
                    }
                  >
                    再次训练
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={planToDelete !== null}
        title="删除训练计划？"
        description={
          planToDelete ? `“${planToDelete.name}”将从本地计划中移除，已有的训练记录不会受影响。` : ''
        }
        confirmLabel="删除"
        danger
        onCancel={() => setPlanToDelete(null)}
        onConfirm={() => {
          const target = planToDelete;
          setPlanToDelete(null);
          if (!target) {
            return;
          }
          void services.storage
            .deletePlan(target.id)
            .then(() => {
              services.notifications.notify('训练计划已删除', 'success');
              return refreshLibrary();
            })
            .catch(() => {
              services.notifications.notify('删除训练计划失败', 'error');
            });
        }}
      />
    </div>
  );
}
