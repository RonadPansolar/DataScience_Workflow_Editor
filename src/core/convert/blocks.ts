// 편집 원문의 블록 읽기(정책 3.2 해석 기준: CommonMark + GFM + Obsidian 확장).
// 글자를 정규식으로 바꾸지 않고 블록 단위로 나눈 뒤, 변환기가 블록마다 규칙을 적용합니다(4절 머리말).

export interface Line {
  readonly text: string;
  /** 편집 원문의 줄 번호(1부터) */
  readonly no: number;
}

interface Base {
  readonly line: number;
  /** 앞 블록과의 사이에 빈 줄이 있었는지(느슨한 목록 판정, B-14) */
  gap: boolean;
}

export interface ListItem {
  readonly marker: string;
  /** 할 일 칸의 글자(' ', 'x', 'X', '?' 등). 할 일이 아니면 null */
  readonly task: string | null;
  readonly children: Block[];
  readonly line: number;
  /** 목록 바로 뒤에 들여쓰지 않고 이어 쓴 줄을 이 항목에 붙였는지(B-17) */
  readonly lazy: boolean;
}

export type Block =
  | (Base & { readonly k: 'para'; readonly lines: Line[] })
  | (Base & { readonly k: 'heading'; readonly level: number; readonly text: string; readonly setext: boolean; readonly closing: boolean })
  | (Base & { readonly k: 'code'; readonly fence: '`' | '~' | 'indent'; readonly info: string; readonly body: string[]; readonly closed: boolean })
  | (Base & { readonly k: 'math'; readonly body: string[]; readonly closed: boolean })
  | (Base & { readonly k: 'list'; readonly ordered: boolean; readonly start: number; readonly items: ListItem[]; readonly loose: boolean; readonly markers: readonly string[] })
  | (Base & { readonly k: 'quote'; readonly lines: Line[]; readonly lazy: boolean })
  | (Base & { readonly k: 'table'; readonly header: string[]; readonly align: string[]; readonly rows: string[][] })
  | (Base & { readonly k: 'hr'; readonly raw: string })
  | (Base & { readonly k: 'comment'; readonly body: string[]; readonly closed: boolean; readonly html: boolean })
  | (Base & { readonly k: 'html'; readonly lines: Line[]; readonly tag: string })
  | (Base & { readonly k: 'footnote'; readonly name: string; readonly first: string; readonly rest: string[] })
  | (Base & { readonly k: 'blockid'; readonly id: string })
  | (Base & { readonly k: 'blockstart'; readonly id: string })
  | (Base & { readonly k: 'blockend' });

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST = /^( *)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const HTML_BLOCK = /^ {0,3}<\/?(details|summary|div|table|thead|tbody|tr|td|th|center|section|aside|article|header|footer|nav|figure|figcaption|p|pre|blockquote|ul|ol|li|dl|dt|dd|h[1-6]|iframe|script|style|form|object|embed|noscript|main|hr|canvas|svg)(?=[\s>/]|$)/i;
const FOOTNOTE = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
const BLOCK_ID_LINE = /^\^([A-Za-z0-9-]+)[ \t]*$/;
const BLOCK_START = /^%%[ \t]*block[ \t]+(\S+)[ \t]*%%[ \t]*$/;
const BLOCK_END = /^%%[ \t]*\/block[ \t]*%%[ \t]*$/;

export function isBlank(text: string): boolean {
  return /^[ \t]*$/.test(text);
}

/** 줄 앞의 탭을 4칸으로 바꿉니다(B-13). */
export function expandIndent(text: string): string {
  const match = /^[ \t]+/.exec(text);
  if (!match || !match[0].includes('\t')) return text;
  let width = 0;
  for (const ch of match[0]) width = ch === '\t' ? width + 4 - (width % 4) : width + 1;
  return ' '.repeat(width) + text.slice(match[0].length);
}

export function indentOf(text: string): number {
  return /^ */.exec(text)![0].length;
}

function isTableDelimiter(text: string): boolean {
  if (!text.includes('-')) return false;
  const cells = splitRow(text);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()));
}

