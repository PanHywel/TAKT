import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import type { UiSettings } from '../../services/settings/SettingsService';

export type QuickMode = 'tabata' | 'hiit' | 'boxing' | 'emom' | 'amrap' | 'custom' | 'open';

export interface QuickModeMeta {
  readonly id: QuickMode;
  readonly label: string;
  readonly accent: 'accent' | 'work' | 'rest' | 'ready' | 'danger' | 'neutral';
  readonly description: string;
}

export const QUICK_MODES: readonly QuickModeMeta[] = [
  { id: 'tabata', label: 'Tabata', accent: 'accent', description: '8 轮 · 20秒运动 / 10秒休息' },
  { id: 'hiit', label: 'HIIT', accent: 'work', description: '高强度间歇循环' },
  { id: 'boxing', label: 'Boxing', accent: 'danger', description: '回合制训练 · 运动/休息' },
  { id: 'emom', label: 'EMOM', accent: 'rest', description: '每分钟完成指定任务' },
  { id: 'amrap', label: 'AMRAP', accent: 'ready', description: '固定时间内尽可能多轮' },
  { id: 'custom', label: 'Custom', accent: 'accent', description: '快速设置自定义间歇' },
  { id: 'open', label: 'Open Timer', accent: 'neutral', description: '不限时正计时' },
];

export interface QuickSetupValues {
  readonly name: string;
  readonly rounds: number;
  readonly workMs: number;
  readonly restMs: number;
  readonly prepareMs: number;
  readonly intervalMs: number;
  readonly durationMs: number;
  readonly task: string;
}

export function isQuickMode(value: string | undefined): value is QuickMode {
  return QUICK_MODES.some((mode) => mode.id === value);
}

export function quickModeMeta(mode: QuickMode): QuickModeMeta {
  return QUICK_MODES.find((item) => item.id === mode) ?? QUICK_MODES[0]!;
}

export function defaultNameForMode(mode: QuickMode): string {
  switch (mode) {
    case 'tabata':
      return 'Tabata';
    case 'hiit':
      return 'HIIT 间歇';
    case 'boxing':
      return 'Boxing';
    case 'emom':
      return 'EMOM';
    case 'amrap':
      return 'AMRAP';
    case 'custom':
      return '自定义间歇';
    case 'open':
      return 'Open Timer';
  }
}

export function createDefaultQuickValues(mode: QuickMode, ui: UiSettings): QuickSetupValues {
  const base: QuickSetupValues = {
    name: defaultNameForMode(mode),
    rounds: ui.defaultRounds,
    workMs: ui.defaultWorkMs,
    restMs: ui.defaultRestMs,
    prepareMs: ui.defaultPrepareMs,
    intervalMs: 60_000,
    durationMs: 600_000,
    task: '10 波比跳',
  };
  switch (mode) {
    case 'tabata':
      return { ...base, rounds: 8, workMs: 20_000, restMs: 10_000 };
    case 'hiit':
      return { ...base };
    case 'boxing':
      return {
        ...base,
        rounds: 3,
        workMs: 180_000,
        restMs: 60_000,
        prepareMs: 30_000,
      };
    case 'emom':
      return { ...base, rounds: 10, intervalMs: 60_000, task: '10 波比跳' };
    case 'amrap':
      return {
        ...base,
        durationMs: 600_000,
        task: '5 引体向上 + 10 俯卧撑',
      };
    case 'custom':
      return { ...base };
    case 'open':
      return { ...base };
  }
}

