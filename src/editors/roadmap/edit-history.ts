import { useState, useSyncExternalStore } from 'react';
import type { DraftState } from '../../app/taxonomy-actions.ts';

// 되돌리기 기록(정책안 16.6): 편집 묶음마다 100번. 저장이 끝나자마자 누른 되돌리기도 방금 것을 되돌리게,
// 화면이 다시 그려지기를 기다리지 않고 지금 기록을 읽을 수 있는 곳에 둡니다.

/** 로드맵 글과, 순서를 바꿨으면 그 단계의 작업 순서. 분류 체계·어휘의 조작은 바뀐 초안들의 모습(files) */
export interface HistorySnapshot {
  readonly text: string;
  readonly orders: Readonly<Record<string, readonly string[]>>;
  readonly files?: DraftState;
}

export interface HistoryEntry {
  readonly label: string;
  readonly before: HistorySnapshot;
  readonly after: HistorySnapshot;
  /** 같은 값의 이어진 입력은 되돌리기 한 번으로 셉니다(15.10). */
  readonly group?: string;
}

interface HistoryState {
  readonly bundleId: string | null;
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
}

const LIMIT = 100;

export class EditHistory {
  private state: HistoryState = { bundleId: null, past: [], future: [] };
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly snapshot = (): HistoryState => this.state;

  /** 이 묶음의 지금 기록. 다른 묶음의 기록이면 비어 있습니다. */
  of(bundleId: string | null): Pick<HistoryState, 'past' | 'future'> {
    return this.state.bundleId === bundleId ? this.state : { past: [], future: [] };
  }

  private set(next: HistoryState): void {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  record(bundleId: string | null, entry: HistoryEntry): void {
    const { past } = this.of(bundleId);
    const last = past.at(-1);
    const next = entry.group && last?.group === entry.group ? [...past.slice(0, -1), { ...last, after: entry.after }] : [...past, entry].slice(-LIMIT);
    this.set({ bundleId, past: next, future: [] });
  }

  undone(bundleId: string | null, entry: HistoryEntry): void {
    const { past, future } = this.of(bundleId);
    this.set({ bundleId, past: past.slice(0, -1), future: [...future, entry] });
  }

  redone(bundleId: string | null, entry: HistoryEntry): void {
    const { past, future } = this.of(bundleId);
    this.set({ bundleId, past: [...past, entry], future: future.slice(0, -1) });
  }
}

export function useEditHistory(bundleId: string | null): { readonly history: EditHistory; readonly past: readonly HistoryEntry[]; readonly future: readonly HistoryEntry[] } {
  const [history] = useState(() => new EditHistory());
  useSyncExternalStore(history.subscribe, history.snapshot);
  const { past, future } = history.of(bundleId);
  return { history, past, future };
}
