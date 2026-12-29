import {
  invalidResult,
  isNonBlankString,
  isNonNegativeInteger,
  isPositiveInteger,
  validResult,
  type ValidationResult,
} from '../../domain/validation';
import type { TimelineSegment } from './TimelineSegment';

export function validateTimeline(segments: readonly TimelineSegment[]): ValidationResult {
  if (segments.length === 0) {
    return invalidResult(['时间轴不能为空']);
  }

  const errors: string[] = [];
  const seenIds = new Set<string>();

  segments.forEach((segment, index) => {
    const label = `第 ${index + 1} 个片段`;

    if (!isNonBlankString(segment.id)) {
      errors.push(`${label} id 不能为空字符串`);
    } else if (seenIds.has(segment.id)) {
      errors.push(`${label} id 重复: ${segment.id}`);
    } else {
      seenIds.add(segment.id);
    }

    if (!isNonNegativeInteger(segment.startMs)) {
      errors.push(`${label} startMs 必须是非负整数`);
    }
    if (!Number.isInteger(segment.endMs) || segment.endMs <= segment.startMs) {
      errors.push(`${label} endMs 必须是大于 startMs 的整数（片段不能为零时长）`);
    }
    if (segment.round !== null && !isPositiveInteger(segment.round)) {
      errors.push(`${label} round 必须是 null 或正整数`);
    }

    if (index === 0) {
      if (segment.startMs !== 0) {
        errors.push('第 1 个片段必须从 0ms 开始');
      }
      return;
    }

    const previous = segments[index - 1];
    if (!previous) {
      return;
    }
    if (segment.startMs < previous.endMs) {
      errors.push(`${label} startMs 小于上一片段 endMs（存在重叠）`);
    } else if (segment.startMs > previous.endMs) {
      errors.push(`${label} startMs 大于上一片段 endMs（存在空隙）`);
    }
  });

  return errors.length === 0 ? validResult() : invalidResult(errors);
}
