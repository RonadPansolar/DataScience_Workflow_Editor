import { parse as parseYamlValue } from 'yaml';
import { isBlank, parseBlocks, type Block, type Line, type ListItem } from './blocks.ts';
import { convertFrontMatter, normalizeTag } from './frontmatter.ts';
import { convertInline, type FootnoteState, type InlineEnv } from './inline.ts';
import { SHIKI_LANGUAGES } from './shiki-languages.ts';
import { BLOCK_ID, fenceFor, jsString, jsxAttr, normalizeNewlines, plainText, Slugger, slugOf } from './text.ts';
import type { ConvertContext, ConvertResult } from './types.ts';
import { Reporter } from './types.ts';

// 변환(C): 편집 원문 → 출력(정책 4~8절). 결정적이고 멱등입니다(9.3).

const CALLOUT_TYPE: Record<string, string> = {
  note: 'info', info: 'info', todo: 'info', abstract: 'info', summary: 'info', tldr: 'info', question: 'info', help: 'info', faq: 'info', example: 'info', quote: 'info', cite: 'info',
  tip: 'idea', hint: 'idea', important: 'idea',
  success: 'success', check: 'success', done: 'success',
  warning: 'warn', caution: 'warn', attention: 'warn',
  failure: 'error', fail: 'error', missing: 'error', danger: 'error', error: 'error', bug: 'error',
};

const CALLOUT_HEAD = /^\[!([^\]|]+)(?:\|([^\]]*))?\]([-+]?)(?:[ \t]+(.*))?$/;

interface DocState {
  readonly ctx: ConvertContext;
  readonly report: Reporter;
  readonly tags: string[];
  readonly footnotes: FootnoteState;
  readonly blockIds: Map<string, number>;
  readonly headingSlugs: Set<string>;
  readonly self: { blocks: Set<string>; headings: { text: string; slug: string }[] };
  title: string | null;
  first: boolean;
  /** 맨 위 블록마다 (본문 출력 줄 위치, 편집 원문 줄) — V-5 소스 맵 */
  readonly anchors: { out: number; src: number }[];
}

function env(state: DocState, line: number, extra: Partial<InlineEnv> = {}): InlineEnv {
  return { ctx: state.ctx, report: state.report, line, tags: state.tags, footnotes: state.footnotes, self: state.self, ...extra };
}

/** 편집 원문을 머리말과 본문 줄로 나눕니다. */
export function splitSource(source: string): { frontMatter: string | null; body: Line[]; bodyStart: number } {
  const text = normalizeNewlines(source);
  const lines = text.split('\n');
  if (lines[0] === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] === '---' || lines[i] === '...') {
        return {
          frontMatter: lines.slice(1, i).join('\n'),
          body: lines.slice(i + 1).map((line, index) => ({ text: line, no: i + 2 + index })),
          bodyStart: i + 2,
        };
      }
    }
  }
  return { frontMatter: null, body: lines.map((line, index) => ({ text: line, no: index + 1 })), bodyStart: 1 };
}

export function convertPage(source: string, ctx: ConvertContext): ConvertResult {
  const report = new Reporter();
  if (/^\uFEFF/.test(source) || /\r/.test(source)) report.norm('B-0a');
  const { frontMatter, body } = splitSource(source);
  let title: string | null = null;
  if (frontMatter !== null) {
    const match = /^title:[ \t]*(.*)$/m.exec(frontMatter);
    if (match) {
      try {
        const value = parseYamlValue(`v: ${match[1]}`) as { v?: unknown };
        title = typeof value?.v === 'string' ? value.v : String(value?.v ?? '');
      } catch {
        title = match[1]!.trim();
      }
    }
  }
  const used = new Set<string>();
  for (const line of body) for (const match of line.text.matchAll(/\[\^([^\]\s]+)\]/g)) used.add(match[1]!);
  const state: DocState = {
    ctx,
    report,
    tags: [],
    footnotes: { used, defs: [] },
    blockIds: new Map(),
    headingSlugs: new Set(),
    self: { blocks: new Set(), headings: [] },
    title,
    first: true,
    anchors: [],
  };
  const blocks = parseBlocks(body);
  const slugger = new Slugger();
  for (const block of blocks) {
    if (block.k !== 'heading') continue;
    const text = plainText(block.text);
    state.headingSlugs.add(slugOf(text));
    state.self.headings.push({ text, slug: slugger.slug(text) });
  }
  for (const line of body) {
    const match = /[ \t]\^([A-Za-z0-9-]+)[ \t]*$/.exec(line.text) ?? /^\^([A-Za-z0-9-]+)[ \t]*$/.exec(line.text.trim()) ?? /^%%[ \t]*block[ \t]+(\S+)[ \t]*%%/.exec(line.text.trim());
    if (match) state.self.blocks.add(match[1]!.toLowerCase());
  }
  const out = renderBlocks(blocks, state, true);
  if (state.footnotes.defs.length > 0) {
    if (out.length > 0) out.push('');
    out.push(...state.footnotes.defs);
  }
  const fm = convertFrontMatter(frontMatter, ctx, report, [...new Set(state.tags)]);
  const bodyText = out.join('\n');
  const hasFront = Boolean(fm.yaml) || frontMatter !== null;
  const output = `${hasFront ? `---\n${fm.yaml}---\n` : ''}${bodyText ? `${hasFront ? '\n' : ''}${bodyText}\n` : ''}`;
  // 소스 맵: 머리말은 1줄에서, 본문 블록은 출력 위치에서 시작
  const frontLines = hasFront ? fm.yaml.split('\n').length + 1 : 0;
  const bodyStart = frontLines + (hasFront ? 2 : 1);
  const map: { out: number; src: number }[] = hasFront ? [{ out: 1, src: 1 }] : [];
  for (const anchor of state.anchors) {
    const line = bodyStart + anchor.out;
    if (map.length > 0 && map[map.length - 1]!.out >= line) continue;
    map.push({ out: line, src: anchor.src });
  }
  return { output, diagnostics: report.sorted(), ok: !report.hasErrors, normalized: [...report.normalized].sort(), map };
}

