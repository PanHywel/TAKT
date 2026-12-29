import { describe, expect, it } from 'vitest';

import { BuilderDraftStore, type BuilderDraft } from './BuilderDraftStore';

class MemoryKeyValueStorage {
  private readonly map = new Map<string, string>();
  setItemCalls = 0;

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.setItemCalls += 1;
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const draft: BuilderDraft = {
  version: 1,
  planId: null,
  name: '深蹲循环',
  prepareMs: 5_000,
  groups: [
    {
      repeat: 2,
      restBetweenRoundsMs: 10_000,
      steps: [
        { phase: 'work', durationMs: 30_000, label: '深蹲' },
        { phase: 'rest', durationMs: 15_000 },
      ],
    },
  ],
  updatedAtWallMs: 1_000,
};

describe('BuilderDraftStore', () => {
  it('保存、读取并清除草稿', () => {
    const store = new BuilderDraftStore(new MemoryKeyValueStorage());
    expect(store.load()).toBeNull();
    store.save(draft);
    expect(store.load()).toEqual(draft);
    store.clear();
    expect(store.load()).toBeNull();
  });

  it('损坏 JSON、版本不兼容或非法分组安全返回 null', () => {
    const kv = new MemoryKeyValueStorage();
    const store = new BuilderDraftStore(kv, 'draft');
    kv.setItem('draft', '{broken');
    expect(store.load()).toBeNull();

    kv.setItem('draft', JSON.stringify({ ...draft, version: 2 }));
    expect(store.load()).toBeNull();

    kv.setItem(
      'draft',
      JSON.stringify({
        ...draft,
        groups: [{ ...draft.groups[0], repeat: 0, steps: [] }],
      }),
    );
    expect(store.load()).toBeNull();

    kv.setItem('draft', JSON.stringify({ ...draft, groups: [] }));
    expect(store.load()).toBeNull();
  });
});
