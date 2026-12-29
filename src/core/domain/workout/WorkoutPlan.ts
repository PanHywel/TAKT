import type { WorkoutProtocol } from '../protocol/WorkoutProtocol';
import { validateWorkoutProtocol } from '../protocol/WorkoutProtocol';
import { invalidResult, isNonBlankString, validResult, type ValidationResult } from '../validation';

export interface WorkoutPlan {
  readonly id: string;
  readonly name: string;
  readonly protocol: WorkoutProtocol;
}

export function validateWorkoutPlan(plan: WorkoutPlan): ValidationResult {
  const errors: string[] = [];

  if (!isNonBlankString(plan.id)) {
    errors.push('id 不能为空字符串');
  }
  if (!isNonBlankString(plan.name)) {
    errors.push('name 不能为空字符串');
  }

  const protocolResult = validateWorkoutProtocol(plan.protocol);
  if (!protocolResult.valid) {
    errors.push(...protocolResult.errors);
  }

  return errors.length === 0 ? validResult() : invalidResult(errors);
}