/** 블록 목록을 줄로 그립니다. 블록 사이에는 빈 줄 하나(B-0d). */
function renderBlocks(blocks: readonly Block[], state: DocState, top = false, tight = false): string[] {
  const grouped = groupBlockIds(blocks, state);
  const out: string[] = [];
  for (let index = 0; index < grouped.length; index++) {
    const item = grouped[index]!;
    let lines: string[];
    if ('wrap' in item) {
      lines = [`<Block id="${item.wrap}">`, '', ...renderBlocks(item.children, state), '', '</Block>'];
    } else {
      const block = item;
      if (block.k === 'quote' && isTabOrStep(block)) {
        const kind = calloutKind(block)!;
        const group: Extract<Block, { k: 'quote' }>[] = [block];
        while (index + 1 < grouped.length) {
          const next = grouped[index + 1]!;
          if ('wrap' in next || next.k !== 'quote' || calloutKind(next) !== kind) break;
          group.push(next);
          index++;
        }
        lines = kind === 'tab' ? renderTabs(group, state) : renderSteps(group, state);
      } else lines = renderBlock(block, state, top);
    }
    if (top && state.first && lines.length === 0) continue;
    if (lines.length === 0) continue;
    if (out.length > 0 && !tight) out.push('');
    if (top) state.anchors.push({ out: out.length, src: item.line });
    out.push(...lines);
    state.first = false;
  }
  return out;
}

type Grouped = Block | { wrap: string; children: Block[]; line: number };

/** 블록 id(L-22~L-29): 문단 끝 ^id, 블록 다음 줄의 ^id, %% block id %% … %% /block %% */
function groupBlockIds(blocks: readonly Block[], state: DocState): Grouped[] {
  const { report } = state;
  const result: Grouped[] = [];
  const claim = (raw: string, line: number): string | null => {
    let id = raw;
    if (id !== id.toLowerCase() && BLOCK_ID.test(id.toLowerCase())) {
      id = id.toLowerCase();
      report.norm('L-27');
    }
    if (!BLOCK_ID.test(id)) {
      report.error('L-27', `블록 id ${raw}에는 영문 소문자·숫자·하이픈만 씁니다.`, line);
      return null;
    }
    if (state.blockIds.has(id)) {
      report.error('L-28', `블록 id ${id}가 이 페이지에 두 번 있습니다.`, line);
      return null;
    }
    state.blockIds.set(id, line);
    if (state.headingSlugs.has(id)) report.warn('L-29', `블록 id ${id}가 이 페이지의 제목 슬러그와 같습니다.`, line);
    return id;
  };
  const tooLong = (children: readonly Block[], id: string, line: number) => {
    const count = children.reduce((sum, block) => sum + blockLineCount(block), 0);
    if (count > 20) report.warn('L-29', `블록 ${id}가 20줄을 넘습니다. 인용하면 길게 보입니다.`, line);
  };
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.k === 'blockstart') {
      const inner: Block[] = [];
      let j = i + 1;
      let depthError = false;
      for (; j < blocks.length; j++) {
        const next = blocks[j]!;
        if (next.k === 'blockend') break;
        if (next.k === 'blockstart') depthError = true;
        inner.push(next);
      }
      if (j >= blocks.length) {
        report.error('L-24', `%% block ${block.id} %%를 닫는 %% /block %%가 없습니다.`, block.line);
        result.push(...inner);
        i = j;
        continue;
      }
      if (depthError) report.error('L-28', '블록 안에 다른 블록 정의를 둘 수 없습니다.', block.line);
      const id = claim(block.id, block.line);
      report.norm('L-24');
      if (id) {
        tooLong(inner, id, block.line);
        result.push({ wrap: id, children: inner, line: block.line });
      } else result.push(...inner);
      i = j;
      continue;
    }
    if (block.k === 'blockend') {
      report.error('L-24', '%% /block %%에 맞는 %% block id %%가 없습니다.', block.line);
      continue;
    }
    if (block.k === 'blockid') {
      const previous = result[result.length - 1];
      if (!previous || 'wrap' in previous || previous.k === 'heading' || previous.k === 'blockid') {
        report.error('L-23', `^${block.id} 앞에 감쌀 블록이 없습니다.`, block.line);
        continue;
      }
      const id = claim(block.id, block.line);
      if (id) {
        report.norm('L-23');
        tooLong([previous], id, block.line);
        result[result.length - 1] = { wrap: id, children: [previous], line: block.line };
      }
      continue;
    }
    if (block.k === 'para') {
      const last = block.lines[block.lines.length - 1]!;
      const match = /^(.*\S)[ \t]+\^([A-Za-z0-9-]+)[ \t]*$/.exec(last.text) ?? /^\^([A-Za-z0-9-]+)[ \t]*$/.exec(last.text);
      if (match && match.length === 3) {
        const id = claim(match[2]!, last.no);
        const lines = [...block.lines.slice(0, -1), { text: match[1]!, no: last.no }];
        const para: Block = { ...block, lines };
        if (id) {
          report.norm('L-22');
          tooLong([para], id, block.line);
          result.push({ wrap: id, children: [para], line: block.line });
        } else result.push(para);
        continue;
      }
    }
    if (block.k === 'heading' && /[ \t]\^[A-Za-z0-9-]+$/.test(block.text)) {
      report.error('L-26', '제목 끝에는 블록 id를 붙일 수 없습니다.', block.line, ['제목 링크 쓰기']);
      result.push({ ...block, text: block.text.replace(/[ \t]\^[A-Za-z0-9-]+$/, '') });
      continue;
    }
    if (block.k === 'list') checkListBlockIds(block.items, state);
    result.push(block);
  }
  return result;
}

