import { useSyncExternalStore } from 'react';
import { describeSaveStatus, draftBacklog, type SaveStatus } from './save-status.ts';
import { useAppState } from './store.ts';

// 지금 시각을 1분마다 다시 읽는 작은 시계. 렌더 중에 Date.now()를 부르지 않으려고 둡니다.
let now = Date.now();
const listeners = new Set<() => void>();
let timer: number | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    // 오래 쉬었다가 다시 보는 화면이면 시각을 새로 읽습니다. React는 구독한 뒤 값을 다시 확인합니다.
    now = Date.now();
    timer = window.setInterval(() => {
      now = Date.now();
      for (const notify of listeners) notify();
    }, 60_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

function getNow(): number {
  return now;
}

export function useNow(): number {
  return useSyncExternalStore(subscribe, getNow, getNow);
}

/** 상태 표시줄과 첫 화면이 함께 쓰는 저장 상태 */
export function useSaveStatus(): SaveStatus {
  const state = useAppState();
  const current = useNow();
  return describeSaveStatus(
    {
      ready: state.ready,
      dbError: state.dbError,
      storage: state.storage,
      lastArchiveExportAt: state.lastArchiveExportAt,
      drafts: draftBacklog(state.drafts, state.lastArchiveExportAt),
    },
    current,
  );
}
