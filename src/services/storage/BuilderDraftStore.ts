import type { KeyValueStorage } from '../../platform/storage/BrowserKeyValueStorage';
import type { CustomGroup } from '../../core/domain/protocol/WorkoutProtocol';
import { validateWorkoutProtocol } from '../../core/domain/protocol/WorkoutProtocol';

export interface BuilderDraft {
  readonly version: 1;
  readonly planId: string | null;
  readonly name: string;
  readonly prepareMs: number;
  readonly groups: readonly CustomGroup[];
  readonly updatedAtWallMs: number;
}

const DRAFT_KEY = 'takt:builder-draft-v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class BuilderDraftStore {
  constructor(
    private readonly keyValue: KeyValueStorage,
    private readonly key: string = DRAFT_KEY,
  ) {}

  load(): BuilderDraft | null {
    try {
      const raw = this.keyValue.getItem(this.key);
      if (!raw) {
        return null;
      }
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) {
        return null;
      }
      if (parsed.version !== 1) {
        return null;
      }
      if (typeof parsed.name !== 'string') {
        return null;
      }
      if (typeof parsed.prepareMs !== 'number' || !Number.isSafeInteger(parsed.prepareMs)) {
        return null;
      }
      if (!Array.isArray(parsed.groups) || parsed.groups.length === 0) {
        return null;
      }
      if (typeof parsed.updatedAtWallMs !== 'number') {
        return null;
      }
      const groups = parsed.groups as readonly CustomGroup[];
      const validation = validateWorkoutProtocol({
        kind: 'custom',
        prepareMs: parsed.prepareMs,
        steps: [],
        groups,
      });
      if (!validation.valid) {
        return null;
      }
      const planId =
        typeof parsed.planId === 'string' || parsed.planId === null ? parsed.planId : null;
      return {
        version: 1,
        planId,
        name: parsed.name,
        prepareMs: parsed.prepareMs,
        groups,
        updatedAtWallMs: parsed.updatedAtWallMs,
      };
    } catch {
      return null;
    }
  }

  save(draft: BuilderDraft): void {
    this.keyValue.setItem(this.key, JSON.stringify(draft));
  }

  clear(): void {
    this.keyValue.removeItem(this.key);
  }
}
