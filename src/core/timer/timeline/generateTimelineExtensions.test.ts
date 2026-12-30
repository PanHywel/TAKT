import { describe, expect, it } from 'vitest';

import { generateTimeline, OPEN_TIMER_END_MS } from './generateTimeline';
import { validateTimeline } from './validateTimeline';

describe('Open Timer 时间轴', () => {
  it('生成可选 READY + 开放 WORK 片段并使用安全整数上限', () => {
    const timeline = generateTimeline({ kind: 'open', prepareMs: 5_000 });
    expect(timeline).toHaveLength(2);
    expect(timeline[0]).toMatchObject({
      id: 'open-ready',
      phase: 'ready',
      startMs: 0,
      endMs: 5_000,
    });
    expect(timeline[1]).toEqual({
      id: 'open-work',
      protocol: 'open',
      phase: 'work',
      round: null,
      startMs: 5_000,
      endMs: OPEN_TIMER_END_MS,
    });
    expect(validateTimeline(timeline)).toEqual({ valid: true });
  });

  it('prepareMs 为 0 时只生成开放 WORK 片段', () => {
    const timeline = generateTimeline({ kind: 'open', prepareMs: 0 });
    expect(timeline).toHaveLength(1);
    expect(timeline[0]).toMatchObject({
      id: 'open-work',
      startMs: 0,
      endMs: OPEN_TIMER_END_MS,
    });
  });
});

describe('Custom 分组/循环组时间轴', () => {
  it('按循环次数展开步骤并在轮次间插入组间休息', () => {
    const timeline = generateTimeline({
      kind: 'custom',
      prepareMs: 2_000,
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
    });

    expect(timeline).toHaveLength(6);
    expect(timeline[0]).toMatchObject({ id: 'custom-ready', endMs: 2_000 });
    expect(timeline[1]).toMatchObject({
      id: 'custom-g1-r1-s1',
      phase: 'work',
      label: '深蹲',
      startMs: 2_000,
      endMs: 12_000,
    });
    expect(timeline[2]).toMatchObject({ id: 'custom-g1-r1-s2', phase: 'rest' });
    expect(timeline[3]).toMatchObject({
      id: 'custom-g1-r1-rest',
      phase: 'rest',
      label: '组间休息',
      startMs: 17_000,
      endMs: 20_000,
    });
    expect(timeline[4]).toMatchObject({ id: 'custom-g1-r2-s1', startMs: 20_000 });
    expect(timeline[5]).toMatchObject({
      id: 'custom-g1-r2-s2',
      endMs: 35_000,
    });
    expect(timeline.every((segment) => segment.round === null)).toBe(true);
    expect(new Set(timeline.map((segment) => segment.id)).size).toBe(timeline.length);
    expect(validateTimeline(timeline)).toEqual({ valid: true });
  });

  it('仅一轮或组间休息为 0 时不插入组间休息', () => {
    const once = generateTimeline({
      kind: 'custom',
      prepareMs: 0,
      steps: [],
      groups: [
        {
          repeat: 1,
          restBetweenRoundsMs: 3_000,
          steps: [{ phase: 'work', durationMs: 1_000 }],
        },
      ],
    });
    expect(once).toHaveLength(1);

    const zeroRest = generateTimeline({
      kind: 'custom',
      prepareMs: 0,
      steps: [],
      groups: [
        {
          repeat: 2,
          restBetweenRoundsMs: 0,
          steps: [{ phase: 'work', durationMs: 1_000 }],
        },
      ],
    });
    expect(zeroRest).toHaveLength(2);
    expect(zeroRest.some((segment) => segment.id.endsWith('-rest'))).toBe(false);
  });
});

describe('Custom 动作组语义与放松阶段', () => {
  it('为动作组片段附加组/轮信息并区分组内休息与组间休息', () => {
    const timeline = generateTimeline({
      kind: 'custom',
      prepareMs: 0,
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
    });
    expect(timeline[0]).toMatchObject({
      id: 'custom-g1-r1-s1',
      groupIndex: 1,
      groupRound: 1,
      phase: 'work',
    });
    expect(timeline[1]).toMatchObject({
      id: 'custom-g1-r1-s2',
      groupIndex: 1,
      groupRound: 1,
      phase: 'rest',
      restKind: 'intra-group',
    });
    expect(timeline[2]).toMatchObject({
      id: 'custom-g1-r1-rest',
      groupIndex: 1,
      groupRound: 1,
      phase: 'rest',
      label: '组间休息',
      restKind: 'between-rounds',
    });
    expect(timeline[3]).toMatchObject({
      id: 'custom-g1-r2-s1',
      groupIndex: 1,
      groupRound: 2,
    });
    expect(timeline[4]).toMatchObject({
      id: 'custom-g1-r2-s2',
      groupIndex: 1,
      groupRound: 2,
      cooldown: true,
    });
  });

  it('默认协议最后一段为休息时都标记为放松', () => {
    const tabata = generateTimeline({
      kind: 'tabata',
      rounds: 2,
      workMs: 20_000,
      restMs: 10_000,
      prepareMs: 0,
    });
    expect(tabata.at(-1)).toMatchObject({
      id: 'tabata-round-2-rest',
      phase: 'rest',
      cooldown: true,
    });
    expect(tabata[1]).not.toHaveProperty('cooldown');
  });
});
