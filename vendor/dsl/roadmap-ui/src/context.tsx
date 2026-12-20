'use client';
import { createContext, useContext, type ReactNode } from 'react';

/** 사이트의 완료 체크(lib/progress.ts). 편집기처럼 완료 체크가 없는 곳은 넘기지 않습니다. */
export interface RoadmapCompletion {
  readonly completed: readonly string[];
  isDone(id: string): boolean;
  toggle(id: string): void;
}

interface RoadmapUiValue {
  readonly completion: RoadmapCompletion | null;
}

const RoadmapUiContext = createContext<RoadmapUiValue>({ completion: null });

/** 로드맵 노드 부품이 쓰는 사이트·편집기별 기능을 넘깁니다. 값은 바뀔 때만 새로 만들어 넘기세요. */
export function RoadmapUiProvider({ completion, children }: { completion: RoadmapCompletion | null; children: ReactNode }) {
  return <RoadmapUiContext.Provider value={{ completion }}>{children}</RoadmapUiContext.Provider>;
}

export function useCompletion(): RoadmapCompletion | null {
  return useContext(RoadmapUiContext).completion;
}
