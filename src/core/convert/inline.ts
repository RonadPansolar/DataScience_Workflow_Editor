import { normalizeTag } from './frontmatter.ts';
import {
  BLOCK_ID,
  CANVAS_EXT,
  CONVERTIBLE_IMAGE_EXT,
  IMAGE_EXT,
  inlineCode,
  isWs,
  leftFlanking,
  leftFlankingCjk,
  MEDIA_EXT,
  normalizeText,
  PDF_EXT,
  plainText,
  rightFlanking,
  rightFlankingCjk,
  slugOf,
} from './text.ts';
import type { ConvertContext, LinkTarget } from './types.ts';
import { Reporter } from './types.ts';

// 인라인 변환(I 규칙 5절, L 규칙 6절, A 규칙 7.3, T-6). 편집 원문 글자 → 출력 MDX 글자.

export interface FootnoteState {
  /** 문서에 이미 있는 각주 이름 */
  readonly used: Set<string>;
  /** 인라인 각주(B-36)에서 만든 정의 줄 */
  readonly defs: string[];
}

export interface InlineEnv {
  readonly ctx: ConvertContext;
  readonly report: Reporter;
  /** 이 글의 첫 줄 번호 */
  readonly line: number;
  readonly inTable?: boolean;
  readonly inHeading?: boolean;
  /** 본문에서 찾은 태그(T-6) */
  readonly tags: string[];
  readonly footnotes: FootnoteState;
  /** 제목 안의 주석(I-14) */
  readonly headingComments?: string[];
  /** 지금 고치는 문서의 제목과 블록 id(같은 페이지 링크 L-3, L-9 검사). 없으면 색인의 저장소 판을 씀 */
  readonly self?: Pick<LinkTarget, 'blocks' | 'headings'>;
}

type Tok =
  | { t: 'out'; s: string }
  | { t: 'txt'; s: string }
  | { t: 'del'; ch: string; n: number; origN: number; open: boolean; close: boolean }
  | { t: 'tag'; name: string; closing: boolean; kind: TagKind; attrs: string; color?: string; line: number }
  | { t: 'emph'; kind: EmphKind; color?: string; tag?: string; attrs?: string; children: Tok[] };

type TagKind = 'strong' | 'em' | 'del' | 'mark' | 'color' | 'jsx' | 'drop';
type EmphKind = 'strong' | 'em' | 'del' | 'mark' | 'color' | 'jsx' | 'drop';

const HIGHLIGHT = 'rgba(234, 179, 8, 0.3)';
const HIGHLIGHT_COLORS: Record<string, string> = {
  '🟡': HIGHLIGHT,
  '🔴': 'rgba(239, 68, 68, 0.3)',
  '🟠': 'rgba(249, 115, 22, 0.3)',
  '🟢': 'rgba(34, 197, 94, 0.3)',
  '🔵': 'rgba(59, 130, 246, 0.3)',
  '🟣': 'rgba(168, 85, 247, 0.3)',
};
export const HIGHLIGHT_BY_COLOR: Record<string, string> = Object.fromEntries(Object.entries(HIGHLIGHT_COLORS).map(([emoji, color]) => [color, emoji]));
export const DEFAULT_HIGHLIGHT = HIGHLIGHT;

const CSS_COLOR_NAMES = new Set(
  (
    'black silver gray grey white maroon red purple fuchsia green lime olive yellow navy blue teal aqua orange aliceblue antiquewhite aquamarine azure beige bisque blanchedalmond blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen gainsboro ghostwhite gold goldenrod greenyellow honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow limegreen linen magenta mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite oldlace olivedrab orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue rebeccapurple rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna skyblue slateblue slategray slategrey snow springgreen steelblue tan thistle tomato turquoise violet wheat whitesmoke yellowgreen'
  ).split(' '),
);

/** I-9: CSS 색 이름, #rgb, #rrggbb, rgb()만 받음 */
export function validColor(value: string): boolean {
  const v = value.trim().toLowerCase();
  return CSS_COLOR_NAMES.has(v) || /^#[0-9a-f]{3}$|^#[0-9a-f]{6}$/.test(v) || /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/.test(v);
}

const BLOCKED_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select']);
const JSX_TAGS = new Set(['u', 'sub', 'sup', 'kbd', 'small', 'abbr']);
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;

function attrValue(attrs: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null;
}

function styleColor(style: string, property: 'color' | 'background-color' | 'background'): string | null {
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i').exec(style);
  return match ? match[1]!.trim() : null;
}