export function buildQuickProtocol(mode: QuickMode, values: QuickSetupValues): WorkoutProtocol {
  switch (mode) {
    case 'tabata':
      return {
        kind: 'tabata',
        rounds: values.rounds,
        workMs: values.workMs,
        restMs: values.restMs,
        prepareMs: values.prepareMs,
      };
    case 'hiit':
    case 'boxing':
      return {
        kind: 'hiit',
        rounds: values.rounds,
        workMs: values.workMs,
        restMs: values.restMs,
        prepareMs: values.prepareMs,
      };
    case 'emom':
      return {
        kind: 'emom',
        rounds: values.rounds,
        intervalMs: values.intervalMs,
        task: values.task,
        prepareMs: values.prepareMs,
      };
    case 'amrap':
      return {
        kind: 'amrap',
        durationMs: values.durationMs,
        task: values.task,
        prepareMs: values.prepareMs,
      };
    case 'custom':
      return {
        kind: 'custom',
        prepareMs: values.prepareMs,
        steps: [],
        groups: [
          {
            repeat: values.rounds,
            restBetweenRoundsMs: 0,
            steps: [
              { phase: 'work', durationMs: values.workMs, label: '运动' },
              { phase: 'rest', durationMs: values.restMs, label: '休息' },
            ],
          },
        ],
      };
    case 'open':
      return { kind: 'open', prepareMs: values.prepareMs };
  }
}

export function quickValuesFromProtocol(
  mode: QuickMode,
  protocol: WorkoutProtocol,
  fallbackName: string,
): QuickSetupValues | null {
  if (mode === 'tabata' && protocol.kind === 'tabata') {
    return {
      name: fallbackName,
      rounds: protocol.rounds,
      workMs: protocol.workMs,
      restMs: protocol.restMs,
      prepareMs: protocol.prepareMs,
      intervalMs: 60_000,
      durationMs: 600_000,
      task: '10 波比跳',
    };
  }
  if ((mode === 'hiit' || mode === 'boxing') && protocol.kind === 'hiit') {
    return {
      name: fallbackName,
      rounds: protocol.rounds,
      workMs: protocol.workMs,
      restMs: protocol.restMs,
      prepareMs: protocol.prepareMs,
      intervalMs: 60_000,
      durationMs: 600_000,
      task: '10 波比跳',
    };
  }
  if (mode === 'emom' && protocol.kind === 'emom') {
    return {
      name: fallbackName,
      rounds: protocol.rounds,
      workMs: 30_000,
      restMs: 15_000,
      prepareMs: protocol.prepareMs,
      intervalMs: protocol.intervalMs,
      durationMs: 600_000,
      task: protocol.task,
    };
  }
  if (mode === 'amrap' && protocol.kind === 'amrap') {
    return {
      name: fallbackName,
      rounds: 10,
      workMs: 30_000,
      restMs: 15_000,
      prepareMs: protocol.prepareMs,
      intervalMs: 60_000,
      durationMs: protocol.durationMs,
      task: protocol.task,
    };
  }
  if (mode === 'custom' && protocol.kind === 'custom') {
    const group = protocol.groups?.[0];
    if (group) {
      const work = group.steps.find((step) => step.phase === 'work');
      const rest = group.steps.find((step) => step.phase === 'rest');
      return {
        name: fallbackName,
        rounds: group.repeat,
        workMs: work?.durationMs ?? 30_000,
        restMs: rest?.durationMs ?? 15_000,
        prepareMs: protocol.prepareMs,
        intervalMs: 60_000,
        durationMs: 600_000,
        task: '10 波比跳',
      };
    }
  }
  if (mode === 'open' && protocol.kind === 'open') {
    return {
      name: fallbackName,
      rounds: 1,
      workMs: 30_000,
      restMs: 15_000,
      prepareMs: protocol.prepareMs,
      intervalMs: 60_000,
      durationMs: 600_000,
      task: '',
    };
  }
  return null;
}

export function modeForSavedPlan(plan: {
  readonly name: string;
  readonly protocol: WorkoutProtocol;
}): QuickMode {
  switch (plan.protocol.kind) {
    case 'tabata':
      return 'tabata';
    case 'hiit':
      return /boxing/i.test(plan.name) ? 'boxing' : 'hiit';
    case 'emom':
      return 'emom';
    case 'amrap':
      return 'amrap';
    case 'custom':
      return 'custom';
    case 'open':
      return 'open';
  }
}
