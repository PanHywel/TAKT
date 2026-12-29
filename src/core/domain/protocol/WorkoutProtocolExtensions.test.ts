import { describe, expect, it } from 'vitest';

import type { WorkoutProtocol } from './WorkoutProtocol';
import { validateWorkoutProtocol } from './WorkoutProtocol';

describe('扩展协议校验：Open Timer 与 Custom 分组', () => {
  it('接受合法 Open Timer 与分组 Custom 配置', () => {
    expect(validateWorkoutProtocol({ kind: 'open', prepareMs: 0 })).toEqual({ valid: true });
    expect(
      validateWorkoutProtocol({
        kind: 'custom',
        prepareMs: 5_000,
        steps: [],
        groups: [
          {
            repeat: 2,
            restBetweenRoundsMs: 3_000,
            steps: [
              { phase: 'work', durationMs: 10_000, label: '深蹲' },
              { phase: 'rest', durationMs: 5_000 },
            ],
          },
        ],
      }),
    ).toEqual({ valid: true });
  });

  it('拒绝非法 Open Timer 准备时间', () => {
    for (const prepareMs of [-1, 1.5, Number.NaN]) {
      const result = validateWorkoutProtocol({ kind: 'open', prepareMs });
      expect(result.valid).toBe(false);
    }
  });

  it('拒绝非法 Custom 分组', () => {
    const invalid: WorkoutProtocol = {
      kind: 'custom',
      prepareMs: 0,
      steps: [],
      groups: [
        {
          repeat: 0,
          restBetweenRoundsMs: -1,
          steps: [],
        },
        {
          repeat: 1,
          restBetweenRoundsMs: 0,
          steps: [{ phase: 'work', durationMs: 0 }],
        },
      ],
    };
    const result = validateWorkoutProtocol(invalid);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors.some((error) => error.includes('groups[0].repeat'))).toBe(true);
      expect(result.errors.some((error) => error.includes('groups[0].restBetweenRoundsMs'))).toBe(
        true,
      );
      expect(result.errors.some((error) => error.includes('groups[0].steps'))).toBe(true);
      expect(result.errors.some((error) => error.includes('groups[1].steps[0].durationMs'))).toBe(
        true,
      );
    }
  });
});
