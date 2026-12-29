import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  ConfirmDialog,
  EmptyState,
  SegmentedOption,
  StatusChip,
} from '../../design-system/components/Controls';
import { Icon } from '../../design-system/components/Icons';
import { PageHeader } from '../../design-system/components/PageHeader';
import { useAppServices } from '../../app/providers/appServicesHooks';
import { formatWallTime, protocolDurationLabel, protocolKindLabel } from '../../shared/format';
import { makeId } from '../../shared/id';
import type { StoredWorkoutPlan } from '../../services/storage/TaktDatabase';
import { modeForSavedPlan } from '../quick-setup/protocolPresets';

type PlanFilter = 'all' | 'favorite';

export function PlansPage() {
  const services = useAppServices();
  const navigate = useNavigate();
  const [plans, setPlans] = useState<readonly StoredWorkoutPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<PlanFilter>('all');
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StoredWorkoutPlan | null>(null);

  const loadPlans = useCallback(async () => {
    try {
      const stored = await services.storage.listPlans();
      setPlans(
        [...stored].sort(
          (a, b) =>
            Number(b.favorite) - Number(a.favorite) || b.updatedAtWallMs - a.updatedAtWallMs,
        ),
      );
    } catch {
      services.notifications.notify('读取训练计划失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [services]);

  useEffect(() => {
    // 异步读取后更新状态
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadPlans();
  }, [loadPlans]);

  const visiblePlans = filter === 'favorite' ? plans.filter((plan) => plan.favorite) : plans;

  const startPlan = async (plan: StoredWorkoutPlan): Promise<void> => {
    if (busyPlanId) {
      return;
    }
    setBusyPlanId(plan.id);
    void services.audioEngine.unlock();
    const result = await services.workout.startWorkout({
      planId: plan.id,
      planName: plan.name,
      protocol: plan.protocol,
    });
    setBusyPlanId(null);
    if (result?.ok) {
      navigate('/player');
    }
  };

  const toggleFavorite = async (plan: StoredWorkoutPlan): Promise<void> => {
    setBusyPlanId(plan.id);
    try {
      await services.storage.setPlanFavorite(
        plan.id,
        !plan.favorite,
        Math.floor(Math.max(0, services.clock.wallNow())),
      );
      await loadPlans();
    } catch {
      services.notifications.notify('更新常用状态失败', 'error');
    } finally {
      setBusyPlanId(null);
    }
  };

  const duplicatePlan = async (plan: StoredWorkoutPlan): Promise<void> => {
    setBusyPlanId(plan.id);
    try {
      const now = Math.floor(Math.max(0, services.clock.wallNow()));
      await services.storage.createPlan(
        {
          id: makeId('plan'),
          name: `${plan.name} 副本`,
          protocol: plan.protocol,
        },
        now,
      );
      services.notifications.notify('已复制训练计划', 'success');
      await loadPlans();
    } catch {
      services.notifications.notify('复制训练计划失败', 'error');
    } finally {
      setBusyPlanId(null);
    }
  };

  const editPlan = (plan: StoredWorkoutPlan): void => {
    navigate(
      plan.protocol.kind === 'custom'
        ? `/builder/${plan.id}`
        : `/quick/${modeForSavedPlan(plan)}?planId=${encodeURIComponent(plan.id)}`,
    );
  };

  return (
    <div className="page plans-page">
      <PageHeader
        eyebrow="WORKOUT PLANS"
        title="训练计划"
        onBack={() => navigate('/')}
        action={
          <button
            type="button"
            className="button button--small button--primary"
            onClick={() => navigate('/builder')}
          >
            <Icon name="plus" size={16} /> 新建
          </button>
        }
      />

      <div className="plans-toolbar">
        <SegmentedOption
          options={[
            { value: 'all', label: `全部 ${plans.length}` },
            { value: 'favorite', label: `常用 ${plans.filter((p) => p.favorite).length}` },
          ]}
          value={filter}
          onChange={setFilter}
        />
      </div>

      {loading ? (
        <p className="muted">正在读取训练计划…</p>
      ) : visiblePlans.length === 0 ? (
        <EmptyState
          title={filter === 'favorite' ? '还没有常用训练计划' : '暂无训练计划'}
          description={
            filter === 'favorite'
              ? '点击计划上的星标，即可把常用训练固定在前。'
              : '通过快捷模式或自定义训练编辑器创建并保存计划。'
          }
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
          {visiblePlans.map((plan) => (
            <article key={plan.id} className="plan-card plan-card--manage">
              <div className="plan-card__main">
                <div className="plan-card__title-row">
                  <h3 className="plan-card__name">{plan.name}</h3>
                  {plan.favorite ? <StatusChip tone="accent">常用</StatusChip> : null}
                </div>
                <p className="plan-card__meta">
                  {protocolKindLabel(plan.protocol.kind)} · {protocolDurationLabel(plan.protocol)}
                </p>
                <p className="plan-card__meta">更新于 {formatWallTime(plan.updatedAtWallMs)}</p>
              </div>
              <div className="plan-card__actions">
                <button
                  type="button"
                  className="button button--small button--primary"
                  disabled={busyPlanId === plan.id}
                  onClick={() => void startPlan(plan)}
                >
                  <Icon name="play" size={16} /> 开始
                </button>
                <button
                  type="button"
                  className={`icon-button icon-button--small ${plan.favorite ? 'is-favorite' : ''}`}
                  aria-label={plan.favorite ? `取消常用 ${plan.name}` : `设为常用 ${plan.name}`}
                  aria-pressed={plan.favorite}
                  onClick={() => void toggleFavorite(plan)}
                >
                  <Icon name="star" size={18} />
                </button>
                <button
                  type="button"
                  className="icon-button icon-button--small"
                  aria-label={`编辑 ${plan.name}`}
                  onClick={() => editPlan(plan)}
                >
                  <Icon name="edit" size={18} />
                </button>
                <button
                  type="button"
                  className="icon-button icon-button--small"
                  aria-label={`复制 ${plan.name}`}
                  onClick={() => void duplicatePlan(plan)}
                >
                  <Icon name="copy" size={18} />
                </button>
                <button
                  type="button"
                  className="icon-button icon-button--small icon-button--danger"
                  aria-label={`删除 ${plan.name}`}
                  onClick={() => setDeleteTarget(plan)}
                >
                  <Icon name="trash" size={18} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除训练计划？"
        description={
          deleteTarget ? `“${deleteTarget.name}”将从本地计划中移除，已有的训练记录不会受影响。` : ''
        }
        confirmLabel="删除"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (!target) {
            return;
          }
          void services.storage
            .deletePlan(target.id)
            .then(async () => {
              services.notifications.notify('训练计划已删除', 'success');
              await loadPlans();
            })
            .catch(() => {
              services.notifications.notify('删除训练计划失败', 'error');
            });
        }}
      />
    </div>
  );
}
