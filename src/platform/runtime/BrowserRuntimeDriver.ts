import type { Clock } from '../../core/timer/clock/Clock';
import {
  recoverWorkoutRuntimeDriver,
  type DriverRecoveryResult,
  type RecoverWorkoutRuntimeDriverOptions,
} from '../../services/runtime/recoverWorkoutRuntimeDriver';
import {
  createWorkoutRuntimeDriver,
  type CreateWorkoutRuntimeDriverOptions,
  type WorkoutRuntimeDriver,
} from '../../services/runtime/WorkoutRuntimeDriver';
import { BrowserClock } from '../clock/BrowserClock';
import { createBrowserFrameScheduler, type FrameScheduler } from '../scheduling/FrameScheduler';
import { createBrowserPageLifecycle, type PageLifecycle } from '../visibility/PageLifecycle';

export type BrowserWorkoutRuntimeDriverOptions = Omit<
  CreateWorkoutRuntimeDriverOptions,
  'clock' | 'lifecycle' | 'frameScheduler'
> & {
  readonly clock?: Clock;
  readonly lifecycle?: PageLifecycle;
  readonly frameScheduler?: FrameScheduler;
};

export type BrowserRecoverWorkoutRuntimeDriverOptions = Omit<
  RecoverWorkoutRuntimeDriverOptions,
  'clock' | 'lifecycle' | 'frameScheduler'
> & {
  readonly clock?: Clock;
  readonly lifecycle?: PageLifecycle;
  readonly frameScheduler?: FrameScheduler;
};

/** 浏览器组合入口：默认使用 BrowserClock、rAF 与 visibility/pagehide 适配。 */
export function createBrowserWorkoutRuntimeDriver(
  options: BrowserWorkoutRuntimeDriverOptions,
): WorkoutRuntimeDriver {
  const { clock, lifecycle, frameScheduler, ...rest } = options;
  return createWorkoutRuntimeDriver({
    ...rest,
    clock: clock ?? new BrowserClock(),
    lifecycle: lifecycle ?? createBrowserPageLifecycle(),
    frameScheduler: frameScheduler ?? createBrowserFrameScheduler(),
  });
}

/** 浏览器组合入口：从 IndexedDB 快照恢复 Driver，并默认启用浏览器适配。 */
export function recoverBrowserWorkoutRuntimeDriver(
  options: BrowserRecoverWorkoutRuntimeDriverOptions,
): Promise<DriverRecoveryResult> {
  const { clock, lifecycle, frameScheduler, ...rest } = options;
  return recoverWorkoutRuntimeDriver({
    ...rest,
    clock: clock ?? new BrowserClock(),
    lifecycle: lifecycle ?? createBrowserPageLifecycle(),
    frameScheduler: frameScheduler ?? createBrowserFrameScheduler(),
  });
}
