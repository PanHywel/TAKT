import { describe, expect, it } from 'vitest';

import {
  InvalidWorkoutProtocolError,
  type WorkoutProtocol,
} from '../../domain/protocol/WorkoutProtocol';
import { generateTimeline } from './generateTimeline';
import type { TimelineSegment } from './TimelineSegment';
import { validateTimeline } from './validateTimeline';

function expectContiguousValidTimeline(segments: readonly TimelineSegment[]): void {
  expect(segments.length).toBeGreaterThan(0);
  const first = segments[0];
  if (!first) {
    throw new Error('时间轴为空');
  }
  expect(first.startMs).toBe(0);

  for (const [index, segment] of segments.entries()) {
    expect(segment.endMs).toBeGreaterThan(segment.startMs);
    if (index > 0) {
      const previous = segments[index - 1];
      expect(previous).toBeDefined();
      expect(segment.startMs).toBe(previous?.endMs);
    }
  }
  expect(validateTimeline(segments)).toEqual({ valid: true });
}

function expectUniqueIds(segments: readonly TimelineSegment[]): void {
  const ids = segments.map((segment) => segment.id);
  expect(new Set(ids).size).toBe(ids.length);
}

describe('generateTimeline', () => {
  describe('Tabata', () => {
    const protocol: WorkoutProtocol = {
      kind: 'tabata',
      rounds: 8,
      workMs: 20_000,
      restMs: 10_000,
      prepareMs: 0,
    };

    it('生成 8 轮 20s 运动 + 10s 休息，总时长 4 分钟', () => {
      const timeline = generateTimeline(protocol);

      expect(timeline).toHaveLength(16);
      expect(timeline[0]).toEqual({
        id: 'tabata-round-1-work',
        protocol: 'tabata',
        phase: 'work',
        round: 1,
        startMs: 0,
        endMs: 20_000,
      });
      expect(timeline[1]).toEqual({
        id: 'tabata-round-1-rest',
        protocol: 'tabata',
        phase: 'rest',
        round: 1,
        startMs: 20_000,
        endMs: 30_000,
      });
      expect(timeline[14]).toMatchObject({
        phase: 'work',
        round: 8,
        startMs: 210_000,
        endMs: 230_000,
      });
      expect(timeline[15]).toMatchObject({
        phase: 'rest',
        round: 8,
        startMs: 230_000,
        endMs: 240_000,
      });
      expect(timeline.at(-1)?.endMs).toBe(240_000);
      expectUniqueIds(timeline);
      expectContiguousValidTimeline(timeline);
    });

    it('prepareMs 为 0 时不生成 READY 片段', () => {
      const timeline = generateTimeline({ ...protocol, prepareMs: 0 });
      expect(timeline.some((segment) => segment.phase === 'ready')).toBe(false);
    });

    it('prepareMs > 0 时在时间轴开头生成 READY 片段', () => {
      const timeline = generateTimeline({ ...protocol, prepareMs: 10_000 });

      expect(timeline).toHaveLength(17);
      expect(timeline[0]).toEqual({
        id: 'tabata-ready',
        protocol: 'tabata',
        phase: 'ready',
        round: null,
        startMs: 0,
        endMs: 10_000,
      });
      expect(timeline[1]).toMatchObject({
        phase: 'work',
        round: 1,
        startMs: 10_000,
        endMs: 30_000,
      });
      expect(timeline.at(-1)?.endMs).toBe(250_000);
      expectContiguousValidTimeline(timeline);
    });
  });

  describe('HIIT', () => {
    it('生成准备段 + 多轮 work/rest 片段，总时长准确', () => {
      const timeline = generateTimeline({
        kind: 'hiit',
        rounds: 3,
        workMs: 40_000,
        restMs: 20_000,
        prepareMs: 5_000,
      });

      expect(timeline).toHaveLength(7);
      expect(timeline[0]).toEqual({
        id: 'hiit-ready',
        protocol: 'hiit',
        phase: 'ready',
        round: null,
        startMs: 0,
        endMs: 5_000,
      });
      expect(timeline[1]).toMatchObject({
        id: 'hiit-round-1-work',
        phase: 'work',
        round: 1,
        startMs: 5_000,
        endMs: 45_000,
      });
      expect(timeline[6]).toMatchObject({
        id: 'hiit-round-3-rest',
        phase: 'rest',
        round: 3,
        startMs: 165_000,
        endMs: 185_000,
      });
      expect(timeline.at(-1)?.endMs).toBe(185_000);
      expectUniqueIds(timeline);
      expectContiguousValidTimeline(timeline);
    });
  });

  describe('Custom', () => {
    it('按顺序生成自定义步骤并保留 label 与 exerciseId', () => {
      const timeline = generateTimeline({
        kind: 'custom',
        prepareMs: 5_000,
        steps: [
          { phase: 'work', durationMs: 30_000, label: '深蹲', exerciseId: 'squat' },
          { phase: 'rest', durationMs: 15_000 },
        ],
      });

      expect(timeline).toHaveLength(3);
      expect(timeline[0]).toEqual({
        id: 'custom-ready',
        protocol: 'custom',
        phase: 'ready',
        round: null,
        startMs: 0,
        endMs: 5_000,
      });
      expect(timeline[1]).toEqual({
        id: 'custom-step-1',
        protocol: 'custom',
        phase: 'work',
        round: null,
        startMs: 5_000,
        endMs: 35_000,
        label: '深蹲',
        exerciseId: 'squat',
      });
      expect(timeline[2]).toEqual({
        id: 'custom-step-2',
        protocol: 'custom',
        phase: 'rest',
        round: null,
        cooldown: true,
        startMs: 35_000,
        endMs: 50_000,
      });
      expect(timeline.at(-1)?.endMs).toBe(50_000);
      expectUniqueIds(timeline);
      expectContiguousValidTimeline(timeline);
    });

    it('prepareMs 为 0 时从第一个步骤直接开始', () => {
      const timeline = generateTimeline({
        kind: 'custom',
        prepareMs: 0,
        steps: [{ phase: 'work', durationMs: 10_000 }],
      });

      expect(timeline).toHaveLength(1);
      expect(timeline[0]).toMatchObject({
        id: 'custom-step-1',
        phase: 'work',
        startMs: 0,
        endMs: 10_000,
      });
      expectContiguousValidTimeline(timeline);
    });
  });

  describe('EMOM', () => {
    const protocol: WorkoutProtocol = {
      kind: 'emom',
      rounds: 3,
      intervalMs: 60_000,
      task: '10 波比跳',
      prepareMs: 0,
    };

    it('每个窗口生成一个带任务语义的 WORK 片段，不虚构固定 rest', () => {
      const timeline = generateTimeline(protocol);

      expect(timeline).toHaveLength(3);
      expect(timeline).toEqual([
        {
          id: 'emom-round-1',
          protocol: 'emom',
          phase: 'work',
          round: 1,
          startMs: 0,
          endMs: 60_000,
          task: '10 波比跳',
        },
        {
          id: 'emom-round-2',
          protocol: 'emom',
          phase: 'work',
          round: 2,
          startMs: 60_000,
          endMs: 120_000,
          task: '10 波比跳',
        },
        {
          id: 'emom-round-3',
          protocol: 'emom',
          phase: 'work',
          round: 3,
          startMs: 120_000,
          endMs: 180_000,
          task: '10 波比跳',
        },
      ]);
      expect(timeline.some((segment) => segment.phase === 'rest')).toBe(false);
      expect(timeline.at(-1)?.endMs).toBe(180_000);
      expectContiguousValidTimeline(timeline);
    });

    it('包含准备时间时窗口从准备段之后开始，总时长准确', () => {
      const timeline = generateTimeline({ ...protocol, prepareMs: 15_000 });

      expect(timeline).toHaveLength(4);
      expect(timeline[0]).toEqual({
        id: 'emom-ready',
        protocol: 'emom',
        phase: 'ready',
        round: null,
        startMs: 0,
        endMs: 15_000,
      });
      expect(timeline[1]).toMatchObject({
        id: 'emom-round-1',
        round: 1,
        startMs: 15_000,
        endMs: 75_000,
      });
      expect(timeline.at(-1)?.endMs).toBe(195_000);
      expectContiguousValidTimeline(timeline);
    });

    it('支持非 60 秒窗口且保持连续', () => {
      const timeline = generateTimeline({ ...protocol, intervalMs: 90_000 });
      expect(timeline.map((segment) => [segment.startMs, segment.endMs])).toEqual([
        [0, 90_000],
        [90_000, 180_000],
        [180_000, 270_000],
      ]);
      expectContiguousValidTimeline(timeline);
    });
  });

  describe('AMRAP', () => {
    it('生成 READY + 单个连续时间上限窗口，不虚构轮次', () => {
      const timeline = generateTimeline({
        kind: 'amrap',
        durationMs: 600_000,
        task: '5 引体向上 + 10 俯卧撑',
        prepareMs: 10_000,
      });

      expect(timeline).toHaveLength(2);
      expect(timeline[0]).toEqual({
        id: 'amrap-ready',
        protocol: 'amrap',
        phase: 'ready',
        round: null,
        startMs: 0,
        endMs: 10_000,
      });
      expect(timeline[1]).toEqual({
        id: 'amrap-work',
        protocol: 'amrap',
        phase: 'work',
        round: null,
        startMs: 10_000,
        endMs: 610_000,
        task: '5 引体向上 + 10 俯卧撑',
      });
      expect(timeline.at(-1)?.endMs).toBe(610_000);
      expectContiguousValidTimeline(timeline);
    });

    it('prepareMs 为 0 时只有一个连续 WORK 片段', () => {
      const timeline = generateTimeline({
        kind: 'amrap',
        durationMs: 300_000,
        task: '徒手深蹲',
        prepareMs: 0,
      });

      expect(timeline).toHaveLength(1);
      expect(timeline[0]).toMatchObject({
        id: 'amrap-work',
        phase: 'work',
        round: null,
        startMs: 0,
        endMs: 300_000,
        task: '徒手深蹲',
      });
      expectContiguousValidTimeline(timeline);
    });
  });

  describe('确定性与非法输入', () => {
    it('相同输入多次生成完全一致的时间轴', () => {
      const protocol: WorkoutProtocol = {
        kind: 'hiit',
        rounds: 2,
        workMs: 1_000,
        restMs: 500,
        prepareMs: 100,
      };

      const first = generateTimeline(protocol);
      const second = generateTimeline({ ...protocol });

      expect(first).toEqual(second);
      expect(first).not.toBe(second);
    });

    it('拒绝非法协议并抛出包含错误列表的异常', () => {
      expect(() =>
        generateTimeline({
          kind: 'tabata',
          rounds: 0,
          workMs: 20_000,
          restMs: 10_000,
          prepareMs: 0,
        }),
      ).toThrow(InvalidWorkoutProtocolError);

      try {
        generateTimeline({
          kind: 'emom',
          rounds: 3,
          intervalMs: 0,
          task: '  ',
          prepareMs: 0,
        });
        throw new Error('应当抛出异常');
      } catch (error) {
        expect(error).toBeInstanceOf(InvalidWorkoutProtocolError);
        if (error instanceof InvalidWorkoutProtocolError) {
          expect(error.errors.some((item) => item.includes('intervalMs'))).toBe(true);
          expect(error.errors.some((item) => item.includes('task'))).toBe(true);
        }
      }
    });

    it('拒绝空 Custom 计划', () => {
      expect(() => generateTimeline({ kind: 'custom', prepareMs: 0, steps: [] })).toThrow(
        InvalidWorkoutProtocolError,
      );
    });
  });
});
