import type { WorkoutProtocol, WorkoutProtocolKind } from '../core/domain/protocol/WorkoutProtocol';
import { generateTimeline } from '../core/timer/timeline/generateTimeline';
import type { TimelinePhase, TimelineSegment } from '../core/timer/timeline/TimelineSegment';

function pad2(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, '0');
}

export function formatDurationLabel(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${minutes}:${pad2(seconds)}`;
}

export function formatCountdownMs(remainingMs: number, showTenths = false): string {
  const clamped = Math.max(0, remainingMs);
  if (showTenths && clamped > 0 && clamped < 10_000) {
    const totalTenths = Math.ceil(clamped / 100);
    const seconds = Math.floor(totalTenths / 10);
    const tenths = totalTenths % 10;
    return `${pad2(seconds)}.${tenths}`;
  }
  const totalSeconds = Math.ceil(clamped / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

export function formatElapsedMs(elapsedMs: number, showTenths = false): string {
  const clamped = Math.max(0, elapsedMs);
  const totalSeconds = Math.floor(clamped / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (showTenths) {
    const tenths = Math.floor((clamped % 1_000) / 100);
    return `${pad2(minutes)}:${pad2(seconds)}.${tenths}`;
  }
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

export function formatWallTime(wallMs: number): string {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(wallMs));
  } catch {
    return new Date(wallMs).toLocaleString();
  }
}

export function msToSecondsInput(ms: number): string {
  const seconds = ms / 1_000;
  return Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(3)));
}

export function parseSecondsInput(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  return Math.round(seconds * 1_000);
}

export function formatTimelineRange(startMs: number, endMs: number): string {
  return `${formatDurationLabel(startMs)}–${formatDurationLabel(endMs)}`;
}

export function formatRoundInfo(round: number | null, totalRounds: number | null): string {
  if (round === null) {
    return '';
  }
  if (totalRounds !== null) {
    return `第 ${round} / ${totalRounds} 轮`;
  }
  return `第 ${round} 轮`;
}

export function phaseLabel(phase: TimelinePhase): string {
  switch (phase) {
    case 'ready':
      return '热身';
    case 'work':
      return '运动';
    case 'rest':
      return '休息';
  }
}

/** 面向用户的片段阶段名称：区分热身/运动/休息/组内休息/组间休息/放松。 */
export function segmentPhaseLabel(segment: TimelineSegment): string {
  if (segment.cooldown) {
    return '放松';
  }
  if (segment.phase === 'ready') {
    return '热身';
  }
  if (segment.phase === 'work') {
    return '运动';
  }
  if (segment.restKind === 'between-rounds') {
    return '组间休息';
  }
  if (segment.restKind === 'intra-group') {
    return '组内休息';
  }
  return '休息';
}

export function protocolKindLabel(kind: WorkoutProtocolKind): string {
  switch (kind) {
    case 'tabata':
      return 'Tabata';
    case 'hiit':
      return 'HIIT';
    case 'custom':
      return 'Custom';
    case 'emom':
      return 'EMOM';
    case 'amrap':
      return 'AMRAP';
    case 'open':
      return 'Open Timer';
  }
}

export function protocolDisplayName(protocol: { readonly kind: WorkoutProtocolKind }): string {
  return protocolKindLabel(protocol.kind);
}

export function protocolDurationLabel(protocol: WorkoutProtocol): string {
  if (protocol.kind === 'open') {
    return '不限时';
  }
  const timeline = generateTimeline(protocol);
  return formatDurationLabel(timeline.at(-1)?.endMs ?? 0);
}

export function segmentTitle(segment: TimelineSegment): string {
  if (segment.label !== undefined) {
    const trimmed = segment.label.trim();
    if (segment.cooldown && (trimmed === '' || trimmed === '休息')) {
      return '放松';
    }
    return segment.label;
  }
  if (segment.task !== undefined) {
    return segment.task;
  }
  return segmentPhaseLabel(segment);
}

export function maxRound(timeline: readonly TimelineSegment[]): number | null {
  const rounds = timeline
    .map((segment) => segment.round)
    .filter((round): round is number => round !== null);
  return rounds.length > 0 ? Math.max(...rounds) : null;
}
