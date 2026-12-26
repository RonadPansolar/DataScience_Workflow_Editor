import { useState } from 'react';

// 누른 값이 저장을 기다리지 않고 바로 보이게, 저장 중인 고침을 값 위에 얹습니다(방법 속성 폼, 슬롯 폼).
//
// 저장이 끝났다는 알림과 저장된 값이 화면에 도착하는 일은 어느 쪽이 먼저일지 모릅니다. 새 값 위에 이미 들어간 고침을 또 얹으면
// "목록에 더하기", "몇째 지우기" 같은 고침이 두 번 보이므로, 고침은 늘 그것을 누를 때의 값(base)에만 얹습니다.
// 모두 저장되고 새 값도 도착하면 얹은 것을 비우고 새 값으로 넘어갑니다.

export interface PendingEdit<P> {
  readonly patch: P;
  readonly saved: boolean;
}

export interface PendingEdits<T, P> {
  readonly base: T;
  readonly edits: readonly PendingEdit<P>[];
}

/** 바깥의 값(current)을 받아들일 때가 되었으면 넘어갑니다. 바뀔 것이 없으면 같은 객체 */
export function settle<T, P>(state: PendingEdits<T, P>, current: T): PendingEdits<T, P> {
  if (current === state.base || !state.edits.every((edit) => edit.saved)) return state;
  return { base: current, edits: [] };
}

export function usePendingEdits<T, P>(current: T, apply: (value: T, patch: P) => T, save: (label: string, patch: P, group?: string) => Promise<boolean>): { value: T; edit: (label: string, patch: P, group?: string) => void } {
  const [stored, setStored] = useState<PendingEdits<T, P>>({ base: current, edits: [] });
  const state = settle(stored, current);
  if (state !== stored) setStored(state);

  const edit = (label: string, patch: P, group?: string) => {
    const drop = () => setStored((now) => ({ ...now, edits: now.edits.filter((item) => item.patch !== patch) }));
    setStored((now) => ({ ...now, edits: [...now.edits, { patch, saved: false }] }));
    void save(label, patch, group).then(
      (ok) => (ok ? setStored((now) => ({ ...now, edits: now.edits.map((item) => (item.patch === patch ? { ...item, saved: true } : item)) })) : drop()),
      (error: unknown) => {
        drop();
        throw error;
      },
    );
  };
  return { value: state.edits.reduce((value, item) => apply(value, item.patch), state.base), edit };
}
