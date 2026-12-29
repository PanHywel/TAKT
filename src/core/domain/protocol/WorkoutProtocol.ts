import {
  invalidResult,
  isNonBlankString,
  isNonNegativeInteger,
  isPositiveInteger,
  validResult,
  type ValidationResult,
} from '../validation';

/**
 * 训练协议使用判别联合类型，保留每种协议自身的领域语义。
 * 所有时间字段单位均为毫秒。
 */
export interface TabataProtocol {
  readonly kind: 'tabata';
  readonly rounds: number;
  readonly workMs: number;
  readonly restMs: number;
  readonly prepareMs: number;
}

export interface HiitProtocol {
  readonly kind: 'hiit';
  readonly rounds: number;
  readonly workMs: number;
  readonly restMs: number;
  readonly prepareMs: number;
}

export type CustomStepPhase = 'work' | 'rest';

export interface CustomStep {
  readonly phase: CustomStepPhase;
  readonly durationMs: number;
  readonly label?: string;
  readonly exerciseId?: string;
}

/** 循环组：steps 按 repeat 次循环，轮次之间插入 restBetweenRoundsMs。 */
export interface CustomGroup {
  readonly repeat: number;
  readonly steps: readonly CustomStep[];
  readonly restBetweenRoundsMs: number;
}

export interface CustomProtocol {
  readonly kind: 'custom';
  readonly prepareMs: number;
  readonly steps: readonly CustomStep[];
  readonly groups?: readonly CustomGroup[];
}

/**
 * EMOM（Every Minute on the Minute）：
 * 每个 intervalMs 窗口为一轮，用户需在该窗口内完成 task。
 * 窗口内的动作耗时由用户自行决定，因此不拆分为固定的 work/rest。
 */
export interface EmomProtocol {
  readonly kind: 'emom';
  readonly rounds: number;
  readonly intervalMs: number;
  readonly task: string;
  readonly prepareMs: number;
}

/**
 * AMRAP（As Many Rounds As Possible）：
 * 在 durationMs 时间上限内尽可能完成多轮 task。
 * 轮数不是预先确定的，由完成情况决定。
 */
export interface AmrapProtocol {
  readonly kind: 'amrap';
  readonly durationMs: number;
  readonly task: string;
  readonly prepareMs: number;
}

/**
 * Open Timer：无固定总时长的开放训练（正计时）。
 * 时间轴使用安全整数上限作为开放结束边界，由用户主动结束；不依赖前端计时器。
 */
export interface OpenTimerProtocol {
  readonly kind: 'open';
  readonly prepareMs: number;
}

export type WorkoutProtocol =
  TabataProtocol | HiitProtocol | CustomProtocol | EmomProtocol | AmrapProtocol | OpenTimerProtocol;

export type WorkoutProtocolKind = WorkoutProtocol['kind'];

export class InvalidWorkoutProtocolError extends Error {
  readonly errors: readonly string[];

  constructor(errors: readonly string[]) {
    super(`训练协议非法: ${errors.join('；')}`);
    this.name = 'InvalidWorkoutProtocolError';
    this.errors = errors;
  }
}

function validatePrepareMs(prepareMs: number, errors: string[]): void {
  if (!isNonNegativeInteger(prepareMs)) {
    errors.push('prepareMs 必须是非负整数');
  }
}

function validateIntervalProtocol(protocol: TabataProtocol | HiitProtocol, errors: string[]): void {
  if (!isPositiveInteger(protocol.rounds)) {
    errors.push('rounds 必须是正整数');
  }
  if (!isPositiveInteger(protocol.workMs)) {
    errors.push('workMs 必须是正整数');
  }
  if (!isPositiveInteger(protocol.restMs)) {
    errors.push('restMs 必须是正整数');
  }
  validatePrepareMs(protocol.prepareMs, errors);
}

function validateCustomSteps(steps: readonly CustomStep[], path: string, errors: string[]): void {
  if (!Array.isArray(steps) || steps.length === 0) {
    errors.push(`${path} 不能为空数组`);
    return;
  }
  steps.forEach((step, index) => {
    if (!isPositiveInteger(step.durationMs)) {
      errors.push(`${path}[${index}].durationMs 必须是正整数`);
    }
    if (step.phase !== 'work' && step.phase !== 'rest') {
      errors.push(`${path}[${index}].phase 必须是 work 或 rest`);
    }
  });
}

function validateCustomProtocol(protocol: CustomProtocol, errors: string[]): void {
  validatePrepareMs(protocol.prepareMs, errors);
  if (protocol.groups !== undefined && !Array.isArray(protocol.groups)) {
    errors.push('groups 必须是数组');
  }
  const groups = Array.isArray(protocol.groups) ? protocol.groups : [];
  if (groups.length > 0) {
    groups.forEach((group, index) => {
      if (!isPositiveInteger(group.repeat)) {
        errors.push(`groups[${index}].repeat 必须是正整数`);
      }
      if (!isNonNegativeInteger(group.restBetweenRoundsMs)) {
        errors.push(`groups[${index}].restBetweenRoundsMs 必须是非负整数`);
      }
      validateCustomSteps(group.steps, `groups[${index}].steps`, errors);
    });
    return;
  }
  validateCustomSteps(protocol.steps, 'steps', errors);
}

function validateOpenTimerProtocol(protocol: OpenTimerProtocol, errors: string[]): void {
  validatePrepareMs(protocol.prepareMs, errors);
}

function validateEmomProtocol(protocol: EmomProtocol, errors: string[]): void {
  if (!isPositiveInteger(protocol.rounds)) {
    errors.push('rounds 必须是正整数');
  }
  if (!isPositiveInteger(protocol.intervalMs)) {
    errors.push('intervalMs 必须是正整数');
  }
  if (!isNonBlankString(protocol.task)) {
    errors.push('task 不能为空字符串');
  }
  validatePrepareMs(protocol.prepareMs, errors);
}

function validateAmrapProtocol(protocol: AmrapProtocol, errors: string[]): void {
  if (!isPositiveInteger(protocol.durationMs)) {
    errors.push('durationMs 必须是正整数');
  }
  if (!isNonBlankString(protocol.task)) {
    errors.push('task 不能为空字符串');
  }
  validatePrepareMs(protocol.prepareMs, errors);
}

export function validateWorkoutProtocol(protocol: WorkoutProtocol): ValidationResult {
  const errors: string[] = [];

  switch (protocol.kind) {
    case 'tabata':
    case 'hiit':
      validateIntervalProtocol(protocol, errors);
      break;
    case 'custom':
      validateCustomProtocol(protocol, errors);
      break;
    case 'emom':
      validateEmomProtocol(protocol, errors);
      break;
    case 'amrap':
      validateAmrapProtocol(protocol, errors);
      break;
    case 'open':
      validateOpenTimerProtocol(protocol, errors);
      break;
    default: {
      const unknownProtocol = protocol as unknown as { kind?: unknown };
      errors.push(`不支持的训练协议: ${String(unknownProtocol.kind)}`);
    }
  }

  return errors.length === 0 ? validResult() : invalidResult(errors);
}
