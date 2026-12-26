import { describe, expect, it } from 'vitest';
import { settle, type PendingEdits } from '../../src/editors/roadmap/pending-edits.ts';

type Patch = (now: readonly string[]) => readonly string[];
type State = PendingEdits<readonly string[], Patch>;

const shown = (state: State) => state.edits.reduce<readonly string[]>((now, item) => item.patch(now), state.base);
const add: Patch = (now) => [...now, 'C'];
const removeFirst: Patch = (now) => now.slice(1);

describe('저장 중인 고침 얹기', () => {
  const before = ['A', 'B'];
  const after = ['A', 'B', 'C'];

  it('저장된 값이 저장 끝 알림보다 먼저 도착해도 한 번만 보인다', () => {
    const waiting = settle<readonly string[], Patch>({ base: before, edits: [{ patch: add, saved: false }] }, after);
    expect(shown(waiting)).toEqual(['A', 'B', 'C']);
    const done = settle({ ...waiting, edits: [{ patch: add, saved: true }] }, after);
    expect(done).toEqual({ base: after, edits: [] });
  });

  it('저장 끝 알림이 먼저 와도 값이 도착할 때까지 고침을 보인다', () => {
    const saved: State = { base: before, edits: [{ patch: add, saved: true }] };
    expect(settle(saved, before)).toBe(saved);
    expect(shown(saved)).toEqual(['A', 'B', 'C']);
    expect(shown(settle(saved, after))).toEqual(['A', 'B', 'C']);
  });

  it('차례로 정한 것 지우기가 다음 줄까지 지우지 않는다', () => {
    const state = settle<readonly string[], Patch>({ base: before, edits: [{ patch: removeFirst, saved: false }] }, ['B']);
    expect(shown(state)).toEqual(['B']);
  });

  it('이어진 고침은 모두 저장될 때까지 함께 보인다', () => {
    const state: State = { base: before, edits: [{ patch: add, saved: true }, { patch: removeFirst, saved: false }] };
    expect(shown(settle(state, after))).toEqual(['B', 'C']);
  });

  it('저장 중인 것이 없으면 바깥에서 바뀐 값(되돌리기)을 바로 따른다', () => {
    expect(settle<readonly string[], Patch>({ base: after, edits: [] }, before)).toEqual({ base: before, edits: [] });
  });
});
