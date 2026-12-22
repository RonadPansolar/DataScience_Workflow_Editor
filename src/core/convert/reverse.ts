import { parseBlocks } from './blocks.ts';
import { yamlString } from './frontmatter.ts';
import { DEFAULT_HIGHLIGHT, HIGHLIGHT_BY_COLOR } from './inline.ts';
import { fenceFor, normalizeNewlines } from './text.ts';
import type { Diagnostic, LinkIndex, ReverseResult } from './types.ts';

// 역변환(R): 저장소 파일(라이브러리 입력 형식) → 편집 원문의 정규형(정책 9절).
// 알 수 없는 JSX·HTML은 보존 블록(mdx-raw)에 원문 그대로 둡니다(R-17).

export interface ReverseContext {
  readonly fileId: string;
  readonly index: LinkIndex;
}

interface State {
  readonly ctx: ReverseContext;
  readonly diagnostics: Diagnostic[];
  preserved: number;
}

const CALLOUT_BACK: Record<string, string> = { info: 'info', idea: 'tip', success: 'success', warn: 'warning', warning: 'warning', error: 'danger' };
const BLOCK_TAGS = /^(details|div|table|center|section|aside|article|figure|p|pre|blockquote|ul|ol|dl|iframe|script|style|form|object|embed|video|audio)$/i;

export function reversePage(output: string, ctx: ReverseContext): ReverseResult {
  const text = normalizeNewlines(output);
  const lines = text.split('\n');
  let frontMatter: string[] | null = null;
  let start = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) {
      frontMatter = lines.slice(1, end);
      start = end + 1;
    }
  }
  const state: State = { ctx, diagnostics: [], preserved: 0 };
  const body = trimBlank(reverseLines(lines.slice(start), start + 1, state));
  const source = `${frontMatter ? `---\n${frontMatter.join('\n')}\n---\n` : ''}${body.length ? `${frontMatter ? '\n' : ''}${body.join('\n')}\n` : ''}`;
  return { source, diagnostics: state.diagnostics, preserved: state.preserved };
}

function trimBlank(lines: string[]): string[] {
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a]!.trim() === '') a++;
  while (b > a && lines[b - 1]!.trim() === '') b--;
  return lines.slice(a, b);
}

function dedent(lines: readonly string[]): string[] {
  const indents = lines.filter((line) => line.trim()).map((line) => /^ */.exec(line)![0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((line) => line.slice(Math.min(min, /^ */.exec(line)![0].length)));
}

interface Attr {
  readonly kind: 'string' | 'expr' | 'bool';
  readonly value: string;
}

function parseAttrs(text: string): Map<string, Attr> | null {
  const attrs = new Map<string, Attr>();
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i]!)) i++;
    if (i >= text.length) break;
    const name = /^[A-Za-z_][\w-]*/.exec(text.slice(i));
    if (!name) return null;
    i += name[0].length;
    while (/\s/.test(text[i] ?? '')) i++;
    if (text[i] !== '=') {
      attrs.set(name[0], { kind: 'bool', value: 'true' });
      continue;
    }
    i++;
    while (/\s/.test(text[i] ?? '')) i++;
    const quote = text[i];
    if (quote === '"' || quote === "'") {
      const close = text.indexOf(quote, i + 1);
      if (close < 0) return null;
      attrs.set(name[0], { kind: 'string', value: text.slice(i + 1, close) });
      i = close + 1;
      continue;
    }
    if (quote === '{') {
      let depth = 0;
      let j = i;
      let str: string | null = null;
      for (; j < text.length; j++) {
        const c = text[j]!;
        if (str) {
          if (c === '\\') j++;
          else if (c === str) str = null;
          continue;
        }
        if (c === '"' || c === "'" || c === '`') str = c;
        else if (c === '{') depth++;
        else if (c === '}') {
          depth--;
          if (depth === 0) break;
        }
      }
      if (depth !== 0) return null;
      const expr = text.slice(i + 1, j).trim();
      const literal = /^(['"])((?:\\.|(?!\1).)*)\1$/.exec(expr);
      attrs.set(name[0], literal ? { kind: 'string', value: literal[2]!.replace(/\\(.)/g, '$1') } : { kind: 'expr', value: expr });
      i = j + 1;
      continue;
    }
    return null;
  }
  return attrs;
}

