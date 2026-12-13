import { listProp, numberProp, readFrontMatter, stringProp } from './front-matter.ts';
import { scanMarkdown, type ScanResult, type ScannedLink } from './scan.ts';

// 불러온 원본 묶음의 페이지 목록. 데이터베이스 편집기의 파일 탐색기·연결 패널과
// 로드맵 편집기의 노드 제목이 이 색인을 씁니다.

export const KB_ROOTS = [
  { path: 'content/kb', title: '지식 베이스' },
  { path: 'templates', title: '템플릿' },
] as const;

export interface KbPage {
  readonly path: string;
  /** 속성 id, 없으면 파일 이름(확장자 제외) */
  readonly id: string;
  readonly fileName: string;
  /** 속성 title, 없으면 id */
  readonly title: string;
  readonly type: string | null;
  readonly status: string | null;
  readonly order: number | null;
  readonly aliases: readonly string[];
  readonly formerIds: readonly string[];
  readonly data: Record<string, unknown> | null;
  readonly frontMatterRaw: string | null;
  readonly frontMatterError: string | null;
  readonly text: string;
  readonly body: string;
  readonly bodyLine: number;
  readonly scan: ScanResult;
  /** 폴더 개요 페이지(index.md, index.mdx) */
  readonly isIndex: boolean;
  /** 이 페이지가 들어 있는 폴더 경로 */
  readonly folder: string;
  readonly root: string;
}

export interface KbFolder {
  readonly path: string;
  readonly name: string;
  readonly title: string;
  readonly index: KbPage | null;
  readonly folders: KbFolder[];
  readonly pages: KbPage[];
}

export interface Backlink {
  readonly from: KbPage;
  readonly link: ScannedLink;
}

export interface KbIndex {
  readonly pages: readonly KbPage[];
  readonly byPath: ReadonlyMap<string, KbPage>;
  readonly byId: ReadonlyMap<string, KbPage>;
  readonly roots: readonly KbFolder[];
  readonly backlinks: ReadonlyMap<string, readonly Backlink[]>;
  readonly resolve: (target: string) => KbPage | null;
}

const PAGE_FILE = /\.(md|mdx)$/i;

