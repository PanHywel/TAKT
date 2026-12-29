import type { WorkoutProtocol } from '../../domain/protocol/WorkoutProtocol';
import { validateWorkoutProtocol } from '../../domain/protocol/WorkoutProtocol';
import type {
  AmrapProgress,
  CompletedSegmentRecord,
  CompletionType,
  WorkoutSession,
} from '../../domain/session/WorkoutSession';
import { isNonBlankString, isNonNegativeInteger, isPositiveInteger } from '../../domain/validation';
import type { TimelinePhase, TimelineSegment } from '../timeline/TimelineSegment';
import { generateTimeline } from '../timeline/generateTimeline';
import { validateTimeline } from '../timeline/validateTimeline';

export const SESSION_SNAPSHOT_VERSION = 1;
export const DEFAULT_SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1_000;

/**
 * 可序列化 Session 快照：
 * - 仅保存 wall 时间锚点与进度，不持久化 performance.now() 等 monotonic 值。
 * - running 快照使用 anchorWallMs；paused 快照使用 pausedAtWallMs。
 */
export interface SessionSnapshot {
  readonly version: typeof SESSION_SNAPSHOT_VERSION;
  readonly sessionId: string;
  readonly workoutPlanId: string;
  readonly protocol: WorkoutProtocol;
  readonly status: 'running' | 'paused';
  readonly segmentIndex: number;
  readonly segmentElapsedMs: number;
  readonly currentSegmentDurationMs: number;
  readonly anchorWallMs: number | null;
  readonly startedAtWallMs: number;
  readonly pausedAtWallMs: number | null;
  readonly totalPausedMs: number;
  readonly completedSegments: readonly CompletedSegmentRecord[];
  readonly amrapProgress: AmrapProgress | null;
  readonly processedEventIds: readonly string[];
  readonly savedAtWallMs: number;
}

export type SnapshotParseFailureReason =
  'INVALID_FORMAT' | 'UNSUPPORTED_VERSION' | 'INVALID_SNAPSHOT';

export type SnapshotParseResult =
  | { readonly ok: true; readonly snapshot: SessionSnapshot }
  | {
      readonly ok: false;
      readonly reason: SnapshotParseFailureReason;
      readonly errors: readonly string[];
    };

function invalidSnapshot(errors: readonly string[]): SnapshotParseResult {
  return { ok: false, reason: 'INVALID_SNAPSHOT', errors };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNonBlankString(value: unknown, field: string, errors: string[]): string | null {
  if (typeof value !== 'string' || !isNonBlankString(value)) {
    errors.push(`${field} 必须是非空字符串`);
    return null;
  }
  return value;
}

function readInteger(
  value: unknown,
  field: string,
  errors: string[],
  options: { positive?: boolean } = {},
): number | null {
  if (options.positive) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      errors.push(`${field} 必须是正整数`);
      return null;
    }
  } else if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    errors.push(`${field} 必须是非负整数`);
    return null;
  }
  return value;
}

/** 根据 Session 当前状态生成快照；非 running/paused 状态返回 null。 */
export function createSessionSnapshot(
  session: WorkoutSession,
  protocol: WorkoutProtocol,
  nowWallMs: number,
): SessionSnapshot | null {
  if (session.status !== 'running' && session.status !== 'paused') {
    return null;
  }
  if (!Number.isFinite(nowWallMs) || nowWallMs < 0) {
    return null;
  }
  if (session.startedAtWallMs === null) {
    return null;
  }
  const savedAtWallMs = Math.floor(nowWallMs);
  const elapsedMs = Math.max(0, session.currentSegmentDurationMs - session.currentRemainingMs);
  if (session.status === 'paused' && session.pausedAtWallMs === null) {
    return null;
  }

  return {
    version: SESSION_SNAPSHOT_VERSION,
    sessionId: session.sessionId,
    workoutPlanId: session.workoutPlanId,
    protocol,
    status: session.status === 'running' ? 'running' : 'paused',
    segmentIndex: session.segmentIndex,
    segmentElapsedMs: elapsedMs,
    currentSegmentDurationMs: session.currentSegmentDurationMs,
    anchorWallMs: session.status === 'running' ? savedAtWallMs : null,
    startedAtWallMs: session.startedAtWallMs,
    pausedAtWallMs: session.status === 'paused' ? session.pausedAtWallMs : null,
    totalPausedMs: session.totalPausedMs,
    completedSegments: session.completedSegments,
    amrapProgress: session.amrapProgress,
    processedEventIds: session.processedEventIds,
    savedAtWallMs,
  };
}

