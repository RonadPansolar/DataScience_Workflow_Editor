import { useEffect, useState } from 'react';
import type { SourceBundle } from '../core/source/types.ts';

// 첫 화면의 편집기 단추에 보일 숫자. 페이지 색인과 로드맵 코드(YAML 읽기 포함)는
// 편집기와 함께 따로 내려받도록, 여기서는 그 모듈을 필요할 때 불러옵니다.

export interface LibrarySummary {
  /** 지식 베이스(content/kb) 페이지 수. 템플릿은 빼고 셉니다 */
  readonly pages: number;
  readonly templates: number;
  readonly nodes: number | null;
  readonly edges: number | null;
  readonly roadmapError: string | null;
}

export function useLibrarySummary(bundle: SourceBundle | null): LibrarySummary | null {
  const [summary, setSummary] = useState<{ id: string; value: LibrarySummary } | null>(null);
  useEffect(() => {
    if (!bundle) return;
    let cancelled = false;
    void import('./library-data.ts')
      .then((module) => module.getLibraryData(bundle))
      .then(
        (data) => {
          if (cancelled) return;
          setSummary({
            id: bundle.id,
            value: {
              pages: data.kb.pages.filter((page) => page.root === 'content/kb').length,
              templates: data.kb.pages.filter((page) => page.root === 'templates').length,
              nodes: data.roadmap?.view.nodes.length ?? null,
              edges: data.roadmap?.view.edges.length ?? null,
              roadmapError: data.roadmapError,
            },
          });
        },
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, [bundle]);
  return bundle && summary?.id === bundle.id ? summary.value : null;
}