/** JSX 식(배열·객체·숫자·참거짓)을 값으로 */
function exprValue(expr: string): unknown {
  const json = expr
    .replace(/'((?:\\.|[^'\\])*)'/g, (_all, inner: string) => JSON.stringify(inner.replace(/\\'/g, "'")))
    .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
  return JSON.parse(json) as unknown;
}

interface Element {
  readonly name: string;
  readonly attrs: string;
  readonly selfClosing: boolean;
  readonly inner: string;
  /** 요소가 끝나는 줄의 위치 */
  readonly end: number;
  /** 닫는 태그 뒤에 같은 줄에 남은 글자 */
  readonly tail: string;
}

/** lines[i]에서 시작하는 JSX·HTML 요소를 읽습니다. 코드 펜스 안의 글자는 건너뜁니다. */
function readElement(lines: readonly string[], i: number): Element | null {
  const startLine = lines[i]!;
  const open = /^\s*<([A-Za-z][A-Za-z0-9]*)/.exec(startLine);
  if (!open) return null;
  const name = open[1]!;
  let text = startLine.slice(open[0].length);
  let line = i;
  // 여는 태그의 끝(>)을 찾습니다(따옴표와 {} 안은 건너뜀).
  let depth = 0;
  let str: string | null = null;
  let pos = 0;
  let attrsEnd = -1;
  let selfClosing = false;
  while (attrsEnd < 0) {
    for (; pos < text.length; pos++) {
      const c = text[pos]!;
      if (str) {
        if (c === '\\') pos++;
        else if (c === str) str = null;
        continue;
      }
      if (c === '"' || c === "'") str = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) {
        attrsEnd = pos;
        selfClosing = text[pos - 1] === '/';
        break;
      }
    }
    if (attrsEnd >= 0) break;
    line++;
    if (line >= lines.length) return null;
    text += `\n${lines[line]}`;
  }
  const attrs = text.slice(0, selfClosing ? attrsEnd - 1 : attrsEnd);
  const after = text.slice(attrsEnd + 1);
  if (selfClosing) return { name, attrs, selfClosing, inner: '', end: line, tail: after };
  // 닫는 태그 찾기(같은 이름의 중첩을 셈)
  let nest = 1;
  let rest = after;
  let inner = '';
  let fence: string | null = null;
  const openRe = new RegExp(`<${name}(?=[\\s>/])`, 'g');
  const closeRe = new RegExp(`</${name}\\s*>`, 'g');
  for (;;) {
    const segments = rest.split('\n');
    const head = segments[0]!;
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(head);
    if (fence) {
      if (fenceMatch && fenceMatch[1]![0] === fence[0] && fenceMatch[1]!.length >= fence.length) fence = null;
    } else if (fenceMatch && inner.endsWith('\n')) {
      fence = fenceMatch[1]!;
    } else {
      const tokens: { at: number; open: boolean; len: number; selfClose: boolean }[] = [];
      openRe.lastIndex = 0;
      closeRe.lastIndex = 0;
      for (let m = openRe.exec(head); m; m = openRe.exec(head)) {
        const tagEnd = head.indexOf('>', m.index);
        tokens.push({ at: m.index, open: true, len: 0, selfClose: tagEnd > 0 && head[tagEnd - 1] === '/' });
      }
      for (let m = closeRe.exec(head); m; m = closeRe.exec(head)) tokens.push({ at: m.index, open: false, len: m[0].length, selfClose: false });
      tokens.sort((a, b) => a.at - b.at);
      for (const token of tokens) {
        if (token.open) {
          if (!token.selfClose) nest++;
          continue;
        }
        nest--;
        if (nest === 0) {
          inner += head.slice(0, token.at);
          return { name, attrs, selfClosing: false, inner, end: line, tail: head.slice(token.at + token.len) };
        }
      }
    }
    inner += `${head}\n`;
    line++;
    if (line >= lines.length) return null;
    rest = lines[line]!;
  }
}

