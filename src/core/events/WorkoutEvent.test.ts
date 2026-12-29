import { describe, expect, it } from 'vitest';

import type { TimelineSegment } from '../timer/timeline/TimelineSegment';
import {
  READY_ENDING_LEAD_MS,
  createSegmentCompletedEvent,
  createWorkoutCompletedEvent,
  planSegmentEvents,
  type WorkoutEvent,
} from './WorkoutEvent';
import { WorkoutEventScheduler } from './WorkoutEventScheduler';

function segment(overrides: Partial<TimelineSegment> = {}): TimelineSegment {
  return {
    id: 'seg-1',
    protocol: 'custom',
    phase: 'work',
    round: 1,
    startMs: 0,
    endMs: 10_000,
    ...overrides,
  };
}

describe('planSegmentEvents', () => {
  it('为 WORK 片段生成开始、3/2/1 倒数和阶段完成事件', () => {
    const planned = planSegmentEvents('s1', segment(), 0, 10_000);

    expect(planned.map((item) => [item.triggerElapsedMs, item.event.type])).toEqual([
      [0, 'WORK_STARTED'],
      [7_000, 'LAST_THREE_SECONDS'],
      [8_000, 'LAST_THREE_SECONDS'],
      [9_000, 'LAST_THREE_SECONDS'],
      [10_000, 'SEGMENT_COMPLETED'],
    ]);
    expect(planned[0]?.event.id).toBe('s1:work-start:seg-1');
    expect(planned[1]?.event.id).toBe('s1:countdown:seg-1:3');
    expect(planned[2]?.event.id).toBe('s1:countdown:seg-1:2');
    expect(planned[3]?.event.id).toBe('s1:countdown:seg-1:1');
    expect(planned[4]?.event.id).toBe('s1:segment-complete:seg-1');

    const countdown = planned[1]?.event;
    expect(countdown?.type).toBe('LAST_THREE_SECONDS');
    if (countdown?.type === 'LAST_THREE_SECONDS') {
      expect(countdown.secondsRemaining).toBe(3);
    }
    expect(planned[0]?.event).toMatchObject({ sessionId: 's1', round: 1, segmentIndex: 0 });
  });

  it('为 REST 片段生成 REST_STARTED，不生成 WORK_STARTED', () => {
    const planned = planSegmentEvents('s1', segment({ phase: 'rest', id: 'rest-1' }), 1, 5_000);
    expect(planned[0]?.event.type).toBe('REST_STARTED');
    expect(planned[0]?.event.id).toBe('s1:rest-start:rest-1');
    expect(planned.some((item) => item.event.type === 'WORK_STARTED')).toBe(false);
  });

  it('为 READY 片段生成 READY_ENDING（结束前 3 秒），不生成开始事件', () => {
    const planned = planSegmentEvents(
      's1',
      segment({ phase: 'ready', id: 'ready-1', round: null }),
      0,
      10_000,
    );
    const readyEnding = planned.find((item) => item.event.type === 'READY_ENDING');
    expect(readyEnding?.triggerElapsedMs).toBe(10_000 - READY_ENDING_LEAD_MS);
    expect(readyEnding?.event.id).toBe('s1:ready-ending:ready-1');
    expect(
      planned.some(
        (item) => item.event.type === 'WORK_STARTED' || item.event.type === 'REST_STARTED',
      ),
    ).toBe(false);
  });

  it('READY 时长短于 3 秒时 READY_ENDING 在 0ms 触发', () => {
    const planned = planSegmentEvents(
      's1',
      segment({ phase: 'ready', id: 'ready-short', round: null }),
      0,
      2_000,
    );
    const readyEnding = planned.find((item) => item.event.type === 'READY_ENDING');
    expect(readyEnding?.triggerElapsedMs).toBe(0);
  });

  it('短片段只生成有效的倒数事件，零时长边界不出现负触发时间', () => {
    const planned = planSegmentEvents('s1', segment({ id: 'short' }), 0, 2_500);
    expect(planned.map((item) => [item.triggerElapsedMs, item.event.type])).toEqual([
      [0, 'WORK_STARTED'],
      [500, 'LAST_THREE_SECONDS'],
      [1_500, 'LAST_THREE_SECONDS'],
      [2_500, 'SEGMENT_COMPLETED'],
    ]);
    const seconds = planned
      .filter((item) => item.event.type === 'LAST_THREE_SECONDS')
      .map((item) =>
        item.event.type === 'LAST_THREE_SECONDS' ? item.event.secondsRemaining : null,
      );
    expect(seconds).toEqual([2, 1]);
  });

  it('极短片段（< 1 秒）不生成倒数事件', () => {
    const planned = planSegmentEvents('s1', segment({ id: 'tiny' }), 0, 500);
    expect(planned.map((item) => item.event.type)).toEqual(['WORK_STARTED', 'SEGMENT_COMPLETED']);
  });

  it('恰好 3 秒的片段在 0ms 触发 3 秒倒数，且开始事件排在前', () => {
    const planned = planSegmentEvents('s1', segment({ id: 'exact3' }), 0, 3_000);
    expect(planned.map((item) => [item.triggerElapsedMs, item.event.type])).toEqual([
      [0, 'WORK_STARTED'],
      [0, 'LAST_THREE_SECONDS'],
      [1_000, 'LAST_THREE_SECONDS'],
      [2_000, 'LAST_THREE_SECONDS'],
      [3_000, 'SEGMENT_COMPLETED'],
    ]);
    const firstCountdown = planned[1]?.event;
    if (firstCountdown?.type === 'LAST_THREE_SECONDS') {
      expect(firstCountdown.secondsRemaining).toBe(3);
    }
  });

  it('保留 task/label 语义元数据', () => {
    const emom = segment({
      id: 'emom-round-1',
      protocol: 'emom',
      round: 1,
      task: '10 波比跳',
      label: '波比跳',
    });
    const planned = planSegmentEvents('s1', emom, 0, 60_000);
    expect(planned[0]?.event).toMatchObject({ task: '10 波比跳', label: '波比跳' });
  });

  it('每个事件的 id 在同一片段内唯一', () => {
    const planned = planSegmentEvents('s1', segment(), 0, 10_000);
    const ids = planned.map((item) => item.event.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('手动完成事件', () => {
  it('createSegmentCompletedEvent 使用与计划事件一致的稳定 id', () => {
    const event = createSegmentCompletedEvent('s1', segment(), 0);
    expect(event.id).toBe('s1:segment-complete:seg-1');
    expect(event.type).toBe('SEGMENT_COMPLETED');
  });

  it('createWorkoutCompletedEvent 生成独立完成事件', () => {
    const event = createWorkoutCompletedEvent('s1', segment({ id: 'last' }), 2);
    expect(event.id).toBe('s1:workout-complete');
    expect(event.type).toBe('WORKOUT_COMPLETED');
    expect(event.segmentIndex).toBe(2);
  });
});

describe('WorkoutEventScheduler', () => {
  const event: WorkoutEvent = createWorkoutCompletedEvent('s1', segment(), 0);

  it('基于已处理 id 去重并保持插入顺序', () => {
    const scheduler = new WorkoutEventScheduler(['s1:old']);
    expect(scheduler.hasProcessed('s1:old')).toBe(true);
    expect(scheduler.accept(event)).toBe(true);
    expect(scheduler.accept(event)).toBe(false);
    scheduler.markProcessed('s1:manual');
    expect(scheduler.getProcessedEventIds()).toEqual(['s1:old', event.id, 's1:manual']);
  });

  it('向多个监听器派发并从监听器异常中隔离', () => {
    const scheduler = new WorkoutEventScheduler();
    const received: string[] = [];
    scheduler.addEventListener(() => {
      throw new Error('listener 失败');
    });
    scheduler.addEventListener((item) => received.push(item.id));

    expect(() => scheduler.dispatch([event])).not.toThrow();
    expect(received).toEqual([event.id]);

    const second: WorkoutEvent = createSegmentCompletedEvent('s1', segment(), 0);
    scheduler.dispatch([second]);
    expect(received).toEqual([event.id, second.id]);
  });

  it('addEventListener 返回取消订阅函数', () => {
    const scheduler = new WorkoutEventScheduler();
    const received: string[] = [];
    const unsubscribe = scheduler.addEventListener((item) => received.push(item.id));
    unsubscribe();
    scheduler.dispatch([event]);
    expect(received).toEqual([]);
  });
});
