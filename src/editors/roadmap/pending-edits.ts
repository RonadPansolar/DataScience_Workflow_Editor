import { useState } from 'react';

// 누른 값이 저장을 기다리지 않고 바로 보이게, 저장 중인 고침을 값 위에 얹습니다(방법 속성 폼, 슬롯 폼).
//
// 저장이 끝났다는 알림과 저장된 값이 화면에 도착하는 일은 어느 쪽이 먼저일지 모릅니다. 새 값 위에 이미 들어간 고침을 또 얹으면
// "목록에 더하기", "몇째 지우기" 같은 고침이 두 번 보이고, 도착하기 전에 얹은 것을 비우면 옛 값이 잠깐 보입니다.
// 그래서 고침은 늘 그것을 누를 때의 값(base)에만 얹고, 모두 저장되고 저장한 초안까지 화면에 들어온 뒤(arrived)에 비웁니다.

export interface PendingEdit<P> {
  readonly patch: P;
  readonly saved: boolean;
}

export interface PendingEdits<T, P> {
  readonly base: T;
  readonly edits: readonly PendingEdit<P>[];
}

/** 얹은 고침을 비우고 바깥의 값을 보일 때가 되었으면 null */
export function settle<T, P>(state: PendingEdits<T, P> | null, arrived: boolean): PendingEdits<T, P> | null {
  return state && arrived && state.edits.every((edit) => edit.saved) ? null : state;
}

/** arrived: 바깥의 값(current)이 마지막으로 저장한 초안까지 담고 있는지 */
export function usePendingEdits<T, P>(
  current: T,
  arrived: boolean,
  apply: (value: T, patch: P) => T,
  save: (label: string, patch: P, group?: string) => Promise<boolean>,
): { value: T; edit: (label: string, patch: P, group?: string) => void } {
  const [stored, setStored] = useState<PendingEdits<T, P> | null>(null);
  const state = settle(stored, arrived);
  if (state !== stored) setStored(state);

  const edit = (label: string, patch: P, group?: string) => {
    const drop = () => setStored((now) => now && { ...now, edits: now.edits.filter((item) => item.patch !== patch) });
    setStored((now) => ({ base: now ? now.base : current, edits: [...(now?.edits ?? []), { patch, saved: false }] }));
    void save(label, patch, group).then(
      (ok) => (ok ? setStored((now) => now && { ...now, edits: now.edits.map((item) => (item.patch === patch ? { ...item, saved: true } : item)) }) : drop()),
      (error: unknown) => {
        drop();
        throw error;
      },
    );
  };
  return { value: state ? state.edits.reduce((value, item) => apply(value, item.patch), state.base) : current, edit };
}
