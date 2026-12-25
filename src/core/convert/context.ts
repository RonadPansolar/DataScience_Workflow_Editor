import { decodeUtf8 } from '../bytes.ts';
import type { KbIndex } from '../kb/kb-index.ts';
import { plainText, Slugger } from './text.ts';
import { DEFAULT_TEMPLATE_ORDER, templateKeys } from './frontmatter.ts';
import type { ConvertContext, LinkIndex, LinkTarget, PageKind } from './types.ts';

// 변환기가 쓰는 지식 베이스 색인(정책 6.1 링크 대상, V-2 같은 데이터)을 불러온 라이브러리에서 만듭니다.

const TYPE_FOLDER: Record<string, Exclude<PageKind, 'hub'>> = {
  steps: 'step',
  theory: 'theory',
  code: 'code',
  errors: 'error',
  glossary: 'term',
  guides: 'guide',
  methods: 'method',
};

/** 저장소 경로 → 페이지 유형(라이브러리 lib/kb-schema.ts의 kindForPath). 지식 베이스 밖이면 null */
export function kindForPath(path: string): PageKind | null {
  const match = /^content\/kb\/(.+)$/.exec(path);
  if (!match) return null;
  const segments = match[1]!.split('/');
  const file = segments[segments.length - 1]!;
  // methods/ 아래 폴더의 index는 방법군, methods/index는 다른 컬렉션처럼 개요입니다(로드맵 편집기 정책안 8.1, 8.4).
  if (file === 'index.md' || file === 'index.mdx') return segments[0] === 'methods' && segments.length > 2 ? 'family' : 'hub';
  return TYPE_FOLDER[segments[0]!] ?? null;
}

export function fileIdOf(path: string): string {
  return path.split('/').pop()!.replace(/\.mdx?$/, '');
}

/** 저장소 경로 → 사이트 주소(/kb/…) */
export function siteUrlOf(path: string): string {
  const url = `/${path.replace(/^content\//, '').replace(/\.mdx?$/, '')}`;
  return url.replace(/\/index$/, '');
}

export interface IndexPage {
  readonly path: string;
  readonly id: string;
  readonly title: string;
  readonly aliases: readonly string[];
  readonly formerIds: readonly string[];
  /** 저장소 형식(MDX)의 본문 */
  readonly body: string;
  readonly isIndex: boolean;
}

/** 본문(MDX)의 `<Block id>`와 제목 */
export function pageAnchors(body: string): { blocks: Set<string>; headings: { text: string; slug: string }[] } {
  const blocks = new Set<string>();
  const headings: { text: string; slug: string }[] = [];
  const slugger = new Slugger();
  let fence: string | null = null;
  for (const line of body.split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1]![0] === fence[0] && marker[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1]!;
      continue;
    }
    for (const match of line.matchAll(/<Block id="([^"]+)"/g)) blocks.add(match[1]!);
    const heading = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
    if (heading) {
      const text = plainText(heading[1]!);
      headings.push({ text, slug: slugger.slug(text) });
    }
  }
  return { blocks, headings };
}

export function buildLinkIndex(pages: readonly IndexPage[], assetPaths: readonly string[], notebooks: ReadonlyMap<string, ReadonlySet<string>>): LinkIndex {
  const targets: LinkTarget[] = [];
  const byId = new Map<string, LinkTarget>();
  const byLower = new Map<string, LinkTarget>();
  const former = new Map<string, LinkTarget>();
  const urls = new Map<string, LinkTarget>();
  const formers: [string, LinkTarget][] = [];
  for (const page of pages) {
    // 개요는 링크 대상이 아니지만 방법군(methods/ 아래 폴더의 index)은 id로 잇습니다.
    if (page.isIndex && kindForPath(page.path) !== 'family') continue;
    const anchors = pageAnchors(page.body);
    const target: LinkTarget = { id: page.id, title: page.title, aliases: page.aliases, blocks: anchors.blocks, headings: anchors.headings, url: siteUrlOf(page.path), path: page.path };
    targets.push(target);
    byId.set(page.id, target);
    if (!byLower.has(page.id.toLowerCase())) byLower.set(page.id.toLowerCase(), target);
    urls.set(target.url, target);
    for (const old of page.formerIds) formers.push([old, target]);
  }
  for (const [old, target] of formers) if (!byId.has(old)) former.set(old, target);
  const assets = new Map<string, string>();
  for (const path of assetPaths) assets.set(path.split('/').pop()!, path);
  return {
    resolve(raw: string) {
      let target = raw.trim();
      const exact = byId.get(target);
      if (exact) return { page: exact, viaFormer: false };
      target = target.replace(/\.mdx?$/, '');
      target = target.split('/').pop() ?? target;
      const direct = byId.get(target) ?? byLower.get(target.toLowerCase());
      if (direct) return { page: direct, viaFormer: false };
      const old = former.get(target);
      return old ? { page: old, viaFormer: true } : null;
    },
    page: (id: string) => byId.get(id) ?? null,
    byTitle(text: string) {
      const lower = text.trim().toLowerCase();
      return targets.find((target) => target.title.toLowerCase() === lower || target.aliases.some((alias) => alias.toLowerCase() === lower)) ?? null;
    },
    byUrl: (url: string) => urls.get(url) ?? null,
    assets,
    notebooks,
  };
}

