import { isMap, isScalar, isSeq, parseDocument, type Document, type Pair } from 'yaml';
import { siteUrlOf } from '../convert/context.ts';
import type { KbIndex, KbPage } from '../kb/kb-index.ts';
import { RELATION_FIELDS } from '../kb/summary.ts';

// 페이지 작업(데이터베이스 편집기 정책 12.4)에 쓰는 편집 원문 다루기.
// 속성 고치기(3.1 속성 화면), 템플릿으로 새 페이지, id 바꾸기·폴더 옮기기의 참조 다시 쓰기, 지우기 전 참조 찾기.

/** 관계 칸과 replaced_by: 다른 페이지의 id를 담는 속성 */
export const REFERENCE_FIELDS = [...RELATION_FIELDS, 'replaced_by'] as const;

export interface SourceFront {
  /** 머리말 YAML(--- 줄 제외). 없으면 null */
  readonly yaml: string | null;
  /** 머리말 전체(--- 줄과 끝 줄바꿈 포함)의 끝 위치 */
  readonly end: number;
  readonly body: string;
}

/** 편집 원문의 머리말과 본문을 나눕니다. 닫는 ---가 없으면 머리말이 없는 것으로 봅니다. */
export function splitFront(source: string): SourceFront {
  const text = source.replace(/^\uFEFF/, '');
  const offset = source.length - text.length;
  if (!/^---[ \t]*\r?\n/.test(text)) return { yaml: null, end: 0, body: source };
  const firstEnd = text.indexOf('\n') + 1;
  const close = /^---[ \t]*$/m;
  const rest = text.slice(firstEnd);
  const match = close.exec(rest);
  if (!match) return { yaml: null, end: 0, body: source };
  const yamlText = rest.slice(0, match.index).replace(/\r?\n$/, '');
  let end = firstEnd + match.index + match[0].length;
  if (text[end] === '\r') end++;
  if (text[end] === '\n') end++;
  return { yaml: yamlText, end: offset + end, body: source.slice(offset + end) };
}

export interface SourceProperties {
  readonly data: Record<string, unknown> | null;
  readonly keys: readonly string[];
  readonly error: string | null;
}

/** 편집 원문의 속성을 읽습니다(속성 화면). */
export function readProperties(source: string): SourceProperties {
  const front = splitFront(source);
  if (front.yaml === null) return { data: null, keys: [], error: null };
  const doc = parseDocument(front.yaml, { prettyErrors: false });
  if (doc.errors.length > 0) return { data: null, keys: [], error: doc.errors[0]!.message.split('\n')[0]! };
  const value = doc.toJS() as unknown;
  if (value === null || value === undefined) return { data: {}, keys: [], error: null };
  if (typeof value !== 'object' || Array.isArray(value)) return { data: null, keys: [], error: '속성 블록은 "이름: 값" 줄로 씁니다.' };
  return { data: value as Record<string, unknown>, keys: Object.keys(value), error: null };
}

function keyOf(pair: Pair): string | null {
  return isScalar(pair.key) ? String(pair.key.value) : null;
}

/**
 * 속성을 고칩니다. undefined는 지우기입니다. 새 속성은 order(템플릿 순서)의 자리에 넣습니다.
 * 머리말이 없으면 만듭니다. 고치지 않은 속성의 모양은 그대로 둡니다.
 */