/** 표 한 줄을 칸으로 나눕니다. 이스케이프한 세로선(\|)은 칸 안에 남깁니다(B-21, L-13). */
export function splitRow(text: string): string[] {
  let row = text.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < row.length; i++) {
    const ch = row[i]!;
    if (ch === '\\' && row[i + 1] === '|') {
      current += '\\|';
      i++;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

/** 문단을 끊는 블록의 시작인지(문단 이어 쓰기와 게으른 줄 판정) */
export function startsBlock(text: string): boolean {
  const t = expandIndent(text);
  return (
    FENCE.test(t) ||
    ATX.test(t) ||
    HR.test(t) ||
    /^ {0,3}>/.test(t) ||
    LIST.test(t) ||
    /^ {0,3}\$\$/.test(t) ||
    /^ {0,3}%%/.test(t) ||
    /^ {0,3}<!--/.test(t) ||
    HTML_BLOCK.test(t)
  );
}

function listMatch(text: string): { indent: number; marker: string; spaces: string; content: string } | null {
  const match = LIST.exec(text);
  if (!match) return null;
  if (match[3] === undefined && match[4] === undefined && text.trim() !== match[2]) return null;
  return { indent: match[1]!.length, marker: match[2]!, spaces: match[3] ?? ' ', content: match[4] ?? '' };
}

export function parseBlocks(input: readonly Line[]): Block[] {
  const lines = input.map((line) => ({ text: expandIndent(line.text), no: line.no }));
  const blocks: Block[] = [];
  let gap = false;
  let i = 0;
  const push = (block: Block) => {
    block.gap = gap && blocks.length > 0;
    blocks.push(block);
    gap = false;
  };
  while (i < lines.length) {
    const { text, no } = lines[i]!;
    if (isBlank(text)) {
      gap = true;
      i++;
      continue;
    }
    const fence = FENCE.exec(text);
    if (fence) {
      const indent = fence[1]!.length;
      const mark = fence[2]!;
      const info = fence[3]!.trim();
      if (!(mark[0] === '`' && info.includes('`'))) {
        const body: string[] = [];
        let j = i + 1;
        let closed = false;
        for (; j < lines.length; j++) {
          const close = new RegExp(`^ {0,3}${mark[0] === '`' ? '`' : '~'}{${mark.length},}[ \\t]*$`).exec(lines[j]!.text);
          if (close) {
            closed = true;
            break;
          }
          const raw = input[j]!.text;
          body.push(indent > 0 ? raw.replace(new RegExp(`^ {0,${indent}}`), '') : raw);
        }
        push({ k: 'code', fence: mark[0] === '`' ? '`' : '~', info, body, closed, line: no, gap: false });
        i = closed ? j + 1 : j;
        continue;
      }
    }
    const trimmed = text.trim();
    if (trimmed.startsWith('$$')) {
      const rest = trimmed.slice(2);
      if (rest.endsWith('$$') && rest.length >= 2) {
        push({ k: 'math', body: [rest.slice(0, -2).trim()], closed: true, line: no, gap: false });
        i++;
        continue;
      }
      const body: string[] = rest.trim() ? [rest.trim()] : [];
      let j = i + 1;
      let closed = false;
      for (; j < lines.length; j++) {
        const t = lines[j]!.text.trim();
        if (t.endsWith('$$')) {
          const head = t.slice(0, -2).trim();
          if (head) body.push(head);
          closed = true;
          break;
        }
        body.push(input[j]!.text);
      }
      push({ k: 'math', body, closed, line: no, gap: false });
      i = closed ? j + 1 : j;
      continue;
    }
    const blockStart = BLOCK_START.exec(trimmed);
    if (blockStart) {
      push({ k: 'blockstart', id: blockStart[1]!, line: no, gap: false });
      i++;
      continue;
    }
    if (BLOCK_END.test(trimmed)) {
      push({ k: 'blockend', line: no, gap: false });
      i++;
      continue;
    }
    if (trimmed === '%%' || (trimmed.startsWith('%%') && !trimmed.slice(2).includes('%%'))) {
      const body: string[] = trimmed.length > 2 ? [trimmed.slice(2)] : [];
      let j = i + 1;
      let closed = false;
      for (; j < lines.length; j++) {
        const t = lines[j]!.text;
        const end = t.indexOf('%%');
        if (end >= 0) {
          const head = t.slice(0, end);
          if (head.trim()) body.push(head);
          closed = true;
          break;
        }
        body.push(input[j]!.text);
      }
      push({ k: 'comment', body, closed, html: false, line: no, gap: false });
      i = closed ? j + 1 : j;
      continue;
    }
    if (trimmed.startsWith('<!--') && !trimmed.includes('-->')) {
      const body: string[] = trimmed.length > 4 ? [trimmed.slice(4)] : [];
      let j = i + 1;
      let closed = false;
      for (; j < lines.length; j++) {
        const t = lines[j]!.text;
        const end = t.indexOf('-->');
        if (end >= 0) {
          const head = t.slice(0, end);
          if (head.trim()) body.push(head);
          closed = true;
          break;
        }
        body.push(input[j]!.text);
      }
      push({ k: 'comment', body, closed, html: true, line: no, gap: false });
      i = closed ? j + 1 : j;
      continue;
    }
    const atx = ATX.exec(text);
    if (atx) {
      let content = atx[2] ?? '';
      let closing = false;
      const closeMatch = /(^|[ \t]+)#+[ \t]*$/.exec(content);
      if (closeMatch) {
        content = content.slice(0, closeMatch.index);
        closing = true;
      }
      push({ k: 'heading', level: atx[1]!.length, text: content.trim(), setext: false, closing, line: no, gap: false });
      i++;
      continue;
    }
    if (HR.test(text)) {
      push({ k: 'hr', raw: trimmed, line: no, gap: false });
      i++;
      continue;
    }
    if (/^ {0,3}>/.test(text)) {
      const quoteLines: Line[] = [];
      let lazy = false;
      let j = i;
      while (j < lines.length) {
        const t = lines[j]!.text;
        if (/^ {0,3}>/.test(t)) {
          quoteLines.push({ text: t.replace(/^ {0,3}> ?/, ''), no: lines[j]!.no });
          j++;
          continue;
        }
        const last = quoteLines[quoteLines.length - 1];
        if (!isBlank(t) && last && !isBlank(last.text) && !startsBlock(t) && !/^\s*\[!/.test(last.text)) {
          quoteLines.push({ text: t, no: lines[j]!.no });
          lazy = true;
          j++;
          continue;
        }
        break;
      }
      push({ k: 'quote', lines: quoteLines, lazy, line: no, gap: false });
      i = j;
      continue;
    }
    const list = listMatch(text);
    if (list) {
      const parsed = parseList(lines, input, i);
      push(parsed.block);
      i = parsed.next;
      continue;
    }
    const footnote = FOOTNOTE.exec(text);
    if (footnote) {
      const rest: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const t = lines[j]!.text;
        if (isBlank(t)) {
          if (j + 1 < lines.length && indentOf(lines[j + 1]!.text) >= 2 && !isBlank(lines[j + 1]!.text)) {
            rest.push('');
            j++;
            continue;
          }
          break;
        }
        if (indentOf(t) >= 2) {
          rest.push(t.trim());
          j++;
          continue;
        }
        break;
      }
      push({ k: 'footnote', name: footnote[1]!, first: footnote[2]!, rest, line: no, gap: false });
      i = j;
      continue;
    }
    const blockId = BLOCK_ID_LINE.exec(trimmed);
    if (blockId) {
      push({ k: 'blockid', id: blockId[1]!, line: no, gap: false });
      i++;
      continue;
    }
    if (text.includes('|') && i + 1 < lines.length && isTableDelimiter(lines[i + 1]!.text)) {
      const header = splitRow(text);
      const align = splitRow(lines[i + 1]!.text).map((cell) => {
        const c = cell.trim();
        if (c.startsWith(':') && c.endsWith(':')) return ':---:';
        if (c.startsWith(':')) return ':---';
        if (c.endsWith(':')) return '---:';
        return '---';
      });
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && !isBlank(lines[j]!.text) && (lines[j]!.text.includes('|') || !startsBlock(lines[j]!.text)) && !BLOCK_ID_LINE.test(lines[j]!.text.trim())) {
        rows.push(splitRow(lines[j]!.text));
        j++;
      }
      push({ k: 'table', header, align, rows, line: no, gap: false });
      i = j;
      continue;
    }
    if (indentOf(text) >= 4 && (blocks.length === 0 || gap || blocks[blocks.length - 1]!.k !== 'para')) {
      const body: string[] = [];
      let j = i;
      while (j < lines.length && (indentOf(lines[j]!.text) >= 4 || isBlank(lines[j]!.text))) {
        body.push(lines[j]!.text.slice(4));
        j++;
      }
      while (body.length > 0 && isBlank(body[body.length - 1]!)) {
        body.pop();
        j--;
      }
      push({ k: 'code', fence: 'indent', info: '', body, closed: true, line: no, gap: false });
      i = j;
      continue;
    }
    if (HTML_BLOCK.test(text)) {
      const htmlLines: Line[] = [];
      let j = i;
      const tag = HTML_BLOCK.exec(text)![1]!.toLowerCase();
      if (tag === 'details') {
        let depth = 0;
        for (; j < lines.length; j++) {
          const t = lines[j]!.text;
          depth += (t.match(/<details\b/gi) ?? []).length - (t.match(/<\/details>/gi) ?? []).length;
          htmlLines.push({ text: input[j]!.text, no: lines[j]!.no });
          if (depth <= 0) {
            j++;
            break;
          }
        }
      } else {
        while (j < lines.length && !isBlank(lines[j]!.text)) {
          htmlLines.push({ text: input[j]!.text, no: lines[j]!.no });
          j++;
        }
      }
      push({ k: 'html', lines: htmlLines, tag, line: no, gap: false });
      i = j;
      continue;
    }
    // 문단: 빈 줄이나 다른 블록의 시작까지. 밑줄 제목(B-5)도 여기서 읽습니다.
    const para: Line[] = [{ text: input[i]!.text, no }];
    let j = i + 1;
    let setext: number | null = null;
    while (j < lines.length) {
      const t = lines[j]!.text;
      if (isBlank(t)) break;
      const underline = SETEXT.exec(t);
      if (underline) {
        setext = underline[1]![0] === '=' ? 1 : 2;
        break;
      }
      if (startsBlock(t) || BLOCK_ID_LINE.test(t.trim()) || BLOCK_START.test(t.trim()) || BLOCK_END.test(t.trim())) break;
      if (t.includes('|') && j + 1 < lines.length && isTableDelimiter(lines[j + 1]!.text)) break;
      para.push({ text: input[j]!.text, no: lines[j]!.no });
      j++;
    }
    if (setext !== null) {
      push({ k: 'heading', level: setext, text: para.map((line) => line.text.trim()).join(' '), setext: true, closing: false, line: no, gap: false });
      i = j + 1;
      continue;
    }
    push({ k: 'para', lines: para, line: no, gap: false });
    i = j;
  }
  return blocks;
}

function parseList(lines: readonly Line[], input: readonly Line[], start: number): { block: Block; next: number } {
  const first = listMatch(lines[start]!.text)!;
  const ordered = /\d/.test(first.marker);
  const markerIndent = first.indent;
  const items: ListItem[] = [];
  const markers: string[] = [];
  let loose = false;
  let i = start;
  while (i < lines.length) {
    const match = listMatch(lines[i]!.text);
    if (!match || Math.abs(match.indent - markerIndent) > 1 || /\d/.test(match.marker) !== ordered) break;
    markers.push(match.marker);
    const spaces = Math.min(Math.max(match.spaces.length, 1), 4);
    const contentCol = match.indent + match.marker.length + spaces;
    let content = match.content;
    let task: string | null = null;
    const taskMatch = /^\[(.)\](?:[ \t]+|$)(.*)$/.exec(content);
    if (taskMatch) {
      task = taskMatch[1]!;
      content = taskMatch[2]!;
    }
    const itemLines: Line[] = [{ text: content, no: lines[i]!.no }];
    let lazy = false;
    let j = i + 1;
    while (j < lines.length) {
      const t = lines[j]!.text;
      if (isBlank(t)) {
        itemLines.push({ text: '', no: lines[j]!.no });
        j++;
        continue;
      }
      const ind = indentOf(t);
      if (ind > markerIndent + 1) {
        itemLines.push({ text: t.slice(Math.min(ind, contentCol)), no: lines[j]!.no });
        j++;
        continue;
      }
      const last = itemLines[itemLines.length - 1]!;
      if (!isBlank(last.text) && !startsBlock(t) && !BLOCK_ID_LINE.test(t.trim()) && !listMatch(t)) {
        itemLines.push({ text: t.trimStart(), no: lines[j]!.no });
        lazy = true;
        j++;
        continue;
      }
      break;
    }
    let trailing = 0;
    while (itemLines.length > 1 && isBlank(itemLines[itemLines.length - 1]!.text)) {
      itemLines.pop();
      trailing++;
    }
    const children = itemLines.length === 1 && itemLines[0]!.text.trim() === '' ? [] : parseBlocks(itemLines);
    if (children.some((child, index) => index > 0 && child.gap)) loose = true;
    items.push({ marker: match.marker, task, children, line: lines[i]!.no, lazy });
    i = j - trailing;
    let blanks = 0;
    while (i < lines.length && isBlank(lines[i]!.text)) {
      blanks++;
      i++;
    }
    const next = i < lines.length ? listMatch(lines[i]!.text) : null;
    if (next && Math.abs(next.indent - markerIndent) <= 1 && /\d/.test(next.marker) === ordered) {
      if (blanks > 0) loose = true;
      continue;
    }
    i -= blanks;
    break;
  }
  void input;
  const startNumber = ordered ? Number.parseInt(first.marker, 10) : 1;
  return { block: { k: 'list', ordered, start: startNumber, items, loose, markers, line: lines[start]!.no, gap: false }, next: i };
}