function rawBlock(lines: readonly string[], state: State, lineNo: number, why: string): string[] {
  state.preserved++;
  state.diagnostics.push({ rule: 'R-17', level: 'notice', message: `${why} 보존 블록(mdx-raw)에 원문 그대로 둡니다.`, line: lineNo });
  const fence = fenceFor(lines);
  return [`${fence}mdx-raw`, ...lines, fence];
}

function codeBlock(lang: string, body: readonly string[]): string[] {
  const fence = fenceFor(body);
  return [`${fence}${lang}`, ...body, fence];
}

function quoteLines(head: string, body: readonly string[]): string[] {
  return [head, ...body.map((line) => (line === '' ? '>' : `> ${line}`))];
}

function reverseLines(lines: readonly string[], firstLine: number, state: State): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const t = lines[i]!;
    const lineNo = firstLine + i;
    const fence = /^(\s*)(`{3,}|~{3,})/.exec(t);
    if (fence) {
      const mark = fence[2]!;
      out.push(t);
      let j = i + 1;
      for (; j < lines.length; j++) {
        out.push(lines[j]!);
        const close = /^\s*(`{3,}|~{3,})\s*$/.exec(lines[j]!);
        if (close && close[1]![0] === mark[0] && close[1]!.length >= mark.length) break;
      }
      i = j + 1;
      continue;
    }
    if (t.trim() === '$$') {
      out.push(t);
      let j = i + 1;
      for (; j < lines.length; j++) {
        out.push(lines[j]!);
        if (lines[j]!.trim() === '$$') break;
      }
      i = j + 1;
      continue;
    }
    if (/^\s*\{\/\*/.test(t)) {
      let j = i;
      while (j < lines.length && !lines[j]!.includes('*/}')) j++;
      const chunk = lines.slice(i, j + 1).join('\n');
      const match = /^\s*\{\/\*([\s\S]*?)\*\/\}\s*$/.exec(chunk);
      if (match) {
        const inner = match[1]!.replace(/\*\\\//g, '*/');
        if (j === i) out.push(`%%${inner.trim() ? ` ${inner.trim()} ` : ' '}%%`);
        else out.push('%%', ...trimBlank(inner.split('\n')), '%%');
        i = j + 1;
        continue;
      }
    }
    const tag = /^\s*<([A-Za-z][A-Za-z0-9]*)/.exec(t);
    if (tag && (/^[A-Z]/.test(tag[1]!) || BLOCK_TAGS.test(tag[1]!))) {
      const element = readElement(lines, i);
      if (!element || element.tail.trim()) {
        const end = element ? element.end : i;
        out.push(...rawBlock(lines.slice(i, end + 1), state, lineNo, `${tag[1]} 요소를 읽지 못해`));
        i = end + 1;
        continue;
      }
      out.push(...reverseElement(element, lines.slice(i, element.end + 1), lineNo, state));
      i = element.end + 1;
      continue;
    }
    out.push(reverseInline(t, state));
    i++;
  }
  return out;
}

