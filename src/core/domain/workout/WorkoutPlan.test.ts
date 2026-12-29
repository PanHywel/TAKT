import { describe, expect, it } from 'vitest';

import type { WorkoutPlan } from './WorkoutPlan';
import { validateWorkoutPlan } from './WorkoutPlan';

const validPlan: WorkoutPlan = {
  id: 'plan-tabata',
  name: '经典 Tabata',
  protocol: {
    kind: 'tabata',
    rounds: 8,
    workMs: 20_000,
    restMs: 10_000,
    prepareMs: 0,
  },
};

describe('validateWorkoutPlan', () => {
  it('接受合法的训练计划', () => {
    expect(validateWorkoutPlan(validPlan)).toEqual({ valid: true });
  });

  it.each(['', '   '])('拒绝空白计划 id %j', (id) => {
    const result = validateWorkoutPlan({ ...validPlan, id });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors.some((error) => error.includes('id'))).toBe(true);
    }
  });

  it.each(['', '   '])('拒绝空白计划名称 %j', (name) => {
    const result = validateWorkoutPlan({ ...validPlan, name });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors.some((error) => error.includes('name'))).toBe(true);
    }
  });

  it('汇总计划字段与协议错误', () => {
    const result = validateWorkoutPlan({
      ...validPlan,
      id: '',
      protocol: { kind: 'amrap', durationMs: 0, task: '', prepareMs: 0 },
    });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors.some((error) => error.includes('id'))).toBe(true);
      expect(result.errors.some((error) => error.includes('durationMs'))).toBe(true);
      expect(result.errors.some((error) => error.includes('task'))).toBe(true);
    }
  });
});