export function writeProperties(source: string, patch: Readonly<Record<string, unknown>>, order: readonly string[] = []): string {
  const front = splitFront(source);
  const doc: Document = parseDocument(front.yaml ?? '', { prettyErrors: false });
  if (doc.errors.length > 0) throw new Error(`속성 블록을 읽지 못해 고칠 수 없습니다: ${doc.errors[0]!.message.split('\n')[0]}`);
  if (!isMap(doc.contents)) doc.contents = doc.createNode({}) as typeof doc.contents;
  const map = doc.contents as unknown as { items: Pair[] };
  for (const [key, value] of Object.entries(patch)) {
    const index = map.items.findIndex((pair) => keyOf(pair) === key);
    if (value === undefined) {
      if (index >= 0) map.items.splice(index, 1);
      continue;
    }
    const node = doc.createNode(value);
    if (index >= 0) {
      map.items[index]!.value = node;
      continue;
    }
    const pair = doc.createPair(key, node);
    const rank = order.indexOf(key);
    let at = map.items.length;
    if (rank >= 0) {
      const later = map.items.findIndex((item) => {
        const other = keyOf(item);
        const otherRank = other === null ? -1 : order.indexOf(other);
        return otherRank > rank;
      });
      if (later >= 0) at = later;
    }
    map.items.splice(at, 0, pair);
  }
  const yaml = map.items.length === 0 ? '' : doc.toString({ lineWidth: 0 });
  const head = `---\n${yaml}---\n`;
  const body = front.yaml === null ? (source.startsWith('\n') || source === '' ? source : `\n${source}`) : front.body;
  return `${head}${body}`;
}

/** 템플릿(templates/<유형>.mdx)을 새 페이지 내용으로 채웁니다(라이브러리 scripts/new-page.ts와 같은 자리 바꾸기). */
export function fillTemplate(template: string, input: { id: string; title: string; today: string; kind: string; sub: string }): string {
  let text = template.replaceAll('{{id}}', input.id).replaceAll('{{date}}', input.today);
  const doc = parseDocument('', { prettyErrors: false });
  const title = doc.createNode(input.title);
  const titleText = new (doc.constructor as typeof Document)(title).toString({ lineWidth: 0 }).trim();
  text = text.replace(/^title: .*$/m, `title: ${titleText}`);
  if (input.kind === 'theory' && input.sub) text = text.replace(/^domain: .*$/m, `domain: ${input.sub}`);
  if ((input.kind === 'code' || input.kind === 'error') && input.sub) text = text.replace(/^library: .*$/m, `library: ${input.sub}`);
  return text;
}

export interface RenameChange {
  readonly from: string;
  readonly to: string;
  /** 사이트 주소(카드 href, [글자](/kb/…) 링크) */
  readonly fromUrl: string;
  readonly toUrl: string;
  /** 이름을 바꾸는 그 페이지면 true: id, former_ids를 고칩니다 */
  readonly self?: boolean;
}

function sameTarget(raw: string, id: string): boolean {
  const target = raw.trim().replace(/\.mdx?$/i, '');
  const last = target.split('/').pop() ?? target;
  return last.toLowerCase() === id;
}

function renameAssetName(name: string, change: RenameChange): string {
  return name.startsWith(`${change.from}--`) ? `${change.to}--${name.slice(change.from.length + 2)}` : name;
}