/** 노트북 셀의 라벨(`#| label: 이름`, 라이브러리 lib/notebook.ts) */
export function notebookLabels(json: string): Set<string> {
  const labels = new Set<string>();
  try {
    const data = JSON.parse(json) as { cells?: { cell_type?: string; source?: string | string[] }[] };
    for (const cell of data.cells ?? []) {
      if (cell.cell_type !== 'code') continue;
      const source = Array.isArray(cell.source) ? cell.source.join('') : (cell.source ?? '');
      const first = source.split('\n')[0] ?? '';
      const match = /^#\|\s*label:\s*([a-z0-9-]+)\s*$/.exec(first.trim());
      if (match) labels.add(match[1]!);
    }
  } catch {
    // 읽지 못하는 노트북은 라벨이 없는 것으로 봅니다(X-1이 알림).
  }
  return labels;
}

export interface LibraryFiles {
  readonly kb: KbIndex;
  /** 저장소 경로 → 내용(템플릿, tags.json, 노트북만 있으면 됨) */
  readonly read: (path: string) => Uint8Array | undefined;
  readonly paths: readonly string[];
}

export interface ConvertLibrary {
  readonly index: LinkIndex;
  readonly templateOrder: Partial<Record<PageKind, readonly string[]>>;
  readonly tags: readonly string[];
}

/** 불러온 라이브러리에서 변환기 색인·템플릿 순서·태그 목록을 만듭니다. */
export function buildConvertLibrary(files: LibraryFiles): ConvertLibrary {
  const pages: IndexPage[] = files.kb.pages
    .filter((page) => page.path.startsWith('content/kb/'))
    .map((page) => ({ path: page.path, id: page.id, title: page.title, aliases: page.aliases, formerIds: page.formerIds, body: page.body, isIndex: page.isIndex }));
  const assets = files.paths.filter((path) => /^content\/kb\/.*\/_assets\//.test(path));
  const notebooks = new Map<string, Set<string>>();
  for (const path of files.paths) {
    if (!/^notebooks\/.+\.ipynb$/.test(path)) continue;
    const bytes = files.read(path);
    notebooks.set(path, bytes ? notebookLabels(decodeUtf8(bytes, false)) : new Set());
  }
  const templateOrder: Partial<Record<PageKind, readonly string[]>> = {};
  for (const kind of Object.keys(DEFAULT_TEMPLATE_ORDER) as PageKind[]) {
    if (kind === 'hub') continue;
    const bytes = files.read(`templates/${kind}.mdx`) ?? files.read(`templates/${kind}.md`);
    if (bytes) {
      const keys = templateKeys(decodeUtf8(bytes, false));
      if (keys.length > 0) templateOrder[kind] = keys;
    }
  }
  let tags: string[] = [];
  const tagBytes = files.read('content/tags.json');
  if (tagBytes) {
    try {
      const data = JSON.parse(decodeUtf8(tagBytes, false)) as { tags?: { name?: string }[] };
      tags = (data.tags ?? []).map((tag) => tag.name).filter((name): name is string => typeof name === 'string');
    } catch {
      tags = [];
    }
  }
  return { index: buildLinkIndex(pages, assets, notebooks), templateOrder, tags };
}

export function contextFor(
  library: ConvertLibrary,
  path: string,
  options: { isNew?: boolean; today: string; checkMath?: ConvertContext['checkMath']; checkMermaid?: ConvertContext['checkMermaid'] },
): ConvertContext {
  return {
    path,
    fileId: fileIdOf(path),
    kind: kindForPath(path) ?? 'hub',
    isNew: options.isNew ?? false,
    templateOrder: library.templateOrder,
    tags: library.tags,
    index: library.index,
    today: options.today,
    ...(options.checkMath ? { checkMath: options.checkMath } : {}),
    ...(options.checkMermaid ? { checkMermaid: options.checkMermaid } : {}),
  };
}
