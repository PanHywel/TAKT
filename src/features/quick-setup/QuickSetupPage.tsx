import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { validateWorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { validateWorkoutPlan } from '../../core/domain/workout/WorkoutPlan';
import { generateTimeline } from '../../core/timer/timeline/generateTimeline';
import { PageHeader } from '../../design-system/components/PageHeader';
import { DurationField, NumberField, StatusChip } from '../../design-system/components/Controls';
import { useAppServices, useStoreSnapshot } from '../../app/providers/appServicesHooks';
import { formatDurationLabel, protocolKindLabel } from '../../shared/format';
import { makeId } from '../../shared/id';
import {
  buildQuickProtocol,
  createDefaultQuickValues,
  defaultNameForMode,
  isQuickMode,
  quickModeMeta,
  quickValuesFromProtocol,
  type QuickMode,
  type QuickSetupValues,
} from './protocolPresets';

function modeUsesIntervalFields(mode: QuickMode): boolean {
  return mode === 'tabata' || mode === 'hiit' || mode === 'boxing' || mode === 'custom';
}

export function QuickSetupPage() {
  const params = useParams<{ mode: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const services = useAppServices();
  const settingsState = useStoreSnapshot(services.settings);
  const mode: QuickMode = isQuickMode(params.mode) ? params.mode : 'hiit';
  const meta = quickModeMeta(mode);
  const planId = searchParams.get('planId');

  const [values, setValues] = useState<QuickSetupValues>(() =>
    createDefaultQuickValues(mode, settingsState.ui),
  );
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    // 路由模式/计划切换时重置表单（组件以 key 隔离，避免同页残留状态）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValues(createDefaultQuickValues(mode, settingsState.ui));
    setEditingPlanId(null);
    setFormError(null);
    if (!planId) {
      return;
    }
    let cancelled = false;
    setLoadingPlan(true);
    void services.storage
      .getPlan(planId)
      .then((plan) => {
        if (cancelled || !plan) {
          return;
        }
        const loaded = quickValuesFromProtocol(mode, plan.protocol, plan.name);
        if (loaded) {
          setValues(loaded);
          setEditingPlanId(plan.id);
        } else {
          setFormError('该计划配置与当前快捷模式不兼容');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFormError('读取训练计划失败');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingPlan(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // mode/settings 初始化只在进入页面时使用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, planId, services.storage]);

  const protocol = useMemo(() => buildQuickProtocol(mode, values), [mode, values]);
  const validation = useMemo(() => validateWorkoutProtocol(protocol), [protocol]);
  const timeline = useMemo(
    () => (validation.valid ? generateTimeline(protocol) : null),
    [protocol, validation.valid],
  );

  const setField = <K extends keyof QuickSetupValues>(key: K, value: QuickSetupValues[K]): void => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setFormError(null);
  };

  const normalizedName = values.name.trim() || defaultNameForMode(mode);

  const startTraining = async (): Promise<void> => {
    if (!validation.valid || busy) {
      return;
    }
    setBusy(true);
    void services.audioEngine.unlock();
    const result = await services.workout.startWorkout({
      planId: editingPlanId ?? makeId('quick'),
      planName: normalizedName,
      protocol,
    });
    setBusy(false);
    if (result?.ok) {
      navigate('/player');
    } else {
      setFormError('无法开始训练');
    }
  };

  const savePlan = async (): Promise<void> => {
    if (!validation.valid || busy) {
      return;
    }
    const plan = {
      id: editingPlanId ?? makeId('plan'),
      name: normalizedName,
      protocol,
    };
    const planValidation = validateWorkoutPlan(plan);
    if (!planValidation.valid) {
      setFormError(planValidation.errors.join('；'));
      return;
    }
    setBusy(true);
    const nowWall = Math.floor(Math.max(0, services.clock.wallNow()));
    try {
      if (editingPlanId) {
        await services.storage.updatePlan(plan, nowWall);
      } else {
        await services.storage.createPlan(plan, nowWall);
      }
      services.notifications.notify('训练计划已保存', 'success');
      navigate('/');
    } catch (error) {
      services.notifications.notify(
        error instanceof Error ? error.message : '保存训练计划失败',
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  const totalLabel =
    protocol.kind === 'open' ? '不限时' : formatDurationLabel(timeline?.at(-1)?.endMs ?? 0);

  return (
    <div className="page quick-page">
      <PageHeader eyebrow="QUICK SETUP" title={meta.label} onBack={() => navigate('/')} />

      {loadingPlan ? <p className="muted">正在读取计划…</p> : null}

      <section className={`mode-banner mode-banner--${meta.accent}`}>
        <span className="mode-banner__eyebrow">{protocolKindLabel(protocol.kind)}</span>
        <p>{meta.description}</p>
      </section>

      <div className="form-card">
        <label className="field">
          <span className="field__label">训练名称</span>
          <input
            className="text-input"
            type="text"
            value={values.name}
            maxLength={60}
            placeholder={defaultNameForMode(mode)}
            onChange={(event) => setField('name', event.target.value)}
          />
        </label>

        {modeUsesIntervalFields(mode) ? (
          <>
            <NumberField
              label="轮数"
              value={values.rounds}
              min={1}
              suffix="轮"
              onChange={(rounds) => setField('rounds', rounds)}
            />
            <DurationField
              label="运动时长"
              valueMs={values.workMs}
              stepMs={5_000}
              onChangeMs={(workMs) => setField('workMs', workMs)}
            />
            <DurationField
              label="休息时长"
              valueMs={values.restMs}
              stepMs={5_000}
              onChangeMs={(restMs) => setField('restMs', restMs)}
            />
            <DurationField
              label="准备时间"
              valueMs={values.prepareMs}
              allowZero
              stepMs={5_000}
              onChangeMs={(prepareMs) => setField('prepareMs', prepareMs)}
            />
            {mode === 'custom' ? (
              <p className="form-note">
                需要分组、循环组或更复杂的动作编排？前往
                <button
                  type="button"
                  className="text-link inline-link"
                  onClick={() => navigate('/builder')}
                >
                  训练编辑器
                </button>
                。
              </p>
            ) : null}
          </>
        ) : null}

        {mode === 'emom' ? (
          <>
            <NumberField
              label="轮数（分钟）"
              value={values.rounds}
              min={1}
              suffix="轮"
              onChange={(rounds) => setField('rounds', rounds)}
            />
            <DurationField
              label="每轮时限"
              valueMs={values.intervalMs}
              stepMs={5_000}
              onChangeMs={(intervalMs) => setField('intervalMs', intervalMs)}
            />
            <label className="field">
              <span className="field__label">每轮任务</span>
              <input
                className="text-input"
                type="text"
                value={values.task}
                placeholder="例如：10 波比跳"
                onChange={(event) => setField('task', event.target.value)}
              />
            </label>
            <DurationField
              label="准备时间"
              valueMs={values.prepareMs}
              allowZero
              stepMs={5_000}
              onChangeMs={(prepareMs) => setField('prepareMs', prepareMs)}
            />
          </>
        ) : null}

        {mode === 'amrap' ? (
          <>
            <DurationField
              label="总时长"
              valueMs={values.durationMs}
              stepMs={30_000}
              onChangeMs={(durationMs) => setField('durationMs', durationMs)}
            />
            <label className="field">
              <span className="field__label">训练任务</span>
              <input
                className="text-input"
                type="text"
                value={values.task}
                placeholder="例如：5 引体向上 + 10 俯卧撑"
                onChange={(event) => setField('task', event.target.value)}
              />
            </label>
            <DurationField
              label="准备时间"
              valueMs={values.prepareMs}
              allowZero
              stepMs={5_000}
              onChangeMs={(prepareMs) => setField('prepareMs', prepareMs)}
            />
          </>
        ) : null}

        {mode === 'open' ? (
          <DurationField
            label="准备时间"
            valueMs={values.prepareMs}
            allowZero
            stepMs={5_000}
            onChangeMs={(prepareMs) => setField('prepareMs', prepareMs)}
          />
        ) : null}
      </div>

      <section className="preview-card" aria-label="训练时长预览">
        <div className="preview-card__top">
          <div>
            <p className="eyebrow">TOTAL DURATION</p>
            <p className="preview-card__value">{totalLabel}</p>
          </div>
          <StatusChip tone={validation.valid ? 'success' : 'danger'}>
            {validation.valid ? '配置有效' : '需要修正'}
          </StatusChip>
        </div>
        {!validation.valid ? (
          <ul className="error-list">
            {validation.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            共 {timeline?.length ?? 0} 个时间轴片段，实际时间由训练引擎按绝对时间锚点推进。
          </p>
        )}
        {formError ? <p className="form-error">{formError}</p> : null}
        {protocol.kind === 'open' ? (
          <p className="muted">Open Timer 不设上限，训练过程中可随时结束并查看总结。</p>
        ) : null}
      </section>

      <div className="sticky-actions">
        <button
          type="button"
          className="button button--primary button--large"
          disabled={!validation.valid || busy}
          onClick={() => void startTraining()}
        >
          开始训练
        </button>
        <button
          type="button"
          className="button button--ghost button--large"
          disabled={!validation.valid || busy}
          onClick={() => void savePlan()}
        >
          {editingPlanId ? '更新训练计划' : '保存为训练计划'}
        </button>
      </div>
    </div>
  );
}
