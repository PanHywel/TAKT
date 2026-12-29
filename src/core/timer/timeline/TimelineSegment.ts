import type { WorkoutProtocolKind } from '../../domain/protocol/WorkoutProtocol';

export type TimelinePhase = 'ready' | 'work' | 'rest';

/**
 * 统一时间轴片段，区间为半开区间 [startMs, endMs)。
 *
 * - protocol：保留来源协议，避免统一时间轴后丢失协议语义。
 * - round：1 开始；无固定轮次概念的协议（Custom / AMRAP）以及 READY 片段为 null。
 * - task：EMOM / AMRAP 的任务说明。
 */
export interface TimelineSegment {
  readonly id: string;
  readonly protocol: WorkoutProtocolKind;
  readonly phase: TimelinePhase;
  readonly round: number | null;
  readonly startMs: number;
  readonly endMs: number;
  readonly exerciseId?: string;
  readonly label?: string;
  readonly task?: string;
}
