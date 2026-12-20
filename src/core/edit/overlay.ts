import { buildLinkIndex, contextFor, type ConvertLibrary, type IndexPage } from '../convert/context.ts';
import { convertPage } from '../convert/convert.ts';
import type { ConvertContext, ConvertResult } from '../convert/types.ts';
import { buildKbIndex, type KbIndex } from '../kb/kb-index.ts';
import { draftKind, type Draft, type DraftAsset } from './types.ts';

// 겹친 색인(데이터베이스 편집기 정책 V-2): 원본 묶음 위에 지금 편집 묶음의 초안을 겹친 지식 베이스입니다.
// 파일 탐색기, 링크 대상 찾기(6.1), 자동완성, 미리보기, 내보내기 전 검사가 모두 이 색인을 씁니다.
// 새 페이지와 새 이미지가 들어가고, 지운 페이지·이미지는 빠지고, 고친 페이지는 초안의 출력으로 바뀝니다.

export interface OverlayBase {
  readonly kb: KbIndex;
  readonly library: ConvertLibrary;
  /** 원본 묶음의 모든 파일 경로 */
  readonly paths: readonly string[];
}

export interface OverlayInput {
  readonly base: OverlayBase;
  readonly drafts: readonly Draft[];
  readonly assets: readonly Pick<DraftAsset, 'path' | 'deleted'>[];
  readonly today: string;
  readonly checkMath?: ConvertContext['checkMath'];
  readonly checkMermaid?: ConvertContext['checkMermaid'];
}

export interface Overlay {
  readonly kb: KbIndex;
  readonly library: ConvertLibrary;
  /** 페이지 초안의 변환 결과(겹친 색인으로 변환) */
  readonly results: ReadonlyMap<string, ConvertResult>;
  /** 겹친 파일 경로(원본 − 지운 것 + 새것) */
  readonly paths: readonly string[];
  /** 지운 파일 경로 */
  readonly deleted: ReadonlySet<string>;
}

function overlayKb(base: KbIndex, outputs: ReadonlyMap<string, string>, deleted: ReadonlySet<string>): KbIndex {
  const files: { path: string; text: string }[] = [];
  for (const page of base.pages) if (!deleted.has(page.path) && !outputs.has(page.path)) files.push({ path: page.path, text: page.text });
  for (const [path, text] of outputs) if (!deleted.has(path)) files.push({ path, text });
  return buildKbIndex(files);
}

/** 겹친 색인으로 변환기 색인을 다시 만듭니다. 템플릿 순서·태그·노트북 라벨은 원본 묶음 것을 씁니다. */
export function overlayLibrary(base: ConvertLibrary, kb: KbIndex, paths: readonly string[]): ConvertLibrary {
  const pages: IndexPage[] = kb.pages
    .filter((page) => page.path.startsWith('content/kb/'))
    .map((page) => ({ path: page.path, id: page.id, title: page.title, aliases: page.aliases, formerIds: page.formerIds, body: page.body, isIndex: page.isIndex }));
  const assets = paths.filter((path) => /^content\/kb\/.*\/_assets\//.test(path));
  return { index: buildLinkIndex(pages, assets, base.index.notebooks), templateOrder: base.templateOrder, tags: base.tags };
}

export function buildOverlay(input: OverlayInput): Overlay {
  const { base, today } = input;
  const deleted = new Set<string>();
  for (const draft of input.drafts) if (draftKind(draft) === 'delete') deleted.add(draft.path);
  for (const asset of input.assets) if (asset.deleted) deleted.add(asset.path);
  const pageDrafts = input.drafts.filter((draft) => draftKind(draft) === 'page');
  // 로드맵 편집기의 순서 바꾸기는 작업 단계 페이지를 글 초안(order 줄만 바꾼 저장소 글)으로 둡니다(로드맵 편집기 정책안 4.2, 21.2의 10).
  const pageTexts = input.drafts.filter((draft) => draftKind(draft) === 'text' && /^content\/kb\/.+\.mdx?$/.test(draft.path));
  const added = [...pageDrafts.map((draft) => draft.path), ...input.assets.filter((asset) => !asset.deleted).map((asset) => asset.path)];
  const paths = [...new Set([...base.paths.filter((path) => !deleted.has(path)), ...added])].sort();
  const checks = {
    ...(input.checkMath ? { checkMath: input.checkMath } : {}),
    ...(input.checkMermaid ? { checkMermaid: input.checkMermaid } : {}),
  };
  if (pageDrafts.length === 0 && pageTexts.length === 0 && deleted.size === 0 && added.length === 0) {
    return { kb: base.kb, library: base.library, results: new Map(), paths, deleted };
  }
  // 1차: 원본 색인으로 변환해 새 제목·블록·별칭을 얻습니다. 2차: 그 색인으로 다시 변환해 진단을 바로잡습니다.
  const first = new Map<string, string>(pageTexts.map((draft) => [draft.path, draft.source]));
  for (const draft of pageDrafts) first.set(draft.path, convertPage(draft.source, contextFor(base.library, draft.path, { isNew: draft.isNew, today })).output);
  const library = overlayLibrary(base.library, overlayKb(base.kb, first, deleted), paths);
  const results = new Map<string, ConvertResult>();
  const second = new Map<string, string>(pageTexts.map((draft) => [draft.path, draft.source]));
  for (const draft of pageDrafts) {
    const result = convertPage(draft.source, contextFor(library, draft.path, { isNew: draft.isNew, today, ...checks }));
    results.set(draft.path, result);
    second.set(draft.path, result.output);
  }
  const kb = overlayKb(base.kb, second, deleted);
  return { kb, library: overlayLibrary(base.library, kb, paths), results, paths, deleted };
}
