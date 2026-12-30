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
  /** Custom 动作组序号（从 1 开始）；仅分组自定义计划存在。 */
  readonly groupIndex?: number;
  /** Custom 动作组内第几组（从 1 开始）。 */
  readonly groupRound?: number;
  /** 休息片段语义：组内休息 / 组间休息（用于界面清晰区分）。 */
  readonly restKind?: 'intra-group' | 'between-rounds';
  /** 是否为训练末尾的放松/运动后恢复片段。 */
  readonly cooldown?: boolean;
}
