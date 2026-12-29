import type { WorkoutEventListener } from '../../core/events/WorkoutEventScheduler';
import type { WorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';
import type { Clock } from '../../core/timer/clock/Clock';
import {
  restoreWorkoutRuntime,
  type RecoveryWarning,
  type RestoreFailureReason,
} from '../../core/timer/recovery/restoreSession';
import type { FrameScheduler } from '../../platform/scheduling/FrameScheduler';
import type { PageLifecycle } from '../../platform/visibility/PageLifecycle';
import { StorageError } from '../storage/StorageError';
import { TaktStorage, type LatestSessionSnapshotLoadResult } from '../storage/TaktStorage';
import {
  DriverSessionConflictError,
  type SessionOwnershipRegistry,
} from './SessionOwnershipRegistry';
import {
  createWorkoutRuntimeDriverForRuntime,
  type PersistenceErrorContext,
  type SessionRecordBuilder,
  type WorkoutRuntimeDriver,
} from './WorkoutRuntimeDriver';

export type RecoveryFailureReason = RestoreFailureReason | 'DRIVER_CONFLICT';

export type DriverRecoveryResult =
  | {
      readonly status: 'restored';
      readonly driver: WorkoutRuntimeDriver;
      readonly protocol: WorkoutProtocol;
      readonly warnings: readonly RecoveryWarning[];
    }
  | { readonly status: 'none' }
  | { readonly status: 'corrupt'; readonly sessionId: string; readonly errors: readonly string[] }
  | { readonly status: 'expired'; readonly sessionId: string; readonly errors: readonly string[] }
  | {
      readonly status: 'failed';
      readonly sessionId: string;
      readonly reason: RecoveryFailureReason;
      readonly errors: readonly string[];
    }
  | { readonly status: 'storage-error'; readonly error: StorageError };

export interface RecoverWorkoutRuntimeDriverOptions {
  readonly storage: TaktStorage;
  readonly ownership: SessionOwnershipRegistry;
  readonly clock: Clock;
  readonly lifecycle: PageLifecycle;
  readonly frameScheduler: FrameScheduler;
  readonly onEvent?: WorkoutEventListener;
  readonly onPersistenceError?: (error: StorageError, context: PersistenceErrorContext) => void;
  readonly snapshotIntervalMs?: number;
  readonly maxAgeMs?: number;
  readonly eventStalenessToleranceMs?: number;
  readonly autoStart?: boolean;
  readonly manageLifecycle?: boolean;
  readonly buildSessionRecord?: SessionRecordBuilder;
}

function asStorageError(error: unknown, operation: string): StorageError {
  if (error instanceof StorageError) {
    return error;
  }
  return new StorageError(operation, error instanceof Error ? error.message : String(error), error);
}

/**
 * 从存储中的最新活动快照恢复 Session 并创建 Driver。
 * 恢复只依赖快照自带的 protocol，不依赖可能已被修改或删除的 WorkoutPlan。
 */
export async function recoverWorkoutRuntimeDriver(
  options: RecoverWorkoutRuntimeDriverOptions,
): Promise<DriverRecoveryResult> {
  let loaded: LatestSessionSnapshotLoadResult;
  try {
    loaded = await options.storage.loadLatestSessionSnapshot();
  } catch (error) {
    return { status: 'storage-error', error: asStorageError(error, 'loadLatestSessionSnapshot') };
  }

  if (loaded.status === 'none') {
    return { status: 'none' };
  }
  if (loaded.status === 'corrupt') {
    return { status: 'corrupt', sessionId: loaded.sessionId, errors: loaded.errors };
  }

  const snapshot = loaded.snapshot;
  const restored = restoreWorkoutRuntime(snapshot, {
    clock: options.clock,
    ...(options.maxAgeMs !== undefined ? { maxAgeMs: options.maxAgeMs } : {}),
    ...(options.eventStalenessToleranceMs !== undefined
      ? { eventStalenessToleranceMs: options.eventStalenessToleranceMs }
      : {}),
  });

  if (!restored.ok) {
    if (restored.reason === 'EXPIRED_SNAPSHOT') {
      try {
        await options.storage.deleteSessionSnapshot(snapshot.sessionId);
      } catch (error) {
        return { status: 'storage-error', error: asStorageError(error, 'deleteSessionSnapshot') };
      }
      return {
        status: 'expired',
        sessionId: snapshot.sessionId,
        errors: restored.errors,
      };
    }
    return {
      status: 'failed',
      sessionId: snapshot.sessionId,
      reason: restored.reason,
      errors: restored.errors,
    };
  }

  const driver = createWorkoutRuntimeDriverForRuntime({
    runtime: restored.runtime,
    protocol: snapshot.protocol,
    clock: options.clock,
    storage: options.storage,
    lifecycle: options.lifecycle,
    frameScheduler: options.frameScheduler,
    ownership: options.ownership,
    ...(options.onEvent ? { onEvent: options.onEvent } : {}),
    ...(options.onPersistenceError ? { onPersistenceError: options.onPersistenceError } : {}),
    ...(options.snapshotIntervalMs !== undefined
      ? { snapshotIntervalMs: options.snapshotIntervalMs }
      : {}),
    ...(options.manageLifecycle !== undefined ? { manageLifecycle: options.manageLifecycle } : {}),
    ...(options.buildSessionRecord ? { buildSessionRecord: options.buildSessionRecord } : {}),
  });

  if (options.autoStart !== false) {
    try {
      driver.start();
    } catch (error) {
      if (error instanceof DriverSessionConflictError) {
        return {
          status: 'failed',
          sessionId: snapshot.sessionId,
          reason: 'DRIVER_CONFLICT',
          errors: [error.message],
        };
      }
      throw error;
    }
  }

  return { status: 'restored', driver, protocol: snapshot.protocol, warnings: restored.warnings };
}
