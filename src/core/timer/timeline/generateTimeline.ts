import {
  InvalidWorkoutProtocolError,
  validateWorkoutProtocol,
  type CustomStep,
  type WorkoutProtocol,
} from '../../domain/protocol/WorkoutProtocol';
import type { TimelineSegment } from './TimelineSegment';

export const OPEN_TIMER_END_MS = Number.MAX_SAFE_INTEGER;

/**
 * 将训练协议转换为统一时间轴。
 *
 * 规则：
 * - 所有时间单位为毫秒，片段为半开区间 [startMs, endMs)，从 0ms 开始连续排列。
 * - prepareMs > 0 时在开头生成一个 READY 片段；prepareMs 为 0 时不生成。
 * - Tabata / HIIT：每轮 = WORK + REST（最后一轮后也包含 REST，保证每轮等长）。
 * - Custom：按步骤顺序生成，保留 label / exerciseId。
 * - EMOM：每个 intervalMs 窗口生成一个 WORK 片段并携带 task，不虚构固定 REST。
 * - AMRAP：生成 READY（可选）+ 单个连续 WORK 时间上限窗口并携带 task，不虚构轮次。
 */
export function generateTimeline(protocol: WorkoutProtocol): readonly TimelineSegment[] {
  const validation = validateWorkoutProtocol(protocol);
  if (!validation.valid) {
    throw new InvalidWorkoutProtocolError(validation.errors);
  }

  const segments: TimelineSegment[] = [];
  let cursorMs = 0;

  if (protocol.prepareMs > 0) {
    segments.push({
      id: `${protocol.kind}-ready`,
      protocol: protocol.kind,
      phase: 'ready',
      round: null,
      startMs: 0,
      endMs: protocol.prepareMs,
    });
    cursorMs = protocol.prepareMs;
  }

  switch (protocol.kind) {
    case 'tabata':
    case 'hiit': {
      const protocolKind = protocol.kind;
      for (let round = 1; round <= protocol.rounds; round += 1) {
        const workStartMs = cursorMs;
        const workEndMs = workStartMs + protocol.workMs;
        segments.push({
          id: `${protocolKind}-round-${round}-work`,
          protocol: protocolKind,
          phase: 'work',
          round,
          startMs: workStartMs,
          endMs: workEndMs,
        });

        const restStartMs = workEndMs;
        const restEndMs = restStartMs + protocol.restMs;
        segments.push({
          id: `${protocolKind}-round-${round}-rest`,
          protocol: protocolKind,
          phase: 'rest',
          round,
          startMs: restStartMs,
          endMs: restEndMs,
        });

        cursorMs = restEndMs;
      }
      break;
    }

    case 'custom': {
      const pushCustomStep = (
        step: CustomStep,
        id: string,
        options: {
          readonly labelOverride?: string;
          readonly groupIndex?: number;
          readonly groupRound?: number;
          readonly restKind?: 'intra-group' | 'between-rounds';
        } = {},
      ): void => {
        const startMs = cursorMs;
        const endMs = startMs + step.durationMs;
        const label = options.labelOverride ?? step.label;
        segments.push({
          id,
          protocol: 'custom',
          phase: step.phase,
          round: null,
          startMs,
          endMs,
          ...(label !== undefined ? { label } : {}),
          ...(step.exerciseId !== undefined ? { exerciseId: step.exerciseId } : {}),
          ...(options.groupIndex !== undefined ? { groupIndex: options.groupIndex } : {}),
          ...(options.groupRound !== undefined ? { groupRound: options.groupRound } : {}),
          ...(options.restKind !== undefined ? { restKind: options.restKind } : {}),
        });
        cursorMs = endMs;
      };

      if (protocol.groups && protocol.groups.length > 0) {
        protocol.groups.forEach((group, groupIndex) => {
          for (let round = 1; round <= group.repeat; round += 1) {
            group.steps.forEach((step, stepIndex) => {
              pushCustomStep(step, `custom-g${groupIndex + 1}-r${round}-s${stepIndex + 1}`, {
                groupIndex: groupIndex + 1,
                groupRound: round,
                ...(step.phase === 'rest' ? { restKind: 'intra-group' as const } : {}),
              });
            });
            if (round < group.repeat && group.restBetweenRoundsMs > 0) {
              pushCustomStep(
                { phase: 'rest', durationMs: group.restBetweenRoundsMs },
                `custom-g${groupIndex + 1}-r${round}-rest`,
                {
                  labelOverride: '组间休息',
                  groupIndex: groupIndex + 1,
                  groupRound: round,
                  restKind: 'between-rounds',
                },
              );
            }
          }
        });
      } else {
        protocol.steps.forEach((step, index) => {
          pushCustomStep(step, `custom-step-${index + 1}`);
        });
      }
      break;
    }

    case 'emom': {
      for (let round = 1; round <= protocol.rounds; round += 1) {
        const startMs = cursorMs;
        const endMs = startMs + protocol.intervalMs;
        segments.push({
          id: `emom-round-${round}`,
          protocol: 'emom',
          phase: 'work',
          round,
          startMs,
          endMs,
          task: protocol.task,
        });
        cursorMs = endMs;
      }
      break;
    }

    case 'amrap': {
      segments.push({
        id: 'amrap-work',
        protocol: 'amrap',
        phase: 'work',
        round: null,
        startMs: cursorMs,
        endMs: cursorMs + protocol.durationMs,
        task: protocol.task,
      });
      break;
    }

    case 'open': {
      segments.push({
        id: 'open-work',
        protocol: 'open',
        phase: 'work',
        round: null,
        startMs: cursorMs,
        endMs: OPEN_TIMER_END_MS,
      });
      break;
    }
  }

  const lastIndex = segments.length - 1;
  if (lastIndex >= 0 && segments[lastIndex]?.phase === 'rest') {
    segments[lastIndex] = { ...segments[lastIndex]!, cooldown: true };
  }

  return segments;
}