export function isKbPagePath(path: string): boolean {
  if (!PAGE_FILE.test(path)) return false;
  if (!KB_ROOTS.some((root) => path.startsWith(`${root.path}/`))) return false;
  // 정책: . 이나 _ 로 시작하는 폴더(_assets 등)는 편집 대상이 아님
  return !path.split('/').slice(0, -1).some((segment) => segment.startsWith('.') || segment.startsWith('_'));
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function stripExtension(name: string): string {
  return name.replace(PAGE_FILE, '');
}

function makePage(path: string, text: string): KbPage {
  const front = readFrontMatter(text);
  const fileName = stripExtension(baseName(path));
  const id = stringProp(front.data, 'id') ?? fileName;
  const folder = path.slice(0, path.lastIndexOf('/'));
  const root = KB_ROOTS.find((candidate) => path.startsWith(`${candidate.path}/`))?.path ?? folder;
  return {
    path,
    id,
    fileName,
    title: stringProp(front.data, 'title') ?? id,
    type: stringProp(front.data, 'type'),
    status: stringProp(front.data, 'status'),
    order: numberProp(front.data, 'order'),
    aliases: listProp(front.data, 'aliases'),
    formerIds: listProp(front.data, 'former_ids'),
    data: front.data,
    frontMatterRaw: front.raw,
    frontMatterError: front.error,
    text,
    body: front.body,
    bodyLine: front.bodyLine,
    scan: scanMarkdown(front.body, front.bodyLine),
    isIndex: fileName === 'index',
    folder,
    root,
  };
}

function comparePages(a: KbPage, b: KbPage): number {
  if (a.isIndex !== b.isIndex) return a.isIndex ? -1 : 1;
  const orderA = a.order ?? Number.POSITIVE_INFINITY;
  const orderB = b.order ?? Number.POSITIVE_INFINITY;
  if (orderA !== orderB) return orderA - orderB;
  return a.title.localeCompare(b.title, 'ko');
}

function buildTree(rootPath: string, rootTitle: string, pages: KbPage[]): KbFolder {
  interface Mutable {
    path: string;
    name: string;
    folders: Map<string, Mutable>;
    pages: KbPage[];
  }
  const root: Mutable = { path: rootPath, name: rootPath, folders: new Map(), pages: [] };
  for (const page of pages) {
    if (page.root !== rootPath) continue;
    const segments = page.folder.slice(rootPath.length).split('/').filter(Boolean);
    let node = root;
    let current = rootPath;
    for (const segment of segments) {
      current = `${current}/${segment}`;
      let next = node.folders.get(segment);
      if (!next) {
        next = { path: current, name: segment, folders: new Map(), pages: [] };
        node.folders.set(segment, next);
      }
      node = next;
    }
    node.pages.push(page);
  }
  const freeze = (node: Mutable, title?: string): KbFolder => {
    const sortedPages = [...node.pages].sort(comparePages);
    const index = sortedPages.find((page) => page.isIndex) ?? null;
    const folders = [...node.folders.values()].map((child) => freeze(child));
    folders.sort((a, b) => {
      const orderA = a.index?.order ?? Number.POSITIVE_INFINITY;
      const orderB = b.index?.order ?? Number.POSITIVE_INFINITY;
      if (orderA !== orderB) return orderA - orderB;
      return a.title.localeCompare(b.title, 'ko');
    });
    return { path: node.path, name: node.name, title: title ?? index?.title ?? node.name, index, folders, pages: sortedPages };
  };
  return freeze(root, rootTitle);
}

/** 원본 묶음의 페이지 파일(`content/kb`, `templates` 아래 .md·.mdx)로 색인을 만듭니다. */
export function buildKbIndex(files: Iterable<{ path: string; text: string }>): KbIndex {
  const pages: KbPage[] = [];
  for (const file of files) {
    if (isKbPagePath(file.path)) pages.push(makePage(file.path, file.text));
  }
  pages.sort((a, b) => a.path.localeCompare(b.path));
  const byPath = new Map(pages.map((page) => [page.path, page]));
  // 지식 베이스의 id가 템플릿의 id보다 앞섭니다.
  const byId = new Map<string, KbPage>();
  for (const page of pages) {
    const existing = byId.get(page.id);
    if (!existing || (existing.root !== 'content/kb' && page.root === 'content/kb')) byId.set(page.id, page);
  }
  const lowerId = new Map<string, KbPage>();
  const formerId = new Map<string, KbPage>();
  for (const page of byId.values()) {
    lowerId.set(page.id.toLowerCase(), page);
    for (const former of page.formerIds) formerId.set(former, page);
  }

  // 링크 대상 찾기(데이터베이스 편집기 정책 6.1의 1~5)
  const resolve = (target: string): KbPage | null => {
    const clean = target.trim();
    if (!clean) return null;
    const exact = byId.get(clean);
    if (exact) return exact;
    const noExt = stripExtension(clean);
    const last = noExt.slice(noExt.lastIndexOf('/') + 1);
    return byId.get(noExt) ?? byId.get(last) ?? lowerId.get(last.toLowerCase()) ?? formerId.get(last) ?? null;
  };

  const backlinks = new Map<string, Backlink[]>();
  for (const page of pages) {
    for (const link of page.scan.links) {
      const target = link.target ? resolve(link.target) : page;
      if (!target || target === page) continue;
      const list = backlinks.get(target.id) ?? [];
      list.push({ from: page, link });
      backlinks.set(target.id, list);
    }
  }

  const roots = KB_ROOTS.filter((root) => pages.some((page) => page.root === root.path)).map((root) => buildTree(root.path, root.title, pages));
  return { pages, byPath, byId, roots, backlinks, resolve };
}
