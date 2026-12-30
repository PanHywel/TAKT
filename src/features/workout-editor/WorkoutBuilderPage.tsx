import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import type {
  CustomGroup,
  CustomStep,
  WorkoutProtocol,
} from '../../core/domain/protocol/WorkoutProtocol';
import { validateWorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import { validateWorkoutPlan } from '../../core/domain/workout/WorkoutPlan';
import { generateTimeline } from '../../core/timer/timeline/generateTimeline';
import { PageHeader } from '../../design-system/components/PageHeader';
import { ConfirmDialog, DurationField, NumberField } from '../../design-system/components/Controls';
import { Icon } from '../../design-system/components/Icons';
import { useAppServices, useStoreSnapshot } from '../../app/providers/appServicesHooks';
import {
  formatDurationLabel,
  formatTimelineRange,
  msToSecondsInput,
  parseSecondsInput,
  phaseLabel,
  segmentPhaseLabel,
  segmentTitle,
} from '../../shared/format';
import { makeId } from '../../shared/id';
import type { BuilderDraft } from '../../services/storage/BuilderDraftStore';

interface EditableGroup {
  readonly repeat: number;
  readonly restBetweenRoundsMs: number;
  readonly steps: readonly CustomStep[];
}

interface EditableDraft {
  readonly planId: string | null;
  readonly name: string;
  readonly prepareMs: number;
  readonly groups: readonly EditableGroup[];
}

function createDefaultGroups(workMs: number): readonly EditableGroup[] {
  return [
    {
      repeat: 1,
      restBetweenRoundsMs: 0,
      steps: [{ phase: 'work', durationMs: workMs, label: '动作 1' }],
    },
  ];
}

function protocolToDraft(
  planId: string | null,
  name: string,
  protocol: WorkoutProtocol,
): EditableDraft | null {
  if (protocol.kind !== 'custom') {
    return null;
  }
  if (protocol.groups && protocol.groups.length > 0) {
    return {
      planId,
      name,
      prepareMs: protocol.prepareMs,
      groups: protocol.groups.map((group) => ({
        repeat: group.repeat,
        restBetweenRoundsMs: group.restBetweenRoundsMs,
        steps: group.steps.map((step) => ({ ...step })),
      })),
    };
  }
  return {
    planId,
    name,
    prepareMs: protocol.prepareMs,
    groups: [
      {
        repeat: 1,
        restBetweenRoundsMs: 0,
        steps: protocol.steps.map((step) => ({ ...step })),
      },
    ],
  };
}

function buildGroupsProtocol(groups: readonly EditableGroup[]): CustomGroup[] {
  return groups.map((group) => ({
    repeat: group.repeat,
    restBetweenRoundsMs: group.restBetweenRoundsMs,
    steps: group.steps,
  }));
}

function StepDurationInput({
  valueMs,
  onChangeMs,
  label,
}: {
  readonly valueMs: number;
  readonly onChangeMs: (ms: number) => void;
  readonly label: string;
}) {
  return (
    <div className="step-duration">
      <button
        type="button"
        className="stepper__button stepper__button--compact"
        aria-label={`减少${label}时长`}
        disabled={valueMs <= 0}
        onClick={() => onChangeMs(Math.max(0, valueMs - 5_000))}
      >
        −
      </button>
      <div className="stepper__input-wrap stepper__input-wrap--compact">
        <input
          className="stepper__input"
          type="number"
          inputMode="decimal"
          min={0}
          step={1}
          value={msToSecondsInput(valueMs)}
          onChange={(event) => {
            const parsed = parseSecondsInput(event.target.value);
            if (parsed !== null) {
              onChangeMs(parsed);
            }
          }}
        />
        <span className="stepper__unit">秒</span>
      </div>
      <button
        type="button"
        className="stepper__button stepper__button--compact"
        aria-label={`增加${label}时长`}
        onClick={() => onChangeMs(valueMs + 5_000)}
      >
        +
      </button>
    </div>
  );
}

export function WorkoutBuilderPage() {
  const params = useParams<{ planId?: string }>();
  const routePlanId = params.planId ?? null;
  const navigate = useNavigate();
  const services = useAppServices();
  const settingsState = useStoreSnapshot(services.settings);
  const [draft, setDraft] = useState<EditableDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [draftStatus, setDraftStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragSource, setDragSource] = useState<{
    readonly groupIndex: number;
    readonly stepIndex: number;
  } | null>(null);
  const [stepToDelete, setStepToDelete] = useState<{
    readonly groupIndex: number;
    readonly stepIndex: number;
  } | null>(null);
  const latestDraftRef = useRef<EditableDraft | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      const ui = settingsState.ui;
      if (routePlanId) {
        try {
          const plan = await services.storage.getPlan(routePlanId);
          if (cancelled) {
            return;
          }
          if (!plan) {
            services.notifications.notify('训练计划不存在，已新建草稿', 'warning');
          } else {
            const savedDraft = services.draftStore.load();
            if (savedDraft && savedDraft.planId === routePlanId) {
              setDraft({
                planId: savedDraft.planId,
                name: savedDraft.name,
                prepareMs: savedDraft.prepareMs,
                groups: savedDraft.groups,
              });
              setLoading(false);
              return;
            }
            const converted = protocolToDraft(plan.id, plan.name, plan.protocol);
            if (!converted) {
              services.notifications.notify('该计划不是自定义训练，无法在编辑器中打开', 'warning');
            } else {
              setDraft(converted);
              setLoading(false);
              return;
            }
          }
        } catch {
          if (!cancelled) {
            services.notifications.notify('读取训练计划失败', 'error');
          }
        }
      }
      if (cancelled) {
        return;
      }
      const savedDraft = services.draftStore.load();
      if (savedDraft && savedDraft.planId === null) {
        setDraft({
          planId: savedDraft.planId,
          name: savedDraft.name,
          prepareMs: savedDraft.prepareMs,
          groups: savedDraft.groups,
        });
        setDraftStatus('saved');
      } else {
        setDraft({
          planId: null,
          name: '自定义训练',
          prepareMs: ui.defaultPrepareMs,
          groups: createDefaultGroups(ui.defaultWorkMs),
        });
      }
      setLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
    // 仅初始化加载一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routePlanId]);

  const updateDraft = (updater: (previous: EditableDraft) => EditableDraft): void => {
    setDraft((previous) => (previous ? updater(previous) : previous));
    dirtyRef.current = true;
    setDraftStatus('idle');
    setFormError(null);
  };

  const updateGroup = (
    groupIndex: number,
    updater: (group: EditableGroup) => EditableGroup,
  ): void => {
    updateDraft((previous) => ({
      ...previous,
      groups: previous.groups.map((group, index) =>
        index === groupIndex ? updater(group) : group,
      ),
    }));
  };

  const updateStep = (
    groupIndex: number,
    stepIndex: number,
    updater: (step: CustomStep) => CustomStep,
  ): void => {
    updateGroup(groupIndex, (group) => ({
      ...group,
      steps: group.steps.map((step, index) => (index === stepIndex ? updater(step) : step)),
    }));
  };

  const addStep = (groupIndex: number, phase: 'work' | 'rest'): void => {
    updateGroup(groupIndex, (group) => {
      const stepCount = group.steps.length + 1;
      const step: CustomStep =
        phase === 'work'
          ? {
              phase: 'work',
              durationMs: settingsState.ui.defaultWorkMs,
              label: `动作 ${stepCount}`,
            }
          : {
              phase: 'rest',
              durationMs: settingsState.ui.defaultRestMs,
              label: '休息',
            };
      return { ...group, steps: [...group.steps, step] };
    });
  };

  const duplicateStep = (groupIndex: number, stepIndex: number): void => {
    updateGroup(groupIndex, (group) => {
      const source = group.steps[stepIndex];
      if (!source) {
        return group;
      }
      const copy: CustomStep = {
        ...source,
        ...(source.label ? { label: source.label } : {}),
      };
      const steps = [...group.steps];
      steps.splice(stepIndex + 1, 0, copy);
      return { ...group, steps };
    });
  };

  const removeStep = (groupIndex: number, stepIndex: number): void => {
    updateGroup(groupIndex, (group) => ({
      ...group,
      steps: group.steps.filter((_, index) => index !== stepIndex),
    }));
  };

  const moveStepWithinGroup = (groupIndex: number, fromIndex: number, toIndex: number): void => {
    if (fromIndex === toIndex) {
      return;
    }
    updateGroup(groupIndex, (group) => {
      const steps = [...group.steps];
      const [moved] = steps.splice(fromIndex, 1);
      if (!moved) {
        return group;
      }
      steps.splice(toIndex, 0, moved);
      return { ...group, steps };
    });
  };

  const moveStepAcrossGroups = (
    fromGroup: number,
    fromStep: number,
    toGroup: number,
    toStep: number,
  ): void => {
    updateDraft((previous) => {
      const sourceGroup = previous.groups[fromGroup];
      const moved = sourceGroup?.steps[fromStep];
      if (!sourceGroup || !moved) {
        return previous;
      }
      const groups = previous.groups.map((group, index) => {
        if (index === fromGroup) {
          return {
            ...group,
            steps: group.steps.filter((_, stepIndex) => stepIndex !== fromStep),
          };
        }
        if (index === toGroup) {
          const steps = [...group.steps];
          steps.splice(toStep, 0, moved);
          return { ...group, steps };
        }
        return group;
      });
      return { ...previous, groups };
    });
  };

  const dropStep = (targetGroup: number, targetStep: number): void => {
    if (!dragSource) {
      return;
    }
    if (dragSource.groupIndex === targetGroup) {
      moveStepWithinGroup(dragSource.groupIndex, dragSource.stepIndex, targetStep);
    } else {
      moveStepAcrossGroups(dragSource.groupIndex, dragSource.stepIndex, targetGroup, targetStep);
    }
    setDragSource(null);
  };

  const addGroup = (): void => {
    updateDraft((previous) => ({
      ...previous,
      groups: [
        ...previous.groups,
        {
          repeat: 1,
          restBetweenRoundsMs: 0,
          steps: [
            {
              phase: 'work',
              durationMs: settingsState.ui.defaultWorkMs,
              label: `动作 1`,
            },
          ],
        },
      ],
    }));
  };

  const removeGroup = (groupIndex: number): void => {
    updateDraft((previous) =>
      previous.groups.length <= 1
        ? previous
        : { ...previous, groups: previous.groups.filter((_, index) => index !== groupIndex) },
    );
  };

  const protocol = useMemo<WorkoutProtocol | null>(() => {
    if (!draft) {
      return null;
    }
    return {
      kind: 'custom',
      prepareMs: draft.prepareMs,
      steps: [],
      groups: buildGroupsProtocol(draft.groups),
    };
  }, [draft]);

  const validation = useMemo(
    () =>
      protocol ? validateWorkoutProtocol(protocol) : { valid: false as const, errors: ['未加载'] },
    [protocol],
  );
  const timeline = useMemo(
    () => (protocol && validation.valid ? generateTimeline(protocol) : null),
    [protocol, validation.valid],
  );

  useEffect(() => {
    if (!draft) {
      return;
    }
    latestDraftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    if (!draft || !dirtyRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (!latestDraftRef.current) {
        return;
      }
      const current = latestDraftRef.current;
      const stored: BuilderDraft = {
        version: 1,
        planId: current.planId,
        name: current.name,
        prepareMs: current.prepareMs,
        groups: current.groups,
        updatedAtWallMs: Math.floor(Math.max(0, services.clock.wallNow())),
      };
      try {
        services.draftStore.save(stored);
        setDraftStatus('saved');
      } catch {
        setDraftStatus('error');
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [draft, services.clock, services.draftStore]);

  useEffect(() => {
    return () => {
      if (!dirtyRef.current || !latestDraftRef.current) {
        return;
      }
      const current = latestDraftRef.current;
      try {
        services.draftStore.save({
          version: 1,
          planId: current.planId,
          name: current.name,
          prepareMs: current.prepareMs,
          groups: current.groups,
          updatedAtWallMs: Math.floor(Math.max(0, services.clock.wallNow())),
        });
      } catch {
        // 卸载时保存失败无法提示
      }
    };
  }, [services.clock, services.draftStore]);

  if (loading || !draft || !protocol) {
    return (
      <div className="page">
        <PageHeader eyebrow="BUILDER" title="训练编辑器" onBack={() => navigate('/')} />
        <p className="muted">正在加载编辑器…</p>
      </div>
    );
  }

  const normalizedName = draft.name.trim() || '自定义训练';
  const totalDurationMs = timeline?.at(-1)?.endMs ?? 0;
  const previewRestStats = timeline
    ? timeline.reduce(
        (stats, segment) => {
          const durationMs = segment.endMs - segment.startMs;
          if (segment.cooldown) {
            stats.cooldownMs += durationMs;
          } else if (segment.phase === 'ready') {
            stats.warmupMs += durationMs;
          } else if (segment.phase === 'work') {
            stats.workMs += durationMs;
          } else if (segment.restKind === 'between-rounds') {
            stats.betweenRoundRestMs += durationMs;
          } else if (segment.restKind === 'intra-group') {
            stats.intraGroupRestMs += durationMs;
          } else {
            stats.otherRestMs += durationMs;
          }
          return stats;
        },
        {
          warmupMs: 0,
          workMs: 0,
          intraGroupRestMs: 0,
          betweenRoundRestMs: 0,
          otherRestMs: 0,
          cooldownMs: 0,
        },
      )
    : null;

  const savePlan = async (): Promise<void> => {
    if (!validation.valid || busy) {
      return;
    }
    const plan = {
      id: draft.planId ?? makeId('plan'),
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
      if (draft.planId) {
        await services.storage.updatePlan(plan, nowWall);
      } else {
        await services.storage.createPlan(plan, nowWall);
      }
      services.draftStore.clear();
      dirtyRef.current = false;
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

  const startTraining = async (): Promise<void> => {
    if (!validation.valid || busy) {
      return;
    }
    setBusy(true);
    const result = await services.workout.startWorkout({
      planId: draft.planId ?? makeId('custom'),
      planName: normalizedName,
      protocol,
    });
    setBusy(false);
    if (result?.ok) {
      services.draftStore.clear();
      dirtyRef.current = false;
      navigate('/player');
    } else {
      setFormError('无法开始训练');
    }
  };

  return (
    <div className="page builder-page">
      <PageHeader
        eyebrow="WORKOUT BUILDER"
        title={draft.planId ? '编辑训练计划' : '自定义训练编辑器'}
        onBack={() => navigate('/')}
        action={
          draftStatus === 'saved' ? (
            <span className="draft-status">草稿已保存</span>
          ) : draftStatus === 'error' ? (
            <span className="draft-status draft-status--error">草稿保存失败</span>
          ) : null
        }
      />

      <div className="form-card">
        <label className="field">
          <span className="field__label">训练名称</span>
          <input
            className="text-input"
            type="text"
            value={draft.name}
            maxLength={60}
            onChange={(event) => {
              const value = event.target.value;
              updateDraft((previous) => ({ ...previous, name: value }));
            }}
          />
        </label>
        <DurationField
          label="热身时间"
          hint="设为 0 则直接开始训练"
          valueMs={draft.prepareMs}
          allowZero
          stepMs={5_000}
          onChangeMs={(prepareMs) => updateDraft((previous) => ({ ...previous, prepareMs }))}
        />
      </div>

      <div className="builder-groups">
        {draft.groups.map((group, groupIndex) => (
          <section className="builder-group" key={`group-${groupIndex}`}>
            <div className="builder-group__header">
              <div>
                <p className="eyebrow">GROUP {groupIndex + 1}</p>
                <h2>动作组 {groupIndex + 1}</h2>
              </div>
              {draft.groups.length > 1 ? (
                <button
                  type="button"
                  className="icon-button icon-button--small"
                  aria-label={`删除第 ${groupIndex + 1} 个动作组`}
                  onClick={() => removeGroup(groupIndex)}
                >
                  <Icon name="trash" size={18} />
                </button>
              ) : null}
            </div>
            <div className="builder-group__settings">
              <NumberField
                label="组数"
                hint="这组动作重复几组"
                value={group.repeat}
                min={1}
                suffix="组"
                onChange={(repeat) =>
                  updateGroup(groupIndex, (current) => ({ ...current, repeat }))
                }
              />
              <DurationField
                label="组间休息"
                hint="仅在每组之间插入，最后一组后不插入"
                valueMs={group.restBetweenRoundsMs}
                allowZero
                stepMs={5_000}
                onChangeMs={(restBetweenRoundsMs) =>
                  updateGroup(groupIndex, (current) => ({
                    ...current,
                    restBetweenRoundsMs,
                  }))
                }
              />
            </div>

            {group.steps.some((step) => step.phase === 'rest') ||
            (group.repeat > 1 && group.restBetweenRoundsMs > 0) ? (
              <p className="builder-rest-note">
                多段休息会累计：组内休息（含组内结尾休息）每组都会计入；若同时设置组间休息，两者会相邻累计。完整区间与休息时长见下方时间轴预览。
              </p>
            ) : null}

            <div className="builder-steps">
              {group.steps.map((step, stepIndex) => (
                <article
                  key={`step-${groupIndex}-${stepIndex}`}
                  className={`builder-step builder-step--${step.phase} ${
                    dragSource?.groupIndex === groupIndex && dragSource.stepIndex === stepIndex
                      ? 'is-dragging'
                      : ''
                  }`}
                  draggable
                  onDragStart={() => setDragSource({ groupIndex, stepIndex })}
                  onDragEnd={() => setDragSource(null)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    dropStep(groupIndex, stepIndex);
                  }}
                >
                  <div className="builder-step__top">
                    <span className="drag-handle" aria-hidden="true">
                      <Icon name="drag" size={18} />
                    </span>
                    <input
                      className="text-input text-input--compact"
                      type="text"
                      value={step.label ?? ''}
                      placeholder={step.phase === 'work' ? '动作名称' : '组内休息'}
                      aria-label={`第 ${stepIndex + 1} 个步骤名称`}
                      onChange={(event) => {
                        const value = event.target.value;
                        updateStep(groupIndex, stepIndex, (current) => ({
                          ...current,
                          label: value,
                        }));
                      }}
                    />
                  </div>
                  <div className="builder-step__controls">
                    <div className="phase-switch" role="group" aria-label="步骤类型">
                      <button
                        type="button"
                        className={`phase-switch__option ${
                          step.phase === 'work' ? 'is-active-work' : ''
                        }`}
                        aria-pressed={step.phase === 'work'}
                        onClick={() =>
                          updateStep(groupIndex, stepIndex, (current) => ({
                            ...current,
                            phase: 'work',
                          }))
                        }
                      >
                        动作
                      </button>
                      <button
                        type="button"
                        className={`phase-switch__option ${
                          step.phase === 'rest' ? 'is-active-rest' : ''
                        }`}
                        aria-pressed={step.phase === 'rest'}
                        onClick={() =>
                          updateStep(groupIndex, stepIndex, (current) => ({
                            ...current,
                            phase: 'rest',
                          }))
                        }
                      >
                        组内休息
                      </button>
                    </div>
                    <StepDurationInput
                      label={step.label || phaseLabel(step.phase)}
                      valueMs={step.durationMs}
                      onChangeMs={(durationMs) =>
                        updateStep(groupIndex, stepIndex, (current) => ({
                          ...current,
                          durationMs,
                        }))
                      }
                    />
                  </div>
                  <div className="builder-step__actions">
                    <button
                      type="button"
                      className="icon-button icon-button--small"
                      aria-label="上移步骤"
                      disabled={stepIndex === 0}
                      onClick={() => moveStepWithinGroup(groupIndex, stepIndex, stepIndex - 1)}
                    >
                      <Icon name="up" size={18} />
                    </button>
                    <button
                      type="button"
                      className="icon-button icon-button--small"
                      aria-label="下移步骤"
                      disabled={stepIndex === group.steps.length - 1}
                      onClick={() => moveStepWithinGroup(groupIndex, stepIndex, stepIndex + 1)}
                    >
                      <Icon name="down" size={18} />
                    </button>
                    <button
                      type="button"
                      className="icon-button icon-button--small"
                      aria-label="复制步骤"
                      onClick={() => duplicateStep(groupIndex, stepIndex)}
                    >
                      <Icon name="copy" size={18} />
                    </button>
                    <button
                      type="button"
                      className="icon-button icon-button--small icon-button--danger"
                      aria-label="删除步骤"
                      onClick={() => setStepToDelete({ groupIndex, stepIndex })}
                    >
                      <Icon name="trash" size={18} />
                    </button>
                  </div>
                </article>
              ))}
            </div>

            <div className="builder-group__add">
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => addStep(groupIndex, 'work')}
              >
                <Icon name="plus" size={16} /> 添加动作
              </button>
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => addStep(groupIndex, 'rest')}
              >
                <Icon name="plus" size={16} /> 添加组内休息
              </button>
            </div>
          </section>
        ))}
      </div>

      <button type="button" className="button button--ghost add-group-button" onClick={addGroup}>
        <Icon name="plus" size={18} /> 添加动作组
      </button>

      <section className="preview-card" aria-label="训练时间轴预览">
        <div className="preview-card__top">
          <div>
            <p className="eyebrow">TIMELINE PREVIEW</p>
            <p className="preview-card__value">{formatDurationLabel(totalDurationMs)}</p>
          </div>
          <span className="muted">共 {timeline?.length ?? 0} 个片段</span>
        </div>
        {!validation.valid ? (
          <ul className="error-list">
            {validation.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        ) : timeline ? (
          <>
            {previewRestStats ? (
              <div className="timeline-summary" aria-label="时间轴时长汇总">
                {previewRestStats.warmupMs > 0 ? (
                  <span>热身 {formatDurationLabel(previewRestStats.warmupMs)}</span>
                ) : null}
                <span>运动 {formatDurationLabel(previewRestStats.workMs)}</span>
                {previewRestStats.intraGroupRestMs > 0 ? (
                  <span>组内休息 {formatDurationLabel(previewRestStats.intraGroupRestMs)}</span>
                ) : null}
                {previewRestStats.betweenRoundRestMs > 0 ? (
                  <span>组间休息 {formatDurationLabel(previewRestStats.betweenRoundRestMs)}</span>
                ) : null}
                {previewRestStats.otherRestMs > 0 ? (
                  <span>休息 {formatDurationLabel(previewRestStats.otherRestMs)}</span>
                ) : null}
                {previewRestStats.intraGroupRestMs +
                  previewRestStats.betweenRoundRestMs +
                  previewRestStats.otherRestMs >
                0 ? (
                  <span>
                    休息合计{' '}
                    {formatDurationLabel(
                      previewRestStats.intraGroupRestMs +
                        previewRestStats.betweenRoundRestMs +
                        previewRestStats.otherRestMs,
                    )}
                  </span>
                ) : null}
                {previewRestStats.cooldownMs > 0 ? (
                  <span>放松 {formatDurationLabel(previewRestStats.cooldownMs)}</span>
                ) : null}
              </div>
            ) : null}
            <ol className="timeline-list">
              {timeline.map((segment) => {
                const groupMeta =
                  segment.groupIndex !== undefined && segment.groupRound !== undefined
                    ? `动作组 ${segment.groupIndex} · 第 ${segment.groupRound} 组`
                    : null;
                return (
                  <li key={segment.id} className={`timeline-item timeline-item--${segment.phase}`}>
                    <span className="timeline-item__range">
                      {formatTimelineRange(segment.startMs, segment.endMs)}
                    </span>
                    <span className="timeline-item__phase">{segmentPhaseLabel(segment)}</span>
                    <span className="timeline-item__title">
                      <span>{segmentTitle(segment)}</span>
                      {groupMeta ? <span className="timeline-item__meta">{groupMeta}</span> : null}
                    </span>
                    <span className="timeline-item__time">
                      {formatDurationLabel(segment.endMs - segment.startMs)}
                    </span>
                  </li>
                );
              })}
            </ol>
          </>
        ) : null}
        {formError ? <p className="form-error">{formError}</p> : null}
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
          {draft.planId ? '保存修改' : '保存训练计划'}
        </button>
      </div>

      <ConfirmDialog
        open={stepToDelete !== null}
        title="删除这个步骤？"
        description="删除后可在保存前继续调整其他步骤。"
        confirmLabel="删除步骤"
        danger
        onCancel={() => setStepToDelete(null)}
        onConfirm={() => {
          if (stepToDelete) {
            removeStep(stepToDelete.groupIndex, stepToDelete.stepIndex);
          }
          setStepToDelete(null);
        }}
      />
    </div>
  );
}