function checkListBlockIds(items: readonly ListItem[], state: DocState): void {
  for (const item of items) {
    const first = item.children[0];
    if (first?.k === 'para' && /[ \t]\^[A-Za-z0-9-]+[ \t]*$/.test(first.lines[first.lines.length - 1]!.text)) {
      state.report.error('L-25', '목록 항목 끝에는 블록 id를 붙일 수 없습니다.', first.line, ['목록 전체를 블록으로', '그 항목을 목록 밖 문단으로 꺼내기']);
    }
    for (const child of item.children) if (child.k === 'list') checkListBlockIds(child.items, state);
  }
}

function blockLineCount(block: Block): number {
  switch (block.k) {
    case 'para':
      return block.lines.length;
    case 'code':
    case 'math':
      return block.body.length + 2;
    case 'table':
      return block.rows.length + 2;
    case 'list':
      return block.items.reduce((sum, item) => sum + Math.max(1, item.children.reduce((s, child) => s + blockLineCount(child), 0)), 0);
    case 'quote':
      return block.lines.length;
    default:
      return 1;
  }
}

function calloutKind(block: Extract<Block, { k: 'quote' }>): string | null {
  const head = CALLOUT_HEAD.exec(block.lines[0]?.text.trim() ?? '');
  return head ? head[1]!.trim().toLowerCase() : null;
}

function isTabOrStep(block: Extract<Block, { k: 'quote' }>): boolean {
  const kind = calloutKind(block);
  return kind === 'tab' || kind === 'step';
}

