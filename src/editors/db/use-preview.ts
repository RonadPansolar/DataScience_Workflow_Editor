import { useEffect, useMemo, useState } from 'react';
import { useMathRender } from '../../app/convert-library.ts';
import { imageUrl, useImageUrls } from '../../app/image-urls.ts';
import type { Workspace } from '../../app/workspace.ts';
import type { SourceAnchor } from '../../core/convert/types.ts';
import { blockBody, imageNames, renderPreview } from '../../core/preview/render.ts';

// 빠른 미리보기 HTML(정책 V-3): 출력이 바뀐 뒤 delay(기본 300ms) 쉬면 다시 그립니다.

export interface PreviewInput {
  readonly mdx: string | null;
  readonly map: readonly SourceAnchor[] | null;
  readonly workspace: Workspace | null;
  readonly selfId: string;
  readonly newUrl: string | null;
  readonly delay?: number;
  /** false면 사이트 머리(제목·설명)를 빼고 그립니다 */
  readonly header?: boolean;
}

export function usePreviewHtml(input: PreviewInput): string | null {
  const { mdx, map, workspace, selfId, newUrl } = input;
  const header = input.header ?? true;
  const delay = input.delay ?? 300;
  const [settled, setSettled] = useState<{ mdx: string; map: readonly SourceAnchor[] | null } | null>(null);
  useEffect(() => {
    if (mdx === null) return;
    const timer = window.setTimeout(() => setSettled({ mdx, map }), settled === null ? 0 : delay);
    return () => window.clearTimeout(timer);
    // 처음 한 번은 바로 그립니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mdx, map, delay]);
  const math = useMathRender();
  const names = useMemo(() => (settled ? imageNames(settled.mdx) : []), [settled]);
  const imageVersion = useImageUrls(workspace, names);
  return useMemo(() => {
    if (!settled || !workspace) return null;
    void imageVersion;
    const index = workspace.overlay.library.index;
    return renderPreview(settled.mdx, settled.map, {
      resolve: (target) => {
        const found = index.resolve(target);
        return found ? { id: found.page.id, title: found.page.title, url: found.page.url } : null;
      },
      image: (name) => imageUrl(workspace, name),
      block: (id, block) => {
        const page = workspace.overlay.kb.byId.get(id);
        return page ? blockBody(page.text, block) : null;
      },
      ...(math ? { math } : {}),
      selfId,
      newUrl,
      header,
    });
  }, [settled, workspace, math, imageVersion, selfId, newUrl, header]);
}