/** 위키링크 별칭 안의 서식 문자를 막습니다(L-12). */
export function escapeAlias(alias: string): string {
  return alias.replace(/([\\*_`$<{~=[\]])/g, '\\$1');
}

/** 3.2 기준의 인라인 수식: 여는 $ 뒤와 닫는 $ 앞이 공백이 아니고 닫는 $ 뒤가 숫자가 아님. 닫는 $의 위치를 돌려줌 */
export function inlineMathEnd(s: string, start: number): number {
  if (s[start] !== '$' || s[start + 1] === '$' || isWs(s[start + 1])) return -1;
  for (let j = start + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '\n' && s[j + 1] === '\n') return -1;
    if (c === '$') {
      if (s[j + 1] === '$') return -1;
      if (isWs(s[j - 1]) || /[0-9]/.test(s[j + 1] ?? '')) continue;
      return j;
    }
  }
  return -1;
}

/** `[`에서 시작하는 대괄호의 짝 `]` 위치(코드와 이스케이프를 건너뜀) */
function bracketEnd(s: string, start: number): number {
  let depth = 0;
  for (let j = start; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '`') {
      const run = /^`+/.exec(s.slice(j))![0].length;
      const close = s.indexOf('`'.repeat(run), j + run);
      if (close > 0) j = close + run - 1;
      continue;
    }
    if (c === '[') depth++;
    else if (c === ']') {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/** `(`에서 시작하는 링크 주소와 제목: 끝 위치, 주소, 제목 */
function linkDest(s: string, start: number): { end: number; dest: string; title: string } | null {
  if (s[start] !== '(') return null;
  let j = start + 1;
  while (s[j] === ' ') j++;
  let dest: string;
  if (s[j] === '<') {
    const close = s.indexOf('>', j);
    if (close < 0) return null;
    dest = s.slice(j + 1, close);
    j = close + 1;
  } else {
    let depth = 0;
    const from = j;
    for (; j < s.length; j++) {
      const c = s[j]!;
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) break;
        depth--;
      } else if (/\s/.test(c)) break;
    }
    dest = s.slice(from, j);
  }
  while (s[j] === ' ') j++;
  let title = '';
  if (s[j] === '"' || s[j] === "'") {
    const quote = s[j]!;
    const close = s.indexOf(quote, j + 1);
    if (close < 0) return null;
    title = s.slice(j, close + 1);
    j = close + 1;
    while (s[j] === ' ') j++;
  }
  if (s[j] !== ')') return null;
  return { end: j, dest, title };
}

function lineOf(env: InlineEnv, s: string, pos: number): number {
  let count = 0;
  for (let j = 0; j < pos; j++) if (s[j] === '\n') count++;
  return env.line + count;
}

export interface WikiParts {
  readonly target: string;
  readonly anchor: string | null;
  readonly alias: string | null;
}

/** [[대상#앵커|별칭]]의 안쪽(표 칸 안의 `\|` 포함) */
export function splitWiki(inner: string): WikiParts {
  const unescaped = inner.replace(/\\\|/g, '|');
  const bar = unescaped.indexOf('|');
  const head = bar < 0 ? unescaped : unescaped.slice(0, bar);
  const alias = bar < 0 ? null : unescaped.slice(bar + 1);
  const hash = head.indexOf('#');
  return {
    target: (hash < 0 ? head : head.slice(0, hash)).trim(),
    anchor: hash < 0 ? null : head.slice(hash + 1).trim(),
    alias: alias === null ? null : alias.trim(),
  };
}

function anchorExists(page: Pick<LinkTarget, 'blocks' | 'headings'>, anchor: string): boolean {
  if (page.blocks.has(anchor)) return true;
  const slug = slugOf(anchor);
  return page.headings.some((heading) => heading.text === anchor || heading.slug === slug || heading.slug === anchor);
}

export function convertInline(text: string, env: InlineEnv): string {
  const { ctx, report } = env;
  const s = text;
  const toks: Tok[] = [];
  const sep = env.inTable ? '\\|' : '|';
  const out = (value: string) => toks.push({ t: 'out', s: value });
  const txt = (value: string) => {
    const last = toks[toks.length - 1];
    if (last?.t === 'txt') last.s += value;
    else toks.push({ t: 'txt', s: value });
  };

  const wiki = (inner: string, pos: number): string => {
    const line = lineOf(env, s, pos);
    const parts = splitWiki(inner);
    let anchor = parts.anchor;
    if (anchor !== null && anchor.includes('#')) {
      anchor = anchor.split('#').filter(Boolean).at(-1) ?? anchor;
      report.norm('L-4');
    }
    if (!parts.target) {
      if (!anchor) return `[[${inner}]]`;
      report.norm('L-3');
      const self = env.self ?? ctx.index.page(ctx.fileId);
      if (anchor.startsWith('^')) {
        const block = anchor.slice(1);
        if (self && !self.blocks.has(block)) report.error('L-6', `이 페이지에 블록 ${block}이 없습니다.`, line, ['대상의 제목·블록 고르기']);
        return `[[${ctx.fileId}#${block}${parts.alias ? `${sep}${escapeAlias(parts.alias)}` : ''}]]`;
      }
      if (self && !anchorExists(self, anchor)) report.error('L-6', `이 페이지에 제목 "${anchor}"이 없습니다.`, line, ['대상의 제목·블록 고르기']);
      return `[[${ctx.fileId}#${anchor}${sep}${escapeAlias(parts.alias ?? plainText(anchor))}]]`;
    }
    const found = ctx.index.resolve(parts.target);
    if (!found) {
      const similar = ctx.index.byTitle(parts.target);
      report.error('L-2', `링크 대상 페이지 "${parts.target}"을 찾지 못했습니다.`, line, similar ? [`그 페이지로 잇기: ${similar.id}`] : ['새 페이지 만들기']);
      return `[[${inner}]]`;
    }
    if (found.viaFormer) report.warn('L-2', `옛 id ${parts.target}로 쓴 링크를 새 id ${found.page.id}로 바꿉니다.`, line);
    else if (found.page.id !== parts.target) report.norm('L-2');
    let anchorOut = '';
    if (anchor) {
      if (anchor.startsWith('^')) {
        let block = anchor.slice(1);
        report.norm('L-5');
        if (block !== block.toLowerCase() && BLOCK_ID.test(block.toLowerCase())) {
          block = block.toLowerCase();
          report.norm('L-27');
        }
        if (!found.page.blocks.has(block)) report.error('L-6', `${found.page.id}에 블록 ${block}이 없습니다.`, line, ['대상의 제목·블록 고르기']);
        anchorOut = `#${block}`;
      } else {
        if (!anchorExists(found.page, anchor)) report.error('L-6', `${found.page.id}에 제목이나 블록 "${anchor}"이 없습니다.`, line, ['대상의 제목·블록 고르기']);
        anchorOut = `#${anchor}`;
      }
    }
    if (parts.alias !== null && /[\\*_`$<{~=[\]]/.test(parts.alias)) report.norm('L-12');
    return `[[${found.page.id}${anchorOut}${parts.alias ? `${sep}${escapeAlias(parts.alias)}` : ''}]]`;
  };

  const image = (name: string, rest: readonly string[], pos: number, fromMarkdown: string | null): string => {
    const line = lineOf(env, s, pos);
    const size = rest.length > 0 && /^\d+(x\d+)?$/.test(rest[rest.length - 1]!.trim()) ? rest[rest.length - 1]!.trim() : null;
    const alt = (size ? rest.slice(0, -1) : rest).join('|').trim();
    if (fromMarkdown) report.norm(fromMarkdown);
    if (CONVERTIBLE_IMAGE_EXT.test(name)) {
      report.error('A-8', `${name}은 사이트가 받지 않는 형식입니다. 이미지 넣기로 다시 넣으면 WebP로 바꿉니다.`, line);
    } else if (!ctx.index.assets.has(name)) {
      report.error('A-2', `이미지 파일 ${name}을 찾지 못했습니다. 이미지는 _assets/<페이지 id>/에 둡니다.`, line, ['이미지 넣기']);
    }
    if (!alt) report.error('A-6', `이미지 ${name}에 대체 텍스트가 없습니다.`, line, ['대체 텍스트 입력']);
    let width = size;
    if (size && size.includes('x')) {
      width = size.split('x')[0]!;
      report.notice('A-7', `이미지 크기 ${size}는 폭(${width})만 씁니다.`, line);
    }
    return `![[${name}${alt ? `${sep}${alt}` : ''}${width ? `${sep}${width}` : ''}]]`;
  };

  const embed = (inner: string, pos: number): string => {
    const line = lineOf(env, s, pos);
    const raw = inner.replace(/\\\|/g, '|');
    const [head, ...rest] = raw.split('|');
    const name = head!.trim();
    const file = name.split('#')[0]!.split('/').at(-1)!;
    if (IMAGE_EXT.test(file) || CONVERTIBLE_IMAGE_EXT.test(file)) return image(file, rest, pos, file !== name ? 'A-2' : null);
    if (MEDIA_EXT.test(file)) {
      report.error('U-2', `오디오·동영상(${file})은 사이트에 넣을 수 없습니다.`, line, ['바깥 링크로']);
      return `![[${inner}]]`;
    }
    if (PDF_EXT.test(file)) {
      report.error('U-3', `PDF(${file})는 사이트에 넣을 수 없습니다.`, line, ['바깥 링크로']);
      return `![[${inner}]]`;
    }
    if (CANVAS_EXT.test(file)) {
      report.error('U-4', `캔버스·베이스(${file})는 사이트에서 쓸 수 없습니다.`, line);
      return `![[${inner}]]`;
    }
    if (/\.[A-Za-z0-9]{1,5}$/.test(file) && !/\.mdx?$/i.test(file)) {
      report.error('A-13', `이미지가 아닌 첨부 파일(${file})은 사이트에 넣을 수 없습니다.`, line, ['바깥 링크로']);
      return `![[${inner}]]`;
    }
    const parts = splitWiki(inner);
    const found = parts.target ? ctx.index.resolve(parts.target) : ctx.index.resolve(ctx.fileId);
    if (!found) {
      report.error('L-2', `삽입 대상 페이지 "${parts.target}"을 찾지 못했습니다.`, line, ['새 페이지 만들기']);
      return `![[${inner}]]`;
    }
    if (parts.alias !== null) report.notice('L-18', '삽입에 붙인 별칭이나 크기는 출력에서 지웁니다.', line);
    let anchor = parts.anchor;
    if (!anchor) {
      report.error('L-16', `노트 전체 삽입(![[${parts.target}]])은 사이트에 없습니다.`, line, ['링크로 바꾸기', 'summary 블록 삽입']);
      return `![[${inner}]]`;
    }
    if (anchor.includes('#')) anchor = anchor.split('#').filter(Boolean).at(-1) ?? anchor;
    const block = anchor.startsWith('^') ? anchor.slice(1) : anchor;
    if (anchor.startsWith('^')) report.norm('L-14');
    if (!found.page.blocks.has(block)) {
      if (!anchor.startsWith('^') && anchorExists(found.page, anchor)) {
        report.error('L-17', `제목 삽입(![[${found.page.id}#${anchor}]])은 사이트에 없습니다.`, line, ['그 제목 아래를 블록으로 감싸고 블록 삽입', '링크로 바꾸기']);
      } else {
        report.error('L-6', `${found.page.id}에 블록 ${block}이 없습니다.`, line, ['대상의 제목·블록 고르기']);
      }
    }
    return `![[${found.page.id}#${block}]]`;
  };

  const markdownLink = (label: string, dest: string, title: string, pos: number, isImage: boolean): string | null => {
    const line = lineOf(env, s, pos);
    const cleanDest = dest.startsWith('<') ? dest.slice(1, -1) : dest;
    if (isImage) {
      if (/^https?:\/\//i.test(cleanDest)) {
        if (/youtube\.com|youtu\.be|twitter\.com|x\.com/i.test(cleanDest)) {
          report.error('U-5', '웹 페이지 삽입은 사이트에 없습니다.', line, ['링크로 바꾸기']);
          return null;
        }
        report.warn('A-12', '바깥 주소의 이미지는 그 사이트가 바뀌면 깨집니다.', line);
        return `![${label}](${cleanDest.replace(/ /g, '%20')}${title ? ` ${title}` : ''})`;
      }
      const file = decodeURIComponent(cleanDest).split('/').at(-1)!;
      const [alt, ...rest] = label.split('|');
      return image(file, [alt ?? '', ...rest], pos, cleanDest.includes('_assets') ? 'A-4' : 'A-3');
    }
    if (/^(obsidian:|file:)/i.test(cleanDest)) {
      report.error('L-11', `${cleanDest.split(':')[0]}: 주소는 사이트에서 열 수 없습니다.`, line);
      return null;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(cleanDest)) {
      if (cleanDest.includes(' ') || dest.startsWith('<')) report.norm('I-24');
      return `[${convertInline(label, { ...env, line })}](${cleanDest.replace(/ /g, '%20')}${title ? ` ${title}` : ''})`;
    }
    const decoded = decodeURIComponent(cleanDest.replace(/\+/g, '%2B'));
    const [pathPart, fragment] = decoded.split('#') as [string, string | undefined];
    const text = plainText(label);
    if (!pathPart && fragment) {
      report.norm('L-9');
      const self = env.self ?? ctx.index.page(ctx.fileId);
      if (self && !anchorExists(self, fragment)) report.error('L-6', `이 페이지에 제목 "${fragment}"이 없습니다.`, line);
      return `[[${ctx.fileId}#${fragment}${sep}${escapeAlias(text)}]]`;
    }
    if (pathPart.startsWith('/kb/') || pathPart === '/kb') {
      const target = ctx.index.byUrl(pathPart.replace(/\/$/, ''));
      if (target) {
        report.norm('L-8');
        return `[[${target.id}${fragment ? `#${fragment}` : ''}${sep}${escapeAlias(text)}]]`;
      }
      return `[${convertInline(label, { ...env, line })}](${cleanDest}${title ? ` ${title}` : ''})`;
    }
    if (pathPart.startsWith('/')) return `[${convertInline(label, { ...env, line })}](${cleanDest}${title ? ` ${title}` : ''})`;
    const file = pathPart.split('/').at(-1)!.replace(/\.mdx?$/, '');
    const found = /\.mdx?$/.test(pathPart) ? ctx.index.resolve(file) : null;
    if (!found) {
      report.error('L-11', `보관함 밖 상대 경로(${cleanDest})는 쓸 수 없습니다.`, line);
      return null;
    }
    report.norm('L-7');
    if (fragment && !anchorExists(found.page, fragment.replace(/^\^/, ''))) report.error('L-6', `${found.page.id}에 제목이나 블록 "${fragment}"이 없습니다.`, line);
    return `[[${found.page.id}${fragment ? `#${fragment.replace(/^\^/, '')}` : ''}${sep}${escapeAlias(text)}]]`;
  };

  const renderComment = (content: string, pos: number, rule: string): void => {
    if (rule !== 'I-10') report.norm(rule);
    report.norm('I-10');
    const body = content.trim().replace(/\*\//g, () => {
      report.norm('I-13');
      return '*\\/';
    });
    if (env.inHeading && env.headingComments) {
      env.headingComments.push(body);
      report.notice('I-14', '제목 안의 주석은 제목 다음 줄의 주석으로 옮깁니다.', lineOf(env, s, pos));
      return;
    }
    out(body ? `{/* ${body} */}` : '{/* */}');
  };

  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    const prev = s[i - 1];
    if (c === '\\' && i + 1 < s.length && ASCII_PUNCT.test(s[i + 1]!)) {
      const n = s[i + 1]!;
      const lineStart = i === 0 || prev === '\n';
      // 줄 앞의 \#는 제목이 될 때(# 뒤에 공백)만 남기고, 그 밖의 #는 글자로 씁니다(MDX에서 같은 글자).
      const headingLike = lineStart && /^#*(?:[ \t]|$)/.test(s.slice(i + 2));
      if (n === '=' || n === '%' || (n === '#' && !headingLike)) {
        txt(n);
        report.norm('I-4');
      } else out(`\\${n}`);
      i += 2;
      continue;
    }
    if (c === '`') {
      const run = /^`+/.exec(s.slice(i))![0].length;
      let close = -1;
      for (let j = i + run; j < s.length; j++) {
        if (s[j] !== '`') continue;
        const other = /^`+/.exec(s.slice(j))![0].length;
        if (other === run) {
          close = j;
          break;
        }
        j += other - 1;
      }
      if (close < 0) {
        out('`'.repeat(run));
        i += run;
      } else {
        out(s.slice(i, close + run));
        i = close + run;
      }
      continue;
    }
    if (c === '$') {
      if (s[i + 1] === '$') {
        const close = s.indexOf('$$', i + 2);
        if (close > 0) {
          report.notice('B-31', '문장 안의 $$…$$ 수식은 따로 된 수식 블록으로 쓰는 것이 좋습니다.', lineOf(env, s, i));
          out(s.slice(i, close + 2));
          i = close + 2;
          continue;
        }
        out('\\$\\$');
        i += 2;
        continue;
      }
      const end = inlineMathEnd(s, i);
      if (end > 0) {
        const tex = s.slice(i + 1, end);
        const problem = ctx.checkMath?.(tex, false) ?? null;
        if (problem) report.error('B-32', `수식을 읽지 못했습니다: ${problem}`, lineOf(env, s, i));
        out(s.slice(i, end + 1));
        i = end + 1;
        continue;
      }
      out('\\$');
      report.norm('I-19');
      i++;
      continue;
    }
    if (c === '%' && s[i + 1] === '%') {
      const close = s.indexOf('%%', i + 2);
      if (close < 0) {
        report.error('I-15', '닫지 않은 주석(%%)입니다. Obsidian은 문서 끝까지 숨깁니다.', lineOf(env, s, i), ['주석 닫기']);
        out(s.slice(i));
        break;
      }
      renderComment(s.slice(i + 2, close), i, 'I-10');
      i = close + 2;
      continue;
    }
    if (s.startsWith('<!--', i)) {
      const close = s.indexOf('-->', i + 4);
      if (close < 0) {
        report.error('I-15', '닫지 않은 HTML 주석입니다.', lineOf(env, s, i), ['주석 닫기']);
        out(s.slice(i));
        break;
      }
      renderComment(s.slice(i + 4, close), i, 'I-12');
      i = close + 3;
      continue;
    }
    if (c === '!' && s.startsWith('[[', i + 1)) {
      const close = s.indexOf(']]', i + 3);
      if (close > 0) {
        out(embed(s.slice(i + 3, close), i));
        i = close + 2;
        continue;
      }
    }
    if (c === '[' && s[i + 1] === '[') {
      const close = s.indexOf(']]', i + 2);
      if (close > 0) {
        out(wiki(s.slice(i + 2, close), i));
        i = close + 2;
        continue;
      }
    }
    if (c === '[' && s[i + 1] === '^') {
      const match = /^\[\^([^\]\s]+)\]/.exec(s.slice(i));
      if (match) {
        out(match[0]);
        i += match[0].length;
        continue;
      }
    }
    if (c === '^' && s[i + 1] === '[') {
      const close = bracketEnd(s, i + 1);
      if (close > 0) {
        let n = 1;
        while (env.footnotes.used.has(`i${n}`)) n++;
        const name = `i${n}`;
        env.footnotes.used.add(name);
        env.footnotes.defs.push(`[^${name}]: ${convertInline(s.slice(i + 2, close), { ...env, line: lineOf(env, s, i) })}`);
        report.norm('B-36');
        out(`[^${name}]`);
        i = close + 1;
        continue;
      }
    }
    if ((c === '!' && s[i + 1] === '[') || c === '[') {
      const start = c === '!' ? i + 1 : i;
      const close = bracketEnd(s, start);
      const link = close > 0 ? linkDest(s, close + 1) : null;
      if (link) {
        const rendered = markdownLink(s.slice(start + 1, close), link.dest, link.title, i, c === '!');
        out(rendered ?? s.slice(i, link.end + 1));
        i = link.end + 1;
        continue;
      }
      if (c === '!') {
        txt('!');
        i++;
        continue;
      }
    }
    if (c === '<') {
      const auto = /^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/.exec(s.slice(i));
      if (auto) {
        report.norm('I-25');
        out(`[${auto[1]}](${auto[1]})`);
        i += auto[0].length;
        continue;
      }
      const mail = /^<([^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+)>/.exec(s.slice(i));
      if (mail) {
        report.norm('I-25');
        out(`[${mail[1]}](mailto:${mail[1]})`);
        i += mail[0].length;
        continue;
      }
      const tag = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/.exec(s.slice(i));
      if (tag) {
        const line = lineOf(env, s, i);
        const closing = tag[1] === '/';
        const name = tag[2]!.toLowerCase();
        const attrs = tag[3] ?? '';
        i += tag[0].length;
        if (name === 'br') {
          if (tag[0] !== '<br />') report.norm('I-29');
          out('<br />');
          continue;
        }
        if (BLOCKED_TAGS.has(name) || /\son[a-z]+\s*=/i.test(attrs)) {
          report.error('I-31', `<${name}>${/\son[a-z]+\s*=/i.test(attrs) ? '의 이벤트 속성' : ''}은 쓸 수 없습니다.`, line);
          continue;
        }
        if (name === 'code' && !closing) {
          const end = s.indexOf('</code>', i);
          const code = end < 0 ? s.slice(i) : s.slice(i, end);
          report.norm('I-27');
          out(inlineCode(code.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')));
          i = end < 0 ? s.length : end + '</code>'.length;
          continue;
        }
        if (name === 'a' && !closing) {
          const end = s.indexOf('</a>', i);
          const href = attrValue(attrs, 'href');
          const label = end < 0 ? s.slice(i) : s.slice(i, end);
          i = end < 0 ? s.length : end + '</a>'.length;
          if (href) {
            report.norm('I-27');
            out(markdownLink(label, href, '', i, false) ?? label);
          } else {
            report.notice('I-30', '주소 없는 <a>는 글자만 남깁니다.', line);
            txt(label);
          }
          continue;
        }
        if (name === 'img') {
          const src = attrValue(attrs, 'src') ?? '';
          const alt = attrValue(attrs, 'alt') ?? '';
          const width = attrValue(attrs, 'width');
          report.norm('A-5');
          out(markdownLink(`${alt}${width ? `|${width.replace(/px$/, '')}` : ''}`, src, '', i, true) ?? '');
          continue;
        }
        if (name === 'audio' || name === 'video') {
          report.error('U-2', `<${name}>는 사이트에 넣을 수 없습니다.`, line, ['바깥 링크로']);
          continue;
        }
        let kind: TagKind | null = null;
        let color: string | undefined;
        if (name === 'b' || name === 'strong') kind = 'strong';
        else if (name === 'i' || name === 'em') kind = 'em';
        else if (name === 's' || name === 'strike' || name === 'del') kind = 'del';
        else if (name === 'mark') {
          kind = 'mark';
          const bg = styleColor(attrValue(attrs, 'style') ?? '', 'background-color') ?? styleColor(attrValue(attrs, 'style') ?? '', 'background');
          if (bg) {
            if (!validColor(bg) && !/^rgba\(/.test(bg)) report.error('I-9', `형광펜 색 ${bg}은 쓸 수 없습니다.`, line);
            color = bg;
          }
          report.norm('I-7');
        } else if (name === 'span' || name === 'font') {
          const value = name === 'font' ? attrValue(attrs, 'color') : styleColor(attrValue(attrs, 'style') ?? '', 'color');
          if (closing || value) {
            kind = 'color';
            if (value) {
              if (!validColor(value)) report.error('I-9', `글씨색 ${value}은 쓸 수 없습니다. CSS 색 이름, #rgb, #rrggbb, rgb()만 받습니다.`, line);
              color = value.trim();
              report.norm('I-8');
            }
          } else {
            kind = 'drop';
            report.notice('I-30', '색이 없는 <span>은 글자만 남깁니다.', line);
          }
        } else if (JSX_TAGS.has(name)) {
          kind = 'jsx';
          if (!closing && /\s(class|id|style)\s*=/i.test(attrs)) report.notice('I-30', `<${name}>의 class·id·style 속성은 지웁니다.`, line);
        }
        if (!kind) {
          report.error('I-32', `<${name}> 태그는 쓸 수 없습니다.`, line, ['태그를 지우고 글자 남기기']);
          continue;
        }
        if (tag[4] === '/' && !closing) continue;
        if (kind === 'strong' || kind === 'em' || kind === 'del') report.norm('I-27');
        toks.push({ t: 'tag', name: name === 'font' ? 'span' : name, closing, kind, attrs, color, line });
        continue;
      }
      out('\\<');
      report.norm('I-17');
      i++;
      continue;
    }
    if (c === '{') {
      out('\\{');
      report.norm('I-16');
      i++;
      continue;
    }
    if ((c === 'h' || c === 'H') && /^https?:\/\//i.test(s.slice(i, i + 8)) && !/[\p{L}\p{N}]/u.test(prev ?? '')) {
      const match = /^https?:\/\/[^\s<>]*/i.exec(s.slice(i))!;
      let url = match[0];
      while (/[.,:;!?'"]$/.test(url) || (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0))) url = url.slice(0, -1);
      out(url);
      i += url.length;
      continue;
    }
    if (c === '#' && (i === 0 || isWs(prev))) {
      const match = /^#([\p{L}\p{N}_\-/]+)/u.exec(s.slice(i));
      if (match && /[^\d]/.test(match[1]!) && !match[1]!.startsWith('/')) {
        const { tag } = normalizeTag(match[1]!, ctx.tags);
        env.tags.push(tag);
        report.notice('T-6', `본문의 태그 #${match[1]}는 사이트에 글자로 보이고, 속성 tags에 더합니다.`, lineOf(env, s, i));
        out(match[0]);
        i += match[0].length;
        continue;
      }
    }
    if (c === '*' || c === '_' || c === '~' || c === '=') {
      const run = new RegExp(`^\\${c}+`).exec(s.slice(i))![0].length;
      const before = s[i - 1];
      const after = s[i + run];
      if (c === '~' && run !== 2) {
        out('\\~'.repeat(run));
        report.norm('I-20');
        i += run;
        continue;
      }
      if (c === '=' && run !== 2) {
        txt('='.repeat(run));
        i += run;
        continue;
      }
      let open: boolean;
      let close: boolean;
      if (c === '_') {
        const lf = leftFlanking(before, after);
        const rf = rightFlanking(before, after);
        open = lf && (!rf || /[\p{P}\p{S}]/u.test(before ?? ''));
        close = rf && (!lf || /[\p{P}\p{S}]/u.test(after ?? ''));
      } else {
        open = leftFlankingCjk(before, after);
        close = rightFlankingCjk(before, after);
      }
      toks.push({ t: 'del', ch: c, n: run, origN: run, open, close });
      i += run;
      continue;
    }
    txt(c);
    i++;
  }

  const items = pair(toks);
  const nodes: { tok: Extract<Tok, { t: 'emph' }>; open: string; close: string }[] = [];
  let pid = 0;
  const render = (list: readonly Tok[]): string => {
    let result = '';
    for (const tok of list) {
      if (tok.t === 'out') result += tok.s;
      else if (tok.t === 'txt') result += normalizeText(tok.s);
      else if (tok.t === 'del') result += tok.ch === '~' ? '\\~'.repeat(tok.n) : tok.ch.repeat(tok.n);
      else if (tok.t === 'tag') {
        if (tok.kind !== 'drop') report.error('I-32', `짝이 맞지 않는 <${tok.closing ? '/' : ''}${tok.name}> 태그입니다.`, tok.line, ['태그를 지우고 글자 남기기']);
      } else {
        const open = String.fromCharCode(0xe000 + pid * 2);
        const close = String.fromCharCode(0xe001 + pid * 2);
        pid++;
        const inner = render(tok.children);
        nodes.push({ tok, open, close });
        result += open + inner + close;
      }
    }
    return result;
  };
  let result = render(items);
  const isMarker = (ch: string | undefined) => ch !== undefined && ch >= '' && ch <= '';
  const around = (ch: string | undefined) => (isMarker(ch) ? '*' : ch);
  for (const { tok, open, close } of nodes) {
    const a = result.indexOf(open);
    const b = result.indexOf(close);
    const before = around(result[a - 1]);
    const first = around(result[a + 1]);
    const last = around(result[b - 1]);
    const after = around(result[b + 1]);
    const valid = leftFlanking(before, first) && rightFlanking(last, after);
    let o = '';
    let e = '';
    switch (tok.kind) {
      case 'strong':
        [o, e] = valid ? ['**', '**'] : ['<strong>', '</strong>'];
        break;
      case 'em':
        [o, e] = valid ? ['*', '*'] : ['<em>', '</em>'];
        break;
      case 'del':
        [o, e] = valid ? ['~~', '~~'] : ['<del>', '</del>'];
        break;
      case 'mark':
        o = `<mark style={{backgroundColor: '${tok.color ?? HIGHLIGHT}', color: 'inherit'}}>`;
        e = '</mark>';
        break;
      case 'color':
        o = tok.color ? `<span style={{color: '${tok.color}'}}>` : '<span>';
        e = '</span>';
        break;
      case 'jsx': {
        const title = tok.tag === 'abbr' ? attrValue(tok.attrs ?? '', 'title') : null;
        o = `<${tok.tag}${title !== null ? ` title=${title.includes('"') || title.includes('\\') ? `{'${title.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'}` : `"${title}"`}` : ''}>`;
        e = `</${tok.tag}>`;
        break;
      }
      case 'drop':
        break;
    }
    if (!valid && (tok.kind === 'strong' || tok.kind === 'em' || tok.kind === 'del')) report.norm('I-3');
    result = result.slice(0, a) + o + result.slice(a + 1, b) + e + result.slice(b + 1);
  }
  return result;

  function pair(list: Tok[]): Tok[] {
    const openers: Tok[] = [];
    let k = 0;
    while (k < list.length) {
      const tok = list[k]!;
      if (tok.t === 'tag') {
        if (!tok.closing) {
          openers.push(tok);
          k++;
          continue;
        }
        let found = -1;
        for (let o = openers.length - 1; o >= 0; o--) {
          const opener = openers[o]!;
          if (opener.t === 'tag' && opener.name === tok.name && !opener.closing) {
            found = o;
            break;
          }
        }
        if (found < 0) {
          k++;
          continue;
        }
        const opener = openers[found] as Extract<Tok, { t: 'tag' }>;
        openers.length = found;
        const a = list.indexOf(opener);
        const node: Tok = {
          t: 'emph',
          kind: opener.kind,
          color: opener.color,
          tag: opener.name,
          attrs: opener.attrs,
          children: list.slice(a + 1, k),
        };
        if (opener.kind === 'mark') markColor(node);
        list.splice(a, k - a + 1, node);
        k = a + 1;
        continue;
      }
      if (tok.t === 'del' && tok.close) {
        let matched = true;
        while (matched && tok.n > 0) {
          matched = false;
          for (let o = openers.length - 1; o >= 0; o--) {
            const opener = openers[o]!;
            if (opener.t !== 'del' || opener.ch !== tok.ch || opener.n === 0) continue;
            if ((tok.ch === '~' || tok.ch === '=') && (opener.n !== 2 || tok.n !== 2)) continue;
            if ((tok.ch === '*' || tok.ch === '_') && (opener.close || tok.open) && (opener.origN + tok.origN) % 3 === 0 && !(opener.origN % 3 === 0 && tok.origN % 3 === 0)) continue;
            const use = tok.ch === '*' || tok.ch === '_' ? (opener.n >= 2 && tok.n >= 2 ? 2 : 1) : 2;
            const a = list.indexOf(opener);
            const b = list.indexOf(tok);
            const kind: EmphKind = tok.ch === '~' ? 'del' : tok.ch === '=' ? 'mark' : use === 2 ? 'strong' : 'em';
            const node: Tok = { t: 'emph', kind, children: list.slice(a + 1, b) };
            if (kind === 'mark') {
              report.norm('I-5');
              markColor(node);
            } else if (tok.ch === '_') report.norm('I-2');
            list.splice(a + 1, b - a - 1, node);
            opener.n -= use;
            tok.n -= use;
            openers.length = o + 1;
            if (opener.n === 0) {
              openers.length = o;
              list.splice(list.indexOf(opener), 1);
            }
            matched = true;
            break;
          }
        }
        k = list.indexOf(tok);
        if (tok.n === 0) {
          list.splice(k, 1);
          continue;
        }
        if (tok.open) openers.push(tok);
        k++;
        continue;
      }
      if (tok.t === 'del' && tok.open) openers.push(tok);
      k++;
    }
    return list;
  }

  function markColor(node: Extract<Tok, { t: 'emph' }>): void {
    const first = node.children[0];
    if (first?.t === 'txt') {
      const emoji = Object.keys(HIGHLIGHT_COLORS).find((item) => first.s.startsWith(item));
      if (emoji) {
        node.color = HIGHLIGHT_COLORS[emoji];
        first.s = first.s.slice(emoji.length);
        report.norm('I-6');
      }
    }
  }
}
