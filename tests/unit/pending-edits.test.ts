import { describe, expect, it } from 'vitest';
import { settle, type PendingEdits } from '../../src/editors/roadmap/pending-edits.ts';

type Patch = (now: readonly string[]) => readonly string[];
type State = PendingEdits<readonly string[], Patch>;

const shown = (state: State | null, current: readonly string[]) => (state ? state.edits.reduce<readonly string[]>((now, item) => item.patch(now), state.base) : current);
const add: Patch = (now) => [...now, 'C'];
const removeFirst: Patch = (now) => now.slice(1);

describe('저장 중인 고침 얹기', () => {
  const before = ['A', 'B'];
  const after = ['A', 'B', 'C'];
  const waiting: State = { base: before, edits: [{ patch: add, saved: false }] };
  const saved: State = { base: before, edits: [{ patch: add, saved: true }] };

  it('저장된 값이 저장 끝 알림보다 먼저 도착해도 한 번만 보인다', () => {
    expect(shown(settle(waiting, true), after)).toEqual(['A', 'B', 'C']);
    expect(settle(saved, true)).toBeNull();
    expect(shown(null, after)).toEqual(['A', 'B', 'C']);
  });

  it('저장 끝 알림이 먼저 와도 저장한 초안이 도착할 때까지 옛 값을 보이지 않는다', () => {
    expect(settle(saved, false)).toBe(saved);
    expect(shown(settle(saved, false), before)).toEqual(['A', 'B', 'C']);
  });

  it('차례로 정한 것 지우기가 다음 줄까지 지우지 않는다', () => {
    expect(shown(settle<readonly string[], Patch>({ base: before, edits: [{ patch: removeFirst, saved: false }] }, true), ['B'])).toEqual(['B']);
  });

  it('이어진 고침은 모두 저장될 때까지 함께 보인다', () => {
    const state: State = { base: before, edits: [{ patch: add, saved: true }, { patch: removeFirst, saved: false }] };
    expect(shown(settle(state, true), after)).toEqual(['B', 'C']);
  });

  it('저장하자마자 되돌려 값이 처음과 같아도 얹은 것을 남기지 않는다', () => {
    expect(shown(settle(saved, true), before)).toEqual(before);
  });
});