function rewriteInline(line: string, change: RenameChange): string {
  // 코드 조각(`…`) 안은 건드리지 않습니다.
  const parts = line.split(/(`+[^`]*`+)/);
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part;
      let text = part.replace(/(!?)\[\[([^\]\n]+?)\]\]/g, (all, bang: string, inner: string) => {
        const pipe = inner.search(/\\?\|/);
        const head = pipe < 0 ? inner : inner.slice(0, pipe);
        const tail = pipe < 0 ? '' : inner.slice(pipe);
        const hash = head.indexOf('#');
        const target = hash < 0 ? head : head.slice(0, hash);
        const anchor = hash < 0 ? '' : head.slice(hash);
        if (bang && /\.[A-Za-z0-9]{2,5}$/.test(target.trim())) {
          const renamed = renameAssetName(target.trim(), change);
          return renamed === target.trim() ? all : `![[${renamed}${anchor}${tail}]]`;
        }
        if (!target.trim() || !sameTarget(target, change.from)) return all;
        return `${bang}[[${change.to}${anchor}${tail}]]`;
      });
      // 마크다운 이미지의 파일 이름과 지식 베이스 주소 링크
      text = text.replace(/(\]\()([^)\s]+)/g, (all, open: string, dest: string) => {
        const [path, hash] = dest.split('#') as [string, string | undefined];
        if (path === change.fromUrl) return `${open}${change.toUrl}${hash !== undefined ? `#${hash}` : ''}`;
        const file = path.split('/').pop() ?? '';
        const renamed = renameAssetName(decodeURIComponent(file), change);
        if (renamed !== decodeURIComponent(file)) return `${open}${path.slice(0, path.length - file.length).replace(`/${change.from}/`, `/${change.to}/`)}${encodeURI(renamed)}`;
        return all;
      });
      return text;
    })
    .join('');
}

function rewriteFront(yaml: string, change: RenameChange): { yaml: string; changed: boolean } {
  const doc = parseDocument(yaml, { prettyErrors: false });
  if (doc.errors.length > 0 || !isMap(doc.contents)) return { yaml, changed: false };
  let changed = false;
  const map = doc.contents;
  for (const pair of map.items) {
    const key = keyOf(pair as Pair);
    if (!key) continue;
    const value = (pair as Pair).value;
    if ((REFERENCE_FIELDS as readonly string[]).includes(key)) {
      if (isScalar(value) && typeof value.value === 'string' && value.value === change.from) {
        value.value = change.to;
        changed = true;
      } else if (isSeq(value)) {
        for (const item of value.items) {
          if (isScalar(item) && item.value === change.from) {
            item.value = change.to;
            changed = true;
          }
        }
      }
    }
    if (key === 'cover' && isScalar(value) && typeof value.value === 'string') {
      const renamed = renameAssetName(value.value, change);
      if (renamed !== value.value) {
        value.value = renamed;
        changed = true;
      }
    }
  }
  if (change.self) {
    const idPair = map.items.find((pair) => keyOf(pair as Pair) === 'id') as Pair | undefined;
    if (idPair && isScalar(idPair.value)) idPair.value.value = change.to;
    else (map as unknown as { set(key: string, value: unknown): void }).set('id', change.to);
    const former = map.get('former_ids', true);
    if (isSeq(former)) {
      if (!former.items.some((item) => isScalar(item) && item.value === change.from)) (former as unknown as { add(value: unknown): void }).add(doc.createNode(change.from));
    } else {
      const pairs = map.items as Pair[];
      const created = pairs.findIndex((pair) => keyOf(pair) === 'created');
      const pair = doc.createPair('former_ids', [change.from]);
      if (created >= 0) pairs.splice(created, 0, pair);
      else pairs.push(pair);
    }
    changed = true;
  }
  return { yaml: changed ? doc.toString({ lineWidth: 0 }).replace(/\n$/, '') : yaml, changed };
}

/**
 * id 바꾸기·폴더 옮기기(정책 12.4)로 한 페이지의 편집 원문을 다시 씁니다.
 * 위키링크·삽입의 대상, 관계 속성과 replaced_by, 카드(page·href), 지식 베이스 주소 링크, 이미지 이름 접두어를 바꿉니다.
 */
export function rewriteReferences(source: string, change: RenameChange): { text: string; changed: boolean } {
  const front = splitFront(source);
  let changed = false;
  let head = '';
  if (front.yaml !== null) {
    const result = rewriteFront(front.yaml, change);
    changed ||= result.changed;
    head = `---\n${result.yaml}${result.yaml ? '\n' : ''}---\n`;
  }
  const out: string[] = [];
  let fence: { char: string; length: number; info: string } | null = null;
  for (const line of front.body.split('\n')) {
    const marker = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1]![0] === fence.char && marker[1]!.length >= fence.length && !marker[2]!.trim()) {
        fence = null;
        out.push(line);
        continue;
      }
      if (fence.info === 'cards') {
        const next = line
          .replace(new RegExp(`^(\\s*(?:-\\s+)?page:\\s*)${change.from}(\\s*)$`), `$1${change.to}$2`)
          .replace(/^(\s*(?:-\s+)?href:\s*)(\S+)(\s*)$/, (all, open: string, url: string, end: string) => {
            const [path, hash] = url.split('#') as [string, string | undefined];
            return path === change.fromUrl ? `${open}${change.toUrl}${hash !== undefined ? `#${hash}` : ''}${end}` : all;
          });
        if (next !== line) changed = true;
        out.push(next);
      } else out.push(line);
      continue;
    }
    if (marker) {
      fence = { char: marker[1]![0]!, length: marker[1]!.length, info: marker[2]!.trim().split(/\s+/)[0]!.toLowerCase() };
      out.push(line);
      continue;
    }
    const next = rewriteInline(line, change);
    if (next !== line) changed = true;
    out.push(next);
  }
  const text = `${head}${out.join('\n')}`;
  return { text: changed ? text : source, changed };
}

/** 저장소 형식의 글이 이 사이트 주소를 링크나 카드에 적었는지 */
export function hasAddress(text: string, url: string): boolean {
  return [`href="${url}"`, `href="${url}#`, `](${url})`, `](${url}#`, `](${url} `].some((part) => text.includes(part));
}

export interface PageReference {
  readonly page: KbPage;
  readonly line: number | null;
  readonly kind: 'link' | 'embed' | 'property' | 'card';
  readonly detail: string;
}

/**
 * 이 페이지를 가리키는 곳(정책 12.4 "완전 삭제"): 다른 페이지의 링크·삽입, 관계 속성과 replaced_by, 카드 주소.
 * kb는 초안이 겹쳐진 색인(V-2)이라 고친 초안이 그대로 반영됩니다.
 */
export function findReferences(kb: KbIndex, target: Pick<KbPage, 'id' | 'path' | 'formerIds'>): PageReference[] {
  const ids = new Set([target.id, ...target.formerIds]);
  const url = siteUrlOf(target.path);
  const found: PageReference[] = [];
  for (const page of kb.pages) {
    if (page.path === target.path) continue;
    for (const link of page.scan.links) {
      if (!link.target) continue;
      const resolved = kb.resolve(link.target);
      if (resolved?.path === target.path || (!resolved && ids.has(link.target.toLowerCase()))) {
        found.push({ page, line: link.line, kind: link.embed ? 'embed' : 'link', detail: `${link.embed ? '!' : ''}[[${link.target}${link.anchor ? `#${link.anchor}` : ''}]]` });
      }
    }
    for (const key of REFERENCE_FIELDS) {
      const value = page.data?.[key];
      const values = Array.isArray(value) ? value : value === undefined ? [] : [value];
      if (values.some((item) => typeof item === 'string' && ids.has(item))) found.push({ page, line: null, kind: 'property', detail: `${key}: ${target.id}` });
    }
    const lines = page.body.split('\n');
    lines.forEach((text, index) => {
      if (!hasAddress(text, url)) return;
      const card = text.includes(`href="${url}`);
      found.push({ page, line: page.bodyLine + index, kind: card ? 'card' : 'link', detail: card ? `href="${url}"` : `](${url})` });
    });
  }
  return found;
}

/** 파일 이름이 이 페이지의 이미지인지(<id>--설명.확장자) */
export function isAssetOf(path: string, id: string): boolean {
  return new RegExp(`/_assets/${id}/[^/]+$`).test(path);
}

/** id 바꾸기·폴더 옮기기로 바뀌는 이미지 경로 */
export function movedAssetPath(path: string, change: { from: string; to: string; fromFolder: string; toFolder: string }): string {
  const name = path.split('/').pop()!;
  const renamed = name.startsWith(`${change.from}--`) ? `${change.to}--${name.slice(change.from.length + 2)}` : name;
  return `${change.toFolder}/_assets/${change.to}/${renamed}`;
}