function reverseElement(element: Element, original: readonly string[], lineNo: number, state: State): string[] {
  const attrs = parseAttrs(element.attrs);
  if (!attrs) return rawBlock(original, state, lineNo, `${element.name}의 속성을 읽지 못해`);
  const innerLines = () => trimBlank(reverseLines(dedent(element.inner.split('\n')), lineNo + 1, state));
  const str = (name: string) => {
    const attr = attrs.get(name);
    return attr && attr.kind === 'string' ? attr.value : null;
  };
  switch (element.name) {
    case 'Callout': {
      const typeAttr = str('type');
      const type = typeAttr === null ? 'info' : CALLOUT_BACK[typeAttr];
      if (!type) return rawBlock(original, state, lineNo, `Callout type ${typeAttr}을 몰라`);
      const title = str('title');
      return quoteLines(`> [!${type}]${title ? ` ${title}` : ''}`, element.selfClosing ? [] : innerLines());
    }
    case 'details': {
      const match = /^\s*<summary>([\s\S]*?)<\/summary>([\s\S]*)$/.exec(element.inner);
      if (!match) return rawBlock(original, state, lineNo, 'summary 없는 details라');
      const body = trimBlank(reverseLines(dedent(match[2]!.split('\n')), lineNo + 1, state));
      return quoteLines(`> [!note]${attrs.has('open') ? '+' : '-'} ${reverseInline(match[1]!.trim(), state)}`, body);
    }
    case 'Tabs': {
      const result: string[] = [];
      const inner = element.inner.split('\n');
      let k = 0;
      while (k < inner.length) {
        if (!inner[k]!.trim()) {
          k++;
          continue;
        }
        const tab = readElement(inner, k);
        if (!tab || tab.name !== 'Tab') return rawBlock(original, state, lineNo, 'Tabs 안에 Tab이 아닌 것이 있어');
        const tabAttrs = parseAttrs(tab.attrs);
        const value = tabAttrs?.get('value');
        if (!value || value.kind !== 'string') return rawBlock(original, state, lineNo, 'Tab에 value가 없어');
        if (result.length) result.push('');
        result.push(...quoteLines(`> [!tab] ${value.value}`, trimBlank(reverseLines(dedent(tab.inner.split('\n')), lineNo + 1, state))));
        k = tab.end + 1;
      }
      return result;
    }
    case 'Steps': {
      const result: string[] = [];
      const inner = element.inner.split('\n');
      let k = 0;
      while (k < inner.length) {
        if (!inner[k]!.trim()) {
          k++;
          continue;
        }
        const step = readElement(inner, k);
        if (!step || step.name !== 'Step') return rawBlock(original, state, lineNo, 'Steps 안에 Step이 아닌 것이 있어');
        const body = trimBlank(dedent(step.inner.split('\n')));
        let title = '';
        if (body[0]?.startsWith('### ')) {
          title = body[0].slice(4).trim();
          body.shift();
        }
        if (result.length) result.push('');
        result.push(...quoteLines(`> [!step]${title ? ` ${reverseInline(title, state)}` : ''}`, trimBlank(reverseLines(body, lineNo + 1, state))));
        k = step.end + 1;
      }
      return result;
    }
    case 'Block': {
      const id = str('id');
      if (!id) return rawBlock(original, state, lineNo, 'Block에 id가 없어');
      const body = innerLines();
      const blocks = parseBlocks(body.map((text, index) => ({ text, no: index + 1 })));
      if (blocks.length === 1 && blocks[0]!.k === 'para') return [...body.slice(0, -1), `${body[body.length - 1]} ^${id}`];
      if (blocks.length === 1) return [...body, '', `^${id}`];
      return [`%% block ${id} %%`, '', ...body, '', '%% /block %%'];
    }
    case 'NotebookCell': {
      const src = str('src');
      if (!src) return rawBlock(original, state, lineNo, 'NotebookCell에 src가 없어');
      const yaml = [`src: ${yamlString(src)}`];
      for (const flag of ['hideCode', 'hideOutput']) {
        const attr = attrs.get(flag);
        if (attr && (attr.kind === 'bool' || attr.value === 'true')) yaml.push(`${flag}: true`);
      }
      return codeBlock('notebook', yaml);
    }
    case 'Prerequisites':
      return codeBlock('prerequisites', []);
    case 'CollectionView': {
      const yaml: string[] = [];
      try {
        for (const [key, attr] of attrs) {
          if (attr.kind === 'string') yaml.push(`${key}: ${yamlString(attr.value)}`);
          else if (attr.kind === 'bool') yaml.push(`${key}: true`);
          else {
            const value = exprValue(attr.value);
            if (Array.isArray(value)) yaml.push(`${key}: [${value.map((item) => yamlFlow(item)).join(', ')}]`);
            else if (value && typeof value === 'object') {
              yaml.push(`${key}:`);
              for (const [innerKey, innerValue] of Object.entries(value as Record<string, unknown>)) {
                yaml.push(`  ${innerKey}: ${Array.isArray(innerValue) ? `[${innerValue.map(yamlFlow).join(', ')}]` : yamlFlow(innerValue)}`);
              }
            } else yaml.push(`${key}: ${String(value)}`);
          }
        }
      } catch {
        return rawBlock(original, state, lineNo, 'CollectionView의 속성 값을 읽지 못해');
      }
      return codeBlock('collection', yaml);
    }
    case 'Cards': {
      const inner = element.inner.split('\n');
      const yaml: string[] = [];
      let k = 0;
      while (k < inner.length) {
        if (!inner[k]!.trim()) {
          k++;
          continue;
        }
        const card = readElement(inner, k);
        if (!card || card.name !== 'Card') return rawBlock(original, state, lineNo, 'Cards 안에 Card가 아닌 것이 있어');
        const cardAttrs = parseAttrs(card.attrs);
        const title = cardAttrs?.get('title');
        if (!cardAttrs || !title || title.kind !== 'string') return rawBlock(original, state, lineNo, 'Card에 title이 없어');
        yaml.push(`- title: ${yamlString(title.value)}`);
        const href = cardAttrs.get('href');
        if (href && href.kind === 'string') {
          const page = state.ctx.index.byUrl(href.value.replace(/\/$/, ''));
          yaml.push(page ? `  page: ${page.id}` : `  href: ${yamlString(href.value)}`);
        }
        const text = card.inner.trim();
        if (text) yaml.push(`  text: ${yamlString(reverseInline(text, state))}`);
        k = card.end + 1;
      }
      return codeBlock('cards', yaml);
    }
    default:
      return rawBlock(original, state, lineNo, `${element.name}는 편집기가 모르는 요소라`);
  }
}

