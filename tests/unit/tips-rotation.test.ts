import { describe, expect, it } from 'vitest';
import { reshuffle, TIPS_STORAGE_KEY, TipRotation, type KeyValueStorage } from '../../src/tips/rotation.ts';

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

/** 같은 순서를 내는 가짜 난수 */
function seeded(seed = 7): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const ids = Array.from({ length: 60 }, (_, i) => `tip-${String(i + 1).padStart(3, '0')}`);

describe('오늘의 토막상식 차례', () => {
  it('60개를 한 바퀴 도는 동안 같은 글을 다시 보이지 않습니다', () => {
    const rotation = new TipRotation(ids, memoryStorage(), seeded());
    expect(rotation.current()).toBeNull();
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) seen.add(rotation.next()!);
    expect(seen.size).toBe(60);
    expect(rotation.getState().round).toBe(1);
  });

  it('다 보면 다시 섞되, 직전 글이 새 바퀴의 첫 글이 되지 않습니다', () => {
    for (let seed = 1; seed < 40; seed++) {
      const rotation = new TipRotation(ids, memoryStorage(), seeded(seed));
      let last: string | null = null;
      for (let i = 0; i < 60; i++) last = rotation.next();
      const first = rotation.next();
      expect(rotation.getState().round).toBe(2);
      expect(first).not.toBe(last);
    }
  });

  it('차례를 localStorage(dsl-editor:tips)에 두어 다음에 열 때 이어 갑니다', () => {
    const storage = memoryStorage();
    const first = new TipRotation(ids, storage, seeded());
    first.next();
    const second = first.next();
    expect(storage.data.has(TIPS_STORAGE_KEY)).toBe(true);
    const reopened = new TipRotation(ids, storage, seeded(99));
    expect(reopened.current()).toBe(second);
    expect(reopened.next()).toBe(first.getState().order[2]);
  });

  it('글이 바뀌었거나 저장 값이 틀리면 새로 섞습니다', () => {
    const storage = memoryStorage();
    const rotation = new TipRotation(ids, storage, seeded());
    const shown = rotation.next();
    const fewer = new TipRotation(ids.slice(0, 59), storage, seeded(3));
    expect(fewer.getState().index).toBe(-1);
    expect(fewer.getState().order).toHaveLength(59);
    expect(fewer.next()).not.toBe(shown);
    storage.data.set(TIPS_STORAGE_KEY, '{"v":1,"order":"망가짐"}');
    expect(new TipRotation(ids, storage, seeded()).getState().index).toBe(-1);
  });

  it('저장소를 쓸 수 없어도 차례대로 보입니다', () => {
    const throwing: KeyValueStorage = {
      getItem: () => {
        throw new Error('막힘');
      },
      setItem: () => {
        throw new Error('막힘');
      },
    };
    const rotation = new TipRotation(ids, throwing, seeded());
    expect(rotation.next()).toBe(rotation.getState().order[0]);
  });

  it('다시 섞기는 피할 글이 하나뿐이어도 멈추지 않습니다', () => {
    expect(reshuffle(['a'], seeded(), 'a')).toEqual(['a']);
  });
});
