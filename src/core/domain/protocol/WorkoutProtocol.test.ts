import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from './WorkoutProtocol';
import { validateWorkoutProtocol } from './WorkoutProtocol';

function invalidErrors(protocol: WorkoutProtocol): readonly string[] {
  const result = validateWorkoutProtocol(protocol);
  expect(result.valid).toBe(false);
  return result.valid ? [] : result.errors;
}

describe('validateWorkoutProtocol', () => {
  describe('Tabata', () => {
    const validTabata: WorkoutProtocol = {
      kind: 'tabata',
      rounds: 8,
      workMs: 20_000,
      restMs: 10_000,
      prepareMs: 0,
    };

    it('接受标准 8 轮 20s/10s Tabata 配置', () => {
      expect(validateWorkoutProtocol(validTabata)).toEqual({ valid: true });
    });

    it('接受非零准备时间', () => {
      expect(validateWorkoutProtocol({ ...validTabata, prepareMs: 10_000 })).toEqual({
        valid: true,
      });
    });

    it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('拒绝非法轮数 %s', (rounds) => {
      const errors = invalidErrors({ ...validTabata, rounds });
      expect(errors.some((error) => error.includes('rounds'))).toBe(true);
    });

    it.each([0, -1, 1.5, Number.NaN])('拒绝非法 workMs %s', (workMs) => {
      const errors = invalidErrors({ ...validTabata, workMs });
      expect(errors.some((error) => error.includes('workMs'))).toBe(true);
    });

    it.each([0, -1, 1.5, Number.NaN])('拒绝非法 restMs %s', (restMs) => {
      const errors = invalidErrors({ ...validTabata, restMs });
      expect(errors.some((error) => error.includes('restMs'))).toBe(true);
    });

    it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])(
      '拒绝非法 prepareMs %s',
      (prepareMs) => {
        const errors = invalidErrors({ ...validTabata, prepareMs });
        expect(errors.some((error) => error.includes('prepareMs'))).toBe(true);
      },
    );
  });

  describe('HIIT', () => {
    const validHiit: WorkoutProtocol = {
      kind: 'hiit',
      rounds: 4,
      workMs: 40_000,
      restMs: 20_000,
      prepareMs: 5_000,
    };

    it('接受合法 HIIT 配置', () => {
      expect(validateWorkoutProtocol(validHiit)).toEqual({ valid: true });
    });

    it('拒绝零轮数与零时长', () => {
      const errors = invalidErrors({ ...validHiit, rounds: 0, workMs: 0, restMs: 0 });
      expect(errors).toHaveLength(3);
    });
  });

  describe('Custom', () => {
    const validCustom: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 5_000,
      steps: [
        { phase: 'work', durationMs: 30_000, label: '深蹲', exerciseId: 'squat' },
        { phase: 'rest', durationMs: 15_000 },
      ],
    };

    it('接受合法自定义步骤序列', () => {
      expect(validateWorkoutProtocol(validCustom)).toEqual({ valid: true });
    });

    it('拒绝空步骤计划', () => {
      const errors = invalidErrors({ ...validCustom, steps: [] });
      expect(errors.some((error) => error.includes('steps'))).toBe(true);
    });

    it('拒绝零时长或非整数时长步骤', () => {
      const errors = invalidErrors({
        ...validCustom,
        steps: [
          { phase: 'work', durationMs: 0 },
          { phase: 'rest', durationMs: -5 },
          { phase: 'work', durationMs: 10.5 },
        ],
      });
      expect(errors).toHaveLength(3);
      expect(errors[0]).toContain('steps[0].durationMs');
      expect(errors[1]).toContain('steps[1].durationMs');
      expect(errors[2]).toContain('steps[2].durationMs');
    });

    it('拒绝非法 prepareMs', () => {
      const errors = invalidErrors({ ...validCustom, prepareMs: -1 });
      expect(errors.some((error) => error.includes('prepareMs'))).toBe(true);
    });
  });

  describe('EMOM', () => {
    const validEmom: WorkoutProtocol = {
      kind: 'emom',
      rounds: 10,
      intervalMs: 60_000,
      task: '10 波比跳',
      prepareMs: 0,
    };

    it('接受合法 EMOM 配置', () => {
      expect(validateWorkoutProtocol(validEmom)).toEqual({ valid: true });
    });

    it.each([0, -1, 1.5, Number.NaN])('拒绝非法轮数 %s', (rounds) => {
      const errors = invalidErrors({ ...validEmom, rounds });
      expect(errors.some((error) => error.includes('rounds'))).toBe(true);
    });

    it.each([0, -1, 0.5, 60_000.5, Number.NaN])('拒绝非法分钟窗口 %s', (intervalMs) => {
      const errors = invalidErrors({ ...validEmom, intervalMs });
      expect(errors.some((error) => error.includes('intervalMs'))).toBe(true);
    });

    it.each(['', '   ', '\t\n'])('拒绝空白任务 %j', (task) => {
      const errors = invalidErrors({ ...validEmom, task });
      expect(errors.some((error) => error.includes('task'))).toBe(true);
    });

    it('拒绝负 prepareMs', () => {
      const errors = invalidErrors({ ...validEmom, prepareMs: -1 });
      expect(errors.some((error) => error.includes('prepareMs'))).toBe(true);
    });

    it('允许非 60 秒的分钟窗口但不能为零', () => {
      expect(validateWorkoutProtocol({ ...validEmom, intervalMs: 90_000 })).toEqual({
        valid: true,
      });
    });
  });

  describe('AMRAP', () => {
    const validAmrap: WorkoutProtocol = {
      kind: 'amrap',
      durationMs: 600_000,
      task: '5 引体向上 + 10 俯卧撑',
      prepareMs: 10_000,
    };

    it('接受合法 AMRAP 配置', () => {
      expect(validateWorkoutProtocol(validAmrap)).toEqual({ valid: true });
    });

    it.each([0, -1, 600_000.5, Number.NaN])('拒绝非法时间上限 %s', (durationMs) => {
      const errors = invalidErrors({ ...validAmrap, durationMs });
      expect(errors.some((error) => error.includes('durationMs'))).toBe(true);
    });

    it.each(['', '   '])('拒绝空白任务 %j', (task) => {
      const errors = invalidErrors({ ...validAmrap, task });
      expect(errors.some((error) => error.includes('task'))).toBe(true);
    });

    it('拒绝负 prepareMs', () => {
      const errors = invalidErrors({ ...validAmrap, prepareMs: -1 });
      expect(errors.some((error) => error.includes('prepareMs'))).toBe(true);
    });
  });

  it('一次性收集多个字段错误', () => {
    const errors = invalidErrors({
      kind: 'emom',
      rounds: 0,
      intervalMs: 0,
      task: '',
      prepareMs: -1,
    });
    expect(errors.length).toBeGreaterThanOrEqual(4);
  });
});