function yamlFlow(value: unknown): string {
  if (typeof value === 'string') return /[,[\]{}:#'"]/.test(value) || value === '' ? JSON.stringify(value) : yamlString(value);
  return String(value);
}

/** 한 줄의 인라인 역변환(R-6, R-8~R-13, R-15). 코드와 수식 안은 그대로 둡니다. */
export function reverseInline(line: string, state: State | { ctx: ReverseContext }): string {
  const ctx = state.ctx;
  let out = '';
  let i = 0;
  while (i < line.length) {
    const c = line[i]!;
    if (c === '`') {
      const run = /^`+/.exec(line.slice(i))![0];
      const close = line.indexOf(run, i + run.length);
      if (close > 0) {
        out += line.slice(i, close + run.length);
        i = close + run.length;
        continue;
      }
      out += run;
      i += run.length;
      continue;
    }
    if (c === '$') {
      const close = line.indexOf('$', i + 1);
      if (close > i + 1 && line[i + 1] !== ' ') {
        out += line.slice(i, close + 1);
        i = close + 1;
        continue;
      }
    }
    if (c === '\\' && i + 1 < line.length) {
      const n = line[i + 1]!;
      if (n === '{' || n === '~') {
        out += n;
        i += 2;
        continue;
      }
      if (n === '<' && !/[A-Za-z/!?]/.test(line[i + 2] ?? '')) {
        out += '<';
        i += 2;
        continue;
      }
      out += line.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (line.startsWith('{/*', i)) {
      const close = line.indexOf('*/}', i);
      if (close > 0) {
        const inner = line.slice(i + 3, close).trim().replace(/\*\\\//g, '*/');
        out += `%%${inner ? ` ${inner} ` : ' '}%%`;
        i = close + 3;
        continue;
      }
    }
    if (line.startsWith('<br />', i)) {
      out += '<br>';
      i += 6;
      continue;
    }
    const mark = /^<mark style=\{\{backgroundColor: '([^']+)', color: 'inherit'\}\}>/.exec(line.slice(i));
    if (mark) {
      const close = line.indexOf('</mark>', i);
      if (close > 0) {
        const inner = reverseInline(line.slice(i + mark[0].length, close), state);
        const color = mark[1]!;
        if (color === DEFAULT_HIGHLIGHT) out += `==${inner}==`;
        else if (HIGHLIGHT_BY_COLOR[color]) out += `==${HIGHLIGHT_BY_COLOR[color]}${inner}==`;
        else out += `<mark style="background-color: ${color}">${inner}</mark>`;
        i = close + '</mark>'.length;
        continue;
      }
    }
    const span = /^<span style=\{\{color: '([^']+)'\}\}>/.exec(line.slice(i));
    if (span) {
      out += `<span style="color: ${span[1]}">`;
      i += span[0].length;
      continue;
    }
    const simple = /^<(\/?)(strong|em|del)>/.exec(line.slice(i));
    if (simple) {
      out += { strong: '**', em: '*', del: '~~' }[simple[2] as 'strong' | 'em' | 'del'];
      i += simple[0].length;
      continue;
    }
    if (line.startsWith('![[', i) || line.startsWith('[[', i)) {
      const embed = line[i] === '!';
      const startInner = i + (embed ? 3 : 2);
      const close = line.indexOf(']]', startInner);
      if (close > 0) {
        out += `${embed ? '!' : ''}[[${reverseWiki(line.slice(startInner, close), ctx)}]]`;
        i = close + 2;
        continue;
      }
    }
    const link = /^(!?)\[([^\]]*)\]\(([^)\s]+)\)/.exec(line.slice(i));
    if (link) {
      const [all, bang, label, dest] = link as unknown as [string, string, string, string];
      if (bang && /^\.?\/?_assets\//.test(dest)) {
        const name = decodeURIComponent(dest).split('/').at(-1)!;
        const [alt, width] = label.split('|');
        out += `![[${name}|${alt}${width ? `|${width}` : ''}]]`;
        i += all.length;
        continue;
      }
      if (!bang && (/^\.\/?[^/]*\.mdx?(#.*)?$/.test(dest) || /^\/kb\//.test(dest))) {
        const [path, fragment] = decodeURIComponent(dest).split('#') as [string, string | undefined];
        const page = path.startsWith('/kb/') ? ctx.index.byUrl(path.replace(/\/$/, '')) : ctx.index.resolve(path.split('/').at(-1)!.replace(/\.mdx?$/, ''))?.page ?? null;
        if (page) {
          out += `[[${page.id}${fragment ? `#${page.blocks.has(fragment) ? '^' : ''}${fragment}` : ''}|${label}]]`;
          i += all.length;
          continue;
        }
      }
      out += all;
      i += all.length;
      continue;
    }
    // 낱말 앞의 #는 Obsidian에서 태그가 되므로 글자로 남기려면 이스케이프합니다(R-13, T-6).
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]!)) && /[\p{L}\p{N}_/-]/u.test(line[i + 1] ?? '')) {
      out += '\\#';
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function reverseWiki(inner: string, ctx: ReverseContext): string {
  const escapedBar = inner.includes('\\|');
  const unescaped = inner.replace(/\\\|/g, '|');
  const bar = unescaped.indexOf('|');
  const head = bar < 0 ? unescaped : unescaped.slice(0, bar);
  const alias = bar < 0 ? null : unescaped.slice(bar + 1).replace(/\\([\\*_`$<{~=[\]])/g, '$1');
  const hash = head.indexOf('#');
  const target = hash < 0 ? head : head.slice(0, hash);
  let anchor = hash < 0 ? null : head.slice(hash + 1);
  if (anchor !== null && !anchor.startsWith('^')) {
    const page = target ? ctx.index.resolve(target)?.page : ctx.index.page(ctx.fileId);
    if (page?.blocks.has(anchor)) anchor = `^${anchor}`;
  }
  const sep = escapedBar ? '\\|' : '|';
  return `${target}${anchor !== null ? `#${anchor}` : ''}${alias !== null ? `${sep}${alias}` : ''}`;
}