function renderBlock(block: Block, state: DocState, top: boolean): string[] {
  const { report, ctx } = state;
  switch (block.k) {
    case 'para':
      return renderParagraph(block, state);
    case 'heading':
      return renderHeading(block, state, top);
    case 'code':
      return renderCode(block, state);
    case 'math': {
      if (!block.closed) report.error('B-30', '닫지 않은 $$ 수식 블록입니다.', block.line);
      const tex = block.body.join('\n');
      const problem = ctx.checkMath?.(tex, true) ?? null;
      if (problem) report.error('B-32', `수식을 읽지 못했습니다: ${problem}`, block.line);
      return ['$$', ...block.body, '$$'];
    }
    case 'list':
      return renderList(block, state);
    case 'quote':
      return renderQuote(block, state);
    case 'table':
      return renderTable(block, state);
    case 'hr':
      if (block.raw !== '---') report.norm('B-19');
      return ['---'];
    case 'comment': {
      if (!block.closed) report.error('I-15', '닫지 않은 블록 주석입니다. Obsidian은 문서 끝까지 숨깁니다.', block.line, ['주석 닫기']);
      report.norm(block.html ? 'I-12' : 'I-11');
      const body = block.body.map((line) => line.replace(/\*\//g, '*\\/'));
      return ['{/*', ...body, '*/}'];
    }
    case 'html':
      return renderHtml(block, state);
    case 'footnote': {
      const first = convertInline(block.first, env(state, block.line));
      return [`[^${block.name}]: ${first}`, ...block.rest.map((line) => (line ? `    ${convertInline(line, env(state, block.line))}` : ''))];
    }
    case 'blockid':
    case 'blockstart':
    case 'blockend':
      return [];
  }
}

function renderParagraph(block: Extract<Block, { k: 'para' }>, state: DocState): string[] {
  const { report } = state;
  const texts = block.lines.map((line) => line.text);
  const joined = texts.join('\n').trim();
  // T-5: 태그만으로 된 문단은 지우고 태그를 tags에 더함
  if (/^(?:#[\p{L}\p{N}_\-/]*[^\s\d#][\p{L}\p{N}_\-/]*\s*)+$/u.test(joined) && joined.startsWith('#')) {
    for (const match of joined.matchAll(/#([\p{L}\p{N}_\-/]+)/gu)) state.tags.push(normalizeTag(match[1]!, state.ctx.tags).tag);
    report.norm('T-5');
    return [];
  }
  // L-15: 문단 중간의 삽입은 문단을 나눔. 인라인 코드 안의 ![[…]]는 글자입니다.
  const embeds = embedsOutsideCode(joined).filter((match) => !/\.(webp|png|jpe?g|gif|svg|avif|bmp|tiff?|heic|heif)(\||$)/i.test(match.inner.split('#')[0]!));
  if (embeds.length > 0 && !(embeds.length === 1 && embeds[0]!.text === joined)) {
    report.notice('L-15', '문단 중간의 삽입은 문단을 나눠 따로 둡니다.', block.line);
    const parts: string[][] = [];
    let from = 0;
    for (const match of embeds) {
      const before = joined.slice(from, match.index).trim();
      if (before) parts.push(convertLines(before.split('\n'), state, block.line));
      parts.push([convertInline(match.text, env(state, block.line))]);
      from = match.index + match.text.length;
    }
    const rest = joined.slice(from).trim();
    if (rest) parts.push(convertLines(rest.split('\n'), state, block.line));
    return parts.flatMap((lines, index) => (index > 0 ? ['', ...lines] : lines));
  }
  return convertLines(texts, state, block.line);
}

/** 인라인 코드와 이스케이프 밖에 있는 삽입(![[…]])의 자리 */
function embedsOutsideCode(text: string): { index: number; text: string; inner: string }[] {
  const found: { index: number; text: string; inner: string }[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '`') {
      const run = /^`+/.exec(text.slice(i))![0].length;
      let close = -1;
      for (let j = i + run; j < text.length; ) {
        if (text[j] !== '`') {
          j++;
          continue;
        }
        const other = /^`+/.exec(text.slice(j))![0].length;
        if (other === run) {
          close = j;
          break;
        }
        j += other;
      }
      i = close >= 0 ? close + run : i + run;
      continue;
    }
    if (text.startsWith('![[', i)) {
      const end = text.indexOf(']]', i + 3);
      const inner = end > 0 ? text.slice(i + 3, end) : '';
      if (inner && !inner.includes(']')) {
        found.push({ index: i, text: text.slice(i, end + 2), inner });
        i = end + 2;
        continue;
      }
    }
    i++;
  }
  return found;
}

/** 문단 줄: 앞 공백(B-10), 줄 끝 공백(B-0c), 하드 브레이크(B-9) */
function convertLines(texts: readonly string[], state: DocState, line: number): string[] {
  const { report } = state;
  const breaks: boolean[] = [];
  const cleaned = texts.map((text, index) => {
    let t = text;
    if (/^ {1,3}\S/.test(t)) report.norm('B-10');
    t = t.replace(/^[ \t]+/, '');
    const last = index === texts.length - 1;
    let hard = false;
    const br = /(?:<br\s*\/?>)[ \t]*$/i.exec(t);
    if (!last && br) {
      t = t.slice(0, br.index);
      hard = true;
      if (br[0] !== '<br />') report.norm('B-9');
    } else if (!last && / {2,}$/.test(t)) {
      t = t.replace(/ +$/, '');
      hard = true;
      report.norm('B-9');
    } else if (!last && /\\$/.test(t) && !/\\\\$/.test(t)) {
      t = t.slice(0, -1);
      hard = true;
      report.norm('B-9');
    }
    if (/[ \t]+$/.test(t)) report.norm('B-0c');
    breaks.push(hard);
    return t.replace(/[ \t]+$/, '');
  });
  const converted = convertInline(cleaned.join('\n'), env(state, line)).split('\n');
  return converted.map((text, index) => (breaks[index] ? `${text.replace(/[ \t]+$/, '')}<br />` : text.replace(/[ \t]+$/, '')));
}

function renderHeading(block: Extract<Block, { k: 'heading' }>, state: DocState, top: boolean): string[] {
  const { report } = state;
  if (block.setext) report.norm('B-5');
  if (block.closing) report.norm('B-6');
  if (!block.text.trim()) {
    report.error('B-7', '글자 없는 제목입니다.', block.line, ['지우기']);
    return [];
  }
  let level = block.level;
  if (level === 1) {
    if (top && state.first && state.title !== null && plainText(block.text) === state.title.trim()) {
      report.norm('B-1');
      return [];
    }
    report.error('B-2', '본문에서는 # 제목(1단계)을 쓰지 않습니다. 페이지 제목은 title 속성입니다.', block.line, ['##로 낮추기', 'title로 옮기기']);
  }
  if (level > 4) {
    report.notice('B-4', `${'#'.repeat(level)} 제목은 사이트에서 ####로 씁니다.`, block.line);
    level = 4;
  }
  const comments: string[] = [];
  const text = convertInline(block.text, env(state, block.line, { inHeading: true, headingComments: comments }));
  return [`${'#'.repeat(level)} ${text.trim()}`, ...comments.map((comment) => `{/* ${comment} */}`)];
}

function renderCode(block: Extract<Block, { k: 'code' }>, state: DocState): string[] {
  const { report, ctx } = state;
  if (!block.closed) report.notice('B-23', '닫지 않은 코드 블록은 문서 끝에서 닫습니다.', block.line);
  if (block.fence === '~') report.norm('B-24');
  if (block.fence === 'indent') report.norm('B-25');
  const [first = '', ...restInfo] = block.info.split(/\s+/);
  const lang = first.toLowerCase();
  if (first !== lang) report.norm('B-26');
  switch (lang) {
    case 'notebook':
      return renderNotebook(block, state);
    case 'prerequisites':
      if (ctx.kind !== 'step') report.error('X-2', '선행 조건은 작업 단계 페이지에만 씁니다.', block.line);
      if (block.body.some((line) => line.trim())) report.error('X-2', '선행 조건 코드 블록은 비워 둡니다.', block.line);
      return ['<Prerequisites />'];
    case 'collection':
      return renderCollection(block, state);
    case 'cards':
      return renderCards(block, state);
    case 'mdx-raw':
      return [...block.body];
    case 'query':
      report.error('U-6', '검색 결과 삽입(query)은 사이트에 없습니다.', block.line, ['목록 뷰로 바꾸기']);
      return [];
    case 'dataview':
    case 'dataviewjs':
    case 'tasks':
      report.error('U-7', `커뮤니티 플러그인 문법(${lang})은 사이트에서 쓸 수 없습니다.`, block.line, ['코드로 두기(언어 text)', '목록 뷰로 바꾸기']);
      return [];
  }
  let outLang = lang;
  if (lang === 'math') {
    outLang = 'text';
    report.notice('B-27', 'math 코드 블록은 사이트와 Obsidian이 다르게 보여 언어 이름을 text로 바꿉니다.', block.line);
  } else if (lang && !SHIKI_LANGUAGES.has(lang)) {
    outLang = '';
    report.notice('B-26', `사이트가 모르는 언어 이름(${lang})이라 언어 없이 출력합니다.`, block.line);
  }
  if (lang === 'mermaid' && ctx.checkMermaid) {
    const problem = ctx.checkMermaid(block.body.join('\n'));
    if (problem) report.error('B-33', `사이트의 Mermaid가 이 그림을 읽지 못합니다: ${problem}`, block.line);
  }
  const tab = restInfo.join(' ').match(/tab="[^"]*"/)?.[0] ?? null;
  if (restInfo.length > 0 && restInfo.join(' ').replace(/tab="[^"]*"/, '').trim()) report.notice('B-28', '코드 블록 언어 뒤의 정보 글자는 tab="…"만 남깁니다.', block.line);
  const fence = fenceFor(block.body);
  const info = [outLang, tab].filter(Boolean).join(' ');
  return [`${fence}${info}`, ...block.body, fence];
}

function readYaml(block: Extract<Block, { k: 'code' }>, state: DocState, rule: string): unknown {
  try {
    return parseYamlValue(block.body.join('\n'));
  } catch (error) {
    state.report.error(rule, `코드 블록의 YAML을 읽지 못했습니다: ${(error as Error).message.split('\n')[0]}`, block.line);
    return undefined;
  }
}

function renderNotebook(block: Extract<Block, { k: 'code' }>, state: DocState): string[] {
  const { report, ctx } = state;
  const body = block.body.join('\n').trim();
  let data: Record<string, unknown>;
  if (body && !body.includes(':') ) data = { src: body };
  else if (/^notebooks\/\S+$/.test(body)) data = { src: body };
  else {
    const value = readYaml(block, state, 'X-1');
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      if (value !== undefined) report.error('X-1', '노트북 셀은 src: 경로#라벨 모양으로 씁니다.', block.line);
      return [];
    }
    data = value as Record<string, unknown>;
  }
  for (const key of Object.keys(data)) if (!['src', 'hideCode', 'hideOutput'].includes(key)) report.error('X-1', `노트북 셀에 모르는 키 ${key}가 있습니다.`, block.line);
  const src = typeof data.src === 'string' ? data.src.trim() : '';
  if (!src) {
    report.error('X-1', '노트북 셀에 src가 없습니다.', block.line);
    return [];
  }
  const [file, label] = src.split('#') as [string, string | undefined];
  if (!/^notebooks\/.+\.ipynb$/.test(file) || !label) report.error('X-1', 'src는 notebooks/경로.ipynb#라벨 모양입니다.', block.line);
  else if (ctx.index.notebooks.size > 0) {
    const labels = ctx.index.notebooks.get(file);
    if (!labels) report.error('X-1', `노트북 ${file}이 저장소에 없습니다.`, block.line);
    else if (!labels.has(label)) report.error('X-1', `노트북 ${file}에 라벨 ${label}인 셀이 없습니다.`, block.line);
  }
  const flags = (['hideCode', 'hideOutput'] as const).filter((key) => data[key] === true || data[key] === 'true');
  for (const key of ['hideCode', 'hideOutput']) if (key in data && typeof data[key] !== 'boolean') report.error('X-1', `${key}는 true나 false입니다.`, block.line);
  return [`<NotebookCell src=${jsxAttr(src)}${flags.map((flag) => ` ${flag}`).join('')} />`];
}

const COLLECTIONS = ['all', 'step', 'theory', 'code', 'error', 'term', 'guide'];
const LAYOUTS = ['table', 'board', 'gallery', 'list'];
const COLLECTION_KEYS = ['collection', 'layout', 'filter', 'groupBy', 'sort', 'columns', 'includeDrafts', 'limit', 'empty'];

function jsonish(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(jsonish).join(', ')}]`;
  if (value && typeof value === 'object') return `{ ${Object.entries(value as Record<string, unknown>).map(([key, inner]) => `${key}: ${jsonish(inner)}`).join(', ')} }`;
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

function renderCollection(block: Extract<Block, { k: 'code' }>, state: DocState): string[] {
  const { report } = state;
  const value = readYaml(block, state, 'X-6');
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    if (value !== undefined) report.error('X-6', '목록 뷰는 "키: 값" 줄로 씁니다.', block.line);
    return [];
  }
  const data = value as Record<string, unknown>;
  for (const key of Object.keys(data)) if (!COLLECTION_KEYS.includes(key)) report.error('X-6', `목록 뷰에 모르는 키 ${key}가 있습니다.`, block.line);
  if (typeof data.collection !== 'string' || !COLLECTIONS.includes(data.collection)) report.error('X-6', `collection은 ${COLLECTIONS.join(', ')} 가운데 하나입니다.`, block.line);
  const layout = data.layout === undefined ? 'table' : data.layout;
  if (typeof layout !== 'string' || !LAYOUTS.includes(layout)) report.error('X-6', `layout은 ${LAYOUTS.join(', ')} 가운데 하나입니다.`, block.line);
  const attrs: string[] = [];
  for (const key of COLLECTION_KEYS) {
    const v = key === 'layout' ? layout : data[key];
    if (v === undefined || v === null) continue;
    if (key === 'includeDrafts') {
      if (v === true) attrs.push('includeDrafts');
      else if (v === false && layout === 'board') attrs.push('includeDrafts={false}');
      continue;
    }
    if (key === 'limit') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) report.error('X-6', 'limit은 양의 정수입니다.', block.line);
      attrs.push(`limit={${String(v)}}`);
      continue;
    }
    if (typeof v === 'string') attrs.push(`${key}=${JSON.stringify(v)}`);
    else attrs.push(`${key}={${jsonish(v)}}`);
  }
  const oneLine = `<CollectionView ${attrs.join(' ')} />`;
  if (oneLine.length <= 80) return [oneLine];
  return ['<CollectionView', ...attrs.map((attr) => `  ${attr}`), '/>'];
}

function renderCards(block: Extract<Block, { k: 'code' }>, state: DocState): string[] {
  const { report, ctx } = state;
  const value = readYaml(block, state, 'X-7');
  if (!Array.isArray(value)) {
    if (value !== undefined) report.error('X-7', '카드 묶음은 YAML 목록(- title: …)으로 씁니다.', block.line);
    return [];
  }
  const lines = ['<Cards>'];
  for (const item of value as unknown[]) {
    if (!item || typeof item !== 'object') {
      report.error('X-7', '카드마다 title을 둡니다.', block.line);
      continue;
    }
    const card = item as Record<string, unknown>;
    for (const key of Object.keys(card)) if (!['title', 'href', 'page', 'text'].includes(key)) report.error('X-7', `카드에 모르는 키 ${key}가 있습니다.`, block.line);
    const title = typeof card.title === 'string' ? card.title : '';
    if (!title) report.error('X-7', '카드에 title이 없습니다.', block.line);
    let href = typeof card.href === 'string' ? card.href : null;
    if (typeof card.page === 'string') {
      const target = ctx.index.page(card.page) ?? ctx.index.resolve(card.page)?.page ?? null;
      if (!target) report.error('X-7', `카드의 page ${card.page}를 찾지 못했습니다.`, block.line);
      else href = target.url;
    }
    const text = card.text === undefined || card.text === null ? '' : convertInline(String(card.text), env(state, block.line));
    lines.push(`  <Card title=${jsxAttr(title)}${href ? ` href=${jsxAttr(href)}` : ''}>${text}</Card>`);
  }
  lines.push('</Cards>');
  return lines;
}

function renderList(block: Extract<Block, { k: 'list' }>, state: DocState): string[] {
  const { report } = state;
  if (block.markers.some((marker) => marker === '*' || marker === '+')) report.norm('B-11');
  if (block.markers.some((marker) => marker.endsWith(')'))) report.norm('B-12');
  const out: string[] = [];
  block.items.forEach((item, index) => {
    if (item.lazy) report.norm('B-17');
    const marker = block.ordered ? `${block.start + index}.` : '-';
    const pad = ' '.repeat(marker.length + 1);
    let task = '';
    if (item.task !== null) {
      if (item.task === ' ') task = '[ ] ';
      else {
        if (item.task === 'X') report.norm('B-15');
        else if (item.task !== 'x') report.notice('B-16', `할 일 상태 [${item.task}]는 완료([x])로 씁니다.`, item.line);
        task = '[x] ';
      }
    }
    const body = renderBlocks(item.children, state, false, !block.loose);
    if (index > 0 && block.loose) out.push('');
    if (body.length === 0) {
      out.push(`${marker}${task ? ` ${task.trimEnd()}` : ''}`);
      return;
    }
    out.push(`${marker} ${task}${body[0]}`);
    for (const line of body.slice(1)) out.push(line === '' ? '' : `${pad}${line}`);
  });
  return out;
}

function renderTable(block: Extract<Block, { k: 'table' }>, state: DocState): string[] {
  const { report } = state;
  const width = block.header.length;
  const cell = (text: string, line: number) => convertInline(text, env(state, line, { inTable: true })).replace(/<br\s*\/?>/gi, '<br />');
  const row = (cells: readonly string[]) => `|${cells.map((c) => (c ? ` ${c} ` : ' ')).join('|')}|`;
  const lines = [row(block.header.map((c) => cell(c, block.line))), `| ${block.align.slice(0, width).join(' | ')} |`];
  block.rows.forEach((cells, index) => {
    const line = block.line + 2 + index;
    let fitted = cells;
    if (cells.length < width) {
      fitted = [...cells, ...new Array<string>(width - cells.length).fill('')];
      report.norm('B-22');
    } else if (cells.length > width) {
      if (cells.slice(width).some((c) => c.trim())) report.notice('B-22', '머리 줄보다 많은 칸은 버립니다.', line);
      fitted = cells.slice(0, width);
    }
    lines.push(row(fitted.map((c) => cell(c, line))));
  });
  if (block.align.length < width) {
    lines[1] = `| ${[...block.align, ...new Array<string>(width - block.align.length).fill('---')].join(' | ')} |`;
  }
  return lines;
}

function renderQuote(block: Extract<Block, { k: 'quote' }>, state: DocState): string[] {
  const { report } = state;
  if (block.lazy) report.norm('B-18');
  const head = CALLOUT_HEAD.exec(block.lines[0]?.text.trim() ?? '');
  if (!head) {
    const inner = renderBlocks(parseBlocks(block.lines), state);
    return inner.map((line) => (line === '' ? '>' : `> ${line}`));
  }
  const kind = head[1]!.trim().toLowerCase();
  const layout = head[2];
  const fold = head[3] ?? '';
  const title = (head[4] ?? '').trim();
  const bodyLines = block.lines.slice(1);
  if (layout !== undefined) report.notice('C-10', '콜아웃 모양 지정(|…)은 사이트에서 쓰지 않아 지웁니다.', block.line);
  if (kind === 'button') {
    const text = bodyLines.map((line) => line.text).join(' ').trim() || title;
    if (!/^\[[^\]]+\]\([^)]+\)$/.test(text)) {
      report.error('X-5', '버튼 콜아웃에는 링크 하나만 씁니다.', block.line);
      return [];
    }
    report.notice('X-5', '버튼은 라이브러리 1.2 전까지 링크 문단으로 출력합니다.', block.line);
    return [convertInline(text, env(state, block.line))];
  }
  const type = CALLOUT_TYPE[kind];
  if (!type) report.notice('C-2', `콜아웃 종류 ${kind}는 사이트에 없어 info로 씁니다.`, block.line);
  else if (kind !== head[1]!.trim()) report.norm('C-2');
  const body = renderBlocks(parseBlocks(bodyLines), state);
  if (fold) {
    if (!title) {
      report.error('C-8', '접는 콜아웃에는 제목이 있어야 합니다.', block.line, ['종류 이름을 제목으로 넣기']);
      return [];
    }
    report.notice('C-7', '접는 콜아웃은 사이트에서 <details>로 보이고 종류 색이 사라집니다.', block.line);
    return [`<details${fold === '+' ? ' open' : ''}>`, `<summary>${convertInline(title, env(state, block.line))}</summary>`, '', ...body, '', '</details>'];
  }
  let titleAttr = '';
  if (title) {
    const plain = plainText(convertInline(title, env(state, block.line)).replace(/\\([{<$~*_])/g, '$1'));
    if (plain !== title) report.notice('C-4', '콜아웃 제목의 서식과 링크는 글자만 남깁니다.', block.line);
    titleAttr = ` title=${jsxAttr(plain)}`;
    if (/["\\]/.test(plain)) report.norm('C-5');
  } else report.notice('C-3', '제목 없는 콜아웃은 사이트에서 아이콘과 본문만 보입니다.', block.line);
  report.norm('C-1');
  if (body.length === 0) {
    report.norm('C-6');
    return [`<Callout type="${type ?? 'info'}"${titleAttr} />`];
  }
  return [`<Callout type="${type ?? 'info'}"${titleAttr}>`, '', ...body, '', '</Callout>'];
}

function renderTabs(group: readonly Extract<Block, { k: 'quote' }>[], state: DocState): string[] {
  const { report } = state;
  const names: string[] = [];
  const out: string[] = [];
  for (const block of group) {
    const head = CALLOUT_HEAD.exec(block.lines[0]!.text.trim())!;
    const name = (head[4] ?? '').trim();
    if (!name) report.error('X-3', '탭에는 이름이 있어야 합니다.', block.line);
    else if (names.includes(name)) report.error('X-3', `탭 이름 ${name}이 겹칩니다.`, block.line);
    names.push(name);
    const body = renderBlocks(parseBlocks(block.lines.slice(1)), state);
    out.push('', `<Tab value=${jsxAttr(name)}>`, '', ...body, '', '</Tab>');
  }
  report.norm('X-3');
  return [`<Tabs items={[${names.map(jsString).join(', ')}]}>`, ...out, '', '</Tabs>'];
}

function renderSteps(group: readonly Extract<Block, { k: 'quote' }>[], state: DocState): string[] {
  const out: string[] = [];
  for (const block of group) {
    const head = CALLOUT_HEAD.exec(block.lines[0]!.text.trim())!;
    const title = (head[4] ?? '').trim();
    const body = renderBlocks(parseBlocks(block.lines.slice(1)), state);
    out.push('', '<Step>', '');
    if (title) out.push(`### ${convertInline(title, env(state, block.line))}`, ...(body.length ? [''] : []));
    out.push(...body, '', '</Step>');
  }
  state.report.norm('X-4');
  return ['<Steps>', ...out, '', '</Steps>'];
}

function renderHtml(block: Extract<Block, { k: 'html' }>, state: DocState): string[] {
  const { report } = state;
  if (block.tag === 'details') {
    const text = block.lines.map((line) => line.text).join('\n');
    const match = /^\s*<details(\s+open)?\s*>\s*(?:<summary>([\s\S]*?)<\/summary>)?([\s\S]*?)<\/details>\s*$/i.exec(text);
    if (match) {
      const inner = match[3]!.replace(/^\n+|\n+$/g, '');
      const innerLines = inner.split('\n').map((line, index) => ({ text: line, no: block.line + 1 + index }));
      const compact = !/^\s*\n/.test(match[3]!) && inner.trim() !== '';
      if (compact) report.notice('B-38', '<details> 안의 내용을 빈 줄 없이 쓰면 Obsidian에서는 글자로 보이지만 사이트에서는 서식이 적용됩니다.', block.line);
      report.norm('B-38');
      const body = innerLines.some((line) => !isBlank(line.text)) ? renderBlocks(parseBlocks(innerLines), state) : [];
      return [`<details${match[1] ? ' open' : ''}>`, `<summary>${convertInline((match[2] ?? '').trim(), env(state, block.line))}</summary>`, '', ...body, '', '</details>'];
    }
  }
  if (['iframe', 'script', 'style', 'form', 'object', 'embed'].includes(block.tag)) {
    report.error(block.tag === 'iframe' || block.tag === 'embed' || block.tag === 'object' ? 'U-5' : 'I-31', `<${block.tag}> 블록은 쓸 수 없습니다.`, block.line, ['링크로 바꾸기']);
    return [];
  }
  report.error('B-40', `HTML 블록(<${block.tag}>)은 쓸 수 없습니다.`, block.line, ['태그를 지우고 글자 남기기']);
  return block.lines.map((line) => line.text);
}