export function serializeSessionSnapshot(snapshot: SessionSnapshot): string {
  return JSON.stringify(snapshot);
}

const VALID_PROTOCOL_KINDS: readonly WorkoutProtocol['kind'][] = [
  'tabata',
  'hiit',
  'custom',
  'emom',
  'amrap',
  'open',
];

function parseCompletedRecord(
  raw: unknown,
  timeline: readonly TimelineSegment[] | null,
  currentSegmentIndex: number | null,
  errors: string[],
): CompletedSegmentRecord | null {
  if (!isRecord(raw)) {
    errors.push('completedSegments 条目必须是对象');
    return null;
  }
  const localErrors: string[] = [];
  const segmentIndex = readInteger(raw.segmentIndex, 'completedSegments.segmentIndex', localErrors);
  const segmentId = readNonBlankString(raw.segmentId, 'completedSegments.segmentId', localErrors);

  let protocolKind: WorkoutProtocol['kind'] | null = null;
  if (
    typeof raw.protocol === 'string' &&
    (VALID_PROTOCOL_KINDS as readonly string[]).includes(raw.protocol)
  ) {
    protocolKind = raw.protocol as WorkoutProtocol['kind'];
  } else {
    localErrors.push('completedSegments.protocol 非法');
  }

  let phase: TimelinePhase | null = null;
  if (raw.phase === 'ready' || raw.phase === 'work' || raw.phase === 'rest') {
    phase = raw.phase;
  } else {
    localErrors.push('completedSegments.phase 必须是 ready/work/rest');
  }

  let round: number | null = null;
  let roundOk = false;
  if (raw.round === null) {
    round = null;
    roundOk = true;
  } else if (typeof raw.round === 'number' && isPositiveInteger(raw.round)) {
    round = raw.round;
    roundOk = true;
  } else {
    localErrors.push('completedSegments.round 必须是 null 或正整数');
  }

  const completionTypeValue = raw.completionType;
  const completionType: CompletionType | null =
    completionTypeValue === 'elapsed' ||
    completionTypeValue === 'skipped' ||
    completionTypeValue === 'adjusted'
      ? completionTypeValue
      : null;
  if (completionType === null) {
    localErrors.push('completedSegments.completionType 非法');
  }
  const actualDurationMs = readInteger(
    raw.actualDurationMs,
    'completedSegments.actualDurationMs',
    localErrors,
  );

  const optionalString = (field: 'task' | 'label' | 'exerciseId'): string | null | undefined => {
    const value = raw[field];
    if (value === undefined) {
      return undefined;
    }
    if (typeof value !== 'string') {
      localErrors.push(`completedSegments.${field} 必须是字符串`);
      return null;
    }
    return value;
  };
  const task = optionalString('task');
  const label = optionalString('label');
  const exerciseId = optionalString('exerciseId');

  if (segmentIndex !== null && timeline) {
    if (segmentIndex >= timeline.length) {
      localErrors.push('completedSegments.segmentIndex 超出时间轴范围');
    } else {
      const timelineSegment = timeline[segmentIndex];
      if (timelineSegment) {
        if (segmentId !== timelineSegment.id) {
          localErrors.push('completedSegments.segmentId 与时间轴不匹配');
        }
        if (protocolKind !== timelineSegment.protocol) {
          localErrors.push('completedSegments.protocol 与时间轴不匹配');
        }
        if (phase !== timelineSegment.phase) {
          localErrors.push('completedSegments.phase 与时间轴不匹配');
        }
        if (round !== timelineSegment.round) {
          localErrors.push('completedSegments.round 与时间轴不匹配');
        }
      }
    }
  }
  if (
    segmentIndex !== null &&
    currentSegmentIndex !== null &&
    segmentIndex >= currentSegmentIndex
  ) {
    localErrors.push('completedSegments.segmentIndex 必须小于当前 segmentIndex');
  }

  if (localErrors.length > 0) {
    errors.push(...localErrors);
    return null;
  }
  if (
    segmentIndex === null ||
    segmentId === null ||
    protocolKind === null ||
    phase === null ||
    !roundOk ||
    completionType === null ||
    actualDurationMs === null ||
    task === null ||
    label === null ||
    exerciseId === null
  ) {
    return null;
  }

  return {
    segmentIndex,
    segmentId,
    protocol: protocolKind,
    phase,
    round,
    ...(task !== undefined ? { task } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(exerciseId !== undefined ? { exerciseId } : {}),
    actualDurationMs,
    completionType,
  };
}

function parseAmrapProgress(raw: unknown, field: string, errors: string[]): AmrapProgress | null {
  if (!isRecord(raw)) {
    errors.push(`${field} 必须是对象`);
    return null;
  }
  const localErrors: string[] = [];
  const completedRounds = readInteger(raw.completedRounds, `${field}.completedRounds`, localErrors);
  if (!isRecord(raw.exerciseProgress)) {
    localErrors.push(`${field}.exerciseProgress 必须是对象`);
  }
  const exerciseProgress: Record<string, number> = {};
  if (isRecord(raw.exerciseProgress)) {
    for (const [key, value] of Object.entries(raw.exerciseProgress)) {
      if (!isNonBlankString(key)) {
        localErrors.push(`${field}.exerciseProgress 动作名不能为空`);
      } else if (typeof value !== 'number' || !isNonNegativeInteger(value)) {
        localErrors.push(`${field}.exerciseProgress.${key} 必须是非负整数`);
      } else {
        exerciseProgress[key] = value;
      }
    }
  }
  if (localErrors.length > 0) {
    errors.push(...localErrors);
    return null;
  }
  if (completedRounds === null) {
    return null;
  }
  return { completedRounds, exerciseProgress };
}

export function parseSessionSnapshot(input: unknown): SnapshotParseResult {
  let value: unknown = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input) as unknown;
    } catch {
      return { ok: false, reason: 'INVALID_FORMAT', errors: ['快照 JSON 解析失败'] };
    }
  }
  if (!isRecord(value)) {
    return { ok: false, reason: 'INVALID_FORMAT', errors: ['快照必须是 JSON 对象'] };
  }
  if (!('version' in value)) {
    return invalidSnapshot(['version 缺失']);
  }
  if (typeof value.version !== 'number' || !Number.isSafeInteger(value.version)) {
    return invalidSnapshot(['version 必须是整数']);
  }
  if (value.version !== SESSION_SNAPSHOT_VERSION) {
    return {
      ok: false,
      reason: 'UNSUPPORTED_VERSION',
      errors: [`不支持的快照版本: ${String(value.version)}`],
    };
  }

  const errors: string[] = [];
  const sessionId = readNonBlankString(value.sessionId, 'sessionId', errors);
  const workoutPlanId = readNonBlankString(value.workoutPlanId, 'workoutPlanId', errors);

  let protocol: WorkoutProtocol | null = null;
  let timeline: readonly TimelineSegment[] | null = null;
  if (!isRecord(value.protocol) || typeof value.protocol.kind !== 'string') {
    errors.push('protocol 结构非法');
  } else {
    try {
      const candidate = value.protocol as unknown as WorkoutProtocol;
      const validation = validateWorkoutProtocol(candidate);
      if (!validation.valid) {
        errors.push(...validation.errors);
      } else {
        const generated = generateTimeline(candidate);
        const timelineValidation = validateTimeline(generated);
        if (!timelineValidation.valid) {
          errors.push(...timelineValidation.errors);
        } else {
          protocol = candidate;
          timeline = generated;
        }
      }
    } catch {
      errors.push('protocol 结构非法');
    }
  }

  let status: 'running' | 'paused' | null = null;
  if (value.status === 'running' || value.status === 'paused') {
    status = value.status;
  } else {
    errors.push('status 必须是 running 或 paused');
  }

  const segmentIndex = readInteger(value.segmentIndex, 'segmentIndex', errors);
  if (segmentIndex !== null && timeline && segmentIndex >= timeline.length) {
    errors.push('segmentIndex 超出时间轴范围');
  }
  const segmentElapsedMs = readInteger(value.segmentElapsedMs, 'segmentElapsedMs', errors);
  const currentSegmentDurationMs = readInteger(
    value.currentSegmentDurationMs,
    'currentSegmentDurationMs',
    errors,
    { positive: true },
  );
  if (
    segmentElapsedMs !== null &&
    currentSegmentDurationMs !== null &&
    segmentElapsedMs >= currentSegmentDurationMs
  ) {
    errors.push('segmentElapsedMs 必须小于 currentSegmentDurationMs');
  }
  const startedAtWallMs = readInteger(value.startedAtWallMs, 'startedAtWallMs', errors);
  const totalPausedMs = readInteger(value.totalPausedMs, 'totalPausedMs', errors);
  const savedAtWallMs = readInteger(value.savedAtWallMs, 'savedAtWallMs', errors);

  let anchorWallMs: number | null = null;
  let pausedAtWallMs: number | null = null;
  if (status === 'running') {
    anchorWallMs = readInteger(value.anchorWallMs, 'anchorWallMs', errors);
    if (value.pausedAtWallMs !== null) {
      errors.push('running 快照的 pausedAtWallMs 必须为 null');
    }
    if (anchorWallMs !== null && savedAtWallMs !== null && anchorWallMs > savedAtWallMs) {
      errors.push('running 快照的 anchorWallMs 不能大于 savedAtWallMs');
    }
  } else if (status === 'paused') {
    if (value.anchorWallMs !== null) {
      errors.push('paused 快照的 anchorWallMs 必须为 null');
    }
    pausedAtWallMs = readInteger(value.pausedAtWallMs, 'pausedAtWallMs', errors);
  }

  let completedSegments: CompletedSegmentRecord[] | null = null;
  if (!Array.isArray(value.completedSegments)) {
    errors.push('completedSegments 必须是数组');
  } else {
    const parsedRecords: CompletedSegmentRecord[] = [];
    const seenSegmentIndexes = new Set<number>();
    let recordsOk = true;
    for (const rawRecord of value.completedSegments) {
      const record = parseCompletedRecord(rawRecord, timeline, segmentIndex, errors);
      if (record === null) {
        recordsOk = false;
      } else if (seenSegmentIndexes.has(record.segmentIndex)) {
        errors.push(`completedSegments 存在重复的 segmentIndex: ${record.segmentIndex}`);
        recordsOk = false;
      } else {
        seenSegmentIndexes.add(record.segmentIndex);
        parsedRecords.push(record);
      }
    }
    if (recordsOk) {
      completedSegments = parsedRecords;
    }
  }

  let amrapProgress: AmrapProgress | null = null;
  if (protocol?.kind === 'amrap') {
    if (value.amrapProgress === null) {
      errors.push('AMRAP 快照必须包含 amrapProgress');
    } else {
      amrapProgress = parseAmrapProgress(value.amrapProgress, 'amrapProgress', errors);
      if (amrapProgress === null && errors.length === 0) {
        errors.push('amrapProgress 结构非法');
      }
    }
  } else if (protocol && value.amrapProgress !== null) {
    errors.push('非 AMRAP 快照的 amrapProgress 必须为 null');
  }

  let processedEventIds: string[] | null = null;
  if (!Array.isArray(value.processedEventIds)) {
    errors.push('processedEventIds 必须是数组');
  } else {
    const ids: string[] = [];
    const seen = new Set<string>();
    let idsOk = true;
    for (const rawId of value.processedEventIds) {
      if (typeof rawId !== 'string' || !isNonBlankString(rawId)) {
        errors.push('processedEventIds 条目必须是非空字符串');
        idsOk = false;
      } else if (seen.has(rawId)) {
        errors.push(`processedEventIds 存在重复: ${rawId}`);
        idsOk = false;
      } else {
        seen.add(rawId);
        ids.push(rawId);
      }
    }
    if (idsOk) {
      processedEventIds = ids;
    }
  }

  if (
    errors.length > 0 ||
    protocol === null ||
    status === null ||
    sessionId === null ||
    workoutPlanId === null ||
    segmentIndex === null ||
    segmentElapsedMs === null ||
    currentSegmentDurationMs === null ||
    startedAtWallMs === null ||
    totalPausedMs === null ||
    savedAtWallMs === null ||
    completedSegments === null ||
    processedEventIds === null ||
    (status === 'running' && anchorWallMs === null) ||
    (status === 'paused' && pausedAtWallMs === null)
  ) {
    return invalidSnapshot(errors.length > 0 ? errors : ['快照字段非法']);
  }

  const snapshot: SessionSnapshot = {
    version: SESSION_SNAPSHOT_VERSION,
    sessionId,
    workoutPlanId,
    protocol,
    status,
    segmentIndex,
    segmentElapsedMs,
    currentSegmentDurationMs,
    anchorWallMs,
    startedAtWallMs,
    pausedAtWallMs,
    totalPausedMs,
    completedSegments,
    amrapProgress,
    processedEventIds,
    savedAtWallMs,
  };
  return { ok: true, snapshot };
}
