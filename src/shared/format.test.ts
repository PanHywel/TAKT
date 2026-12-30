import { describe, expect, it } from 'vitest';

import type { TimelineSegment } from '../core/timer/timeline/TimelineSegment';
import { formatTimelineRange, phaseLabel, segmentPhaseLabel, segmentTitle } from './format';

function segment(overrides: Partial<TimelineSegment> = {}): TimelineSegment {
  return {
    id: 'seg',
    protocol: 'custom',
    phase: 'rest',
    round: null,
    startMs: 0,
    endMs: 10_000,
    ...overrides,
  };
}

describe('时间轴阶段文案', () => {
  it('phaseLabel 将 ready 称为热身', () => {
    expect(phaseLabel('ready')).toBe('热身');
    expect(phaseLabel('work')).toBe('运动');
    expect(phaseLabel('rest')).toBe('休息');
  });

  it('segmentPhaseLabel 区分组内休息、组间休息与放松', () => {
    expect(segmentPhaseLabel(segment({}))).toBe('休息');
    expect(segmentPhaseLabel(segment({ restKind: 'intra-group' }))).toBe('组内休息');
    expect(segmentPhaseLabel(segment({ restKind: 'between-rounds' }))).toBe('组间休息');
    expect(segmentPhaseLabel(segment({ phase: 'ready' }))).toBe('热身');
    expect(segmentPhaseLabel(segment({ cooldown: true }))).toBe('放松');
    expect(segmentPhaseLabel(segment({ phase: 'work' }))).toBe('运动');
  });

  it('segmentTitle 对结尾默认休息显示放松，保留自定义标签', () => {
    expect(segmentTitle(segment({ cooldown: true }))).toBe('放松');
    expect(segmentTitle(segment({ cooldown: true, label: '休息' }))).toBe('放松');
    expect(segmentTitle(segment({ cooldown: true, label: '拉伸' }))).toBe('拉伸');
    expect(segmentTitle(segment({ restKind: 'between-rounds', label: '组间休息' }))).toBe(
      '组间休息',
    );
  });

  it('formatTimelineRange 输出起止区间', () => {
    expect(formatTimelineRange(0, 10_000)).toBe('0:00–0:10');
    expect(formatTimelineRange(65_000, 125_000)).toBe('1:05–2:05');
  });
});
