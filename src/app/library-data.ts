import { useEffect, useState } from 'react';
import { loadLibraryData, type LibraryData } from '../core/library/load.ts';
import type { SourceBundle } from '../core/source/types.ts';
import { appStore } from './store.ts';

// 두 편집기가 함께 쓰는 자료(core/library/load.ts)를 묶음 id마다 한 번만 만들어 둡니다.

export type { LibraryData, RoadmapData } from '../core/library/load.ts';

const cache = new Map<string, Promise<LibraryData>>();

export function getLibraryData(bundle: SourceBundle): Promise<LibraryData> {
  let pending = cache.get(bundle.id);
  if (!pending) {
    pending = loadLibraryData(bundle, (sha256) => appStore.readFile(sha256));
    pending.catch(() => cache.delete(bundle.id));
    cache.set(bundle.id, pending);
  }
  return pending;
}

export type LibraryDataState =
  | { readonly status: 'none' }
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly data: LibraryData }
  | { readonly status: 'error'; readonly message: string };

export function useLibraryData(bundle: SourceBundle | null): LibraryDataState {
  const [state, setState] = useState<{ id: string; value: LibraryDataState } | null>(null);
  useEffect(() => {
    if (!bundle) return;
    let cancelled = false;
    getLibraryData(bundle).then(
      (data) => {
        if (!cancelled) setState({ id: bundle.id, value: { status: 'ready', data } });
      },
      (error: unknown) => {
        if (!cancelled) setState({ id: bundle.id, value: { status: 'error', message: error instanceof Error ? error.message : String(error) } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [bundle]);
  if (!bundle) return { status: 'none' };
  if (!state || state.id !== bundle.id) return { status: 'loading' };
  return state.value;
}
