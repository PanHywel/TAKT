export type WorkoutCommand =
  | { readonly type: 'START' }
  | { readonly type: 'PAUSE' }
  | { readonly type: 'RESUME' }
  | { readonly type: 'SKIP' }
  | { readonly type: 'PREVIOUS' }
  | { readonly type: 'CANCEL' }
  | { readonly type: 'ADJUST_TIME'; readonly deltaMs: number }
  | { readonly type: 'RECORD_AMRAP_ROUND' }
  | {
      readonly type: 'UPDATE_AMRAP_EXERCISE_PROGRESS';
      readonly exerciseId: string;
      readonly completedCount: number;
    };

export type WorkoutCommandType = WorkoutCommand['type'];
