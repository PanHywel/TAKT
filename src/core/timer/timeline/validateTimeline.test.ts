import { describe, expect, it } from 'vitest';

import type { TimelineSegment } from './TimelineSegment';
import { validateTimeline } from './validateTimeline';

const validSegments: readonly TimelineSegment[] = [
  {
    id: 'custom-step-1',
    protocol: 'custom',
    phase: 'work',
    round: null,
    startMs: 0,
    endMs: 1_000,
  },
  {
    id: 'custom-step-2',
    protocol: 'custom',
    phase: 'rest',
    round: null,
    startMs: 1_000,
    endMs: 2_000,
  },
];

function errorsFor(segments: readonly TimelineSegment[]): readonly string[] {
  const result = validateTimeline(segments);
  expect(result.valid).toBe(false);
  return result.valid ? [] : result.errors;
}

describe('validateTimeline', () => {
  it('接受连续、无重叠、无空隙的有效时间轴', () => {
    expect(validateTimeline(validSegments)).toEqual({ valid: true });
  });

  it('接受 READY 片段与带轮次的片段', () => {
    expect(
      validateTimeline([
        {
          id: 'tabata-ready',
          protocol: 'tabata',
          phase: 'ready',
          round: null,
          startMs: 0,
          endMs: 1_000,
        },
        {
          id: 'tabata-round-1-work',
          protocol: 'tabata',
          phase: 'work',
          round: 1,
          startMs: 1_000,
          endMs: 2_000,
        },
      ]),
    ).toEqual({ valid: true });
  });

  it('拒绝空时间轴', () => {
    const errors = errorsFor([]);
    expect(errors.some((error) => error.includes('不能为空'))).toBe(true);
  });

  it('拒绝不从 0ms 开始的时间轴', () => {
    const errors = errorsFor([
      { ...validSegments[0]!, startMs: 100, endMs: 1_000 },
      { ...validSegments[1]!, startMs: 1_000, endMs: 2_000 },
    ]);
    expect(errors.some((error) => error.includes('0ms'))).toBe(true);
  });

  it('拒绝存在空隙的时间轴', () => {
    const errors = errorsFor([
      { ...validSegments[0]! },
      { ...validSegments[1]!, startMs: 1_100, endMs: 2_100 },
    ]);
    expect(errors.some((error) => error.includes('空隙'))).toBe(true);
  });

  it('拒绝存在重叠的时间轴', () => {
    const errors = errorsFor([
      { ...validSegments[0]! },
      { ...validSegments[1]!, startMs: 900, endMs: 2_000 },
    ]);
    expect(errors.some((error) => error.includes('重叠'))).toBe(true);
  });

  it('拒绝零时长片段', () => {
    const errors = errorsFor([
      { ...validSegments[0]!, startMs: 0, endMs: 0 },
      { ...validSegments[1]!, startMs: 0, endMs: 2_000 },
    ]);
    expect(errors.some((error) => error.includes('零时长'))).toBe(true);
  });

  it('拒绝负 startMs', () => {
    const errors = errorsFor([{ ...validSegments[0]!, startMs: -1, endMs: 1_000 }]);
    expect(errors.some((error) => error.includes('非负整数'))).toBe(true);
  });

  it('拒绝非整数毫秒', () => {
    const errors = errorsFor([{ ...validSegments[0]!, startMs: 0.5, endMs: 1_000 }]);
    expect(errors.some((error) => error.includes('整数'))).toBe(true);
  });

  it('拒绝空 id 与重复 id', () => {
    const blankIdErrors = errorsFor([{ ...validSegments[0]!, id: '' }, { ...validSegments[1]! }]);
    expect(blankIdErrors.some((error) => error.includes('id'))).toBe(true);

    const duplicateIdErrors = errorsFor([
      { ...validSegments[0]!, id: 'same' },
      { ...validSegments[1]!, id: 'same' },
    ]);
    expect(duplicateIdErrors.some((error) => error.includes('重复'))).toBe(true);
  });

  it('拒绝非法 round 值', () => {
    const errors = errorsFor([{ ...validSegments[0]!, round: 0 }, { ...validSegments[1]! }]);
    expect(errors.some((error) => error.includes('round'))).toBe(true);

    const fractionalErrors = errorsFor([
      { ...validSegments[0]!, round: 1.5 },
      { ...validSegments[1]! },
    ]);
    expect(fractionalErrors.some((error) => error.includes('round'))).toBe(true);
  });
});
