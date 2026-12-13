import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import katex from 'katex';
import { Marked, type RendererObject, type Tokens, type TokenizerAndRendererExtension } from 'marked';
import type { Plugin } from 'vite';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { HelpDoc, HelpHeading } from '../src/help/types.ts';

// 도움말(로드맵 편집기 정책안 20절)은 편집기 저장소의 help/<편집기>/*.md에 둡니다.
// 빌드할 때 Markdown을 HTML로 바꾸고, 수식은 사이트와 같은 판의 KaTeX로 그립니다.
// KaTeX의 MathML 출력은 스타일 속성이 없어 CSP(style-src 'self')를 지킵니다.

const VIRTUAL_ID = 'virtual:dsl-help';
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

const frontMatterSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  title: z.string().min(1).max(40),
  order: z.number().int().positive(),
  summary: z.string().min(1).max(200),
  sources: z
    .array(z.strictObject({ title: z.string().min(1), url: z.url({ protocol: /^https$/ }).optional() }))
    .default([]),
});

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ESCAPES[ch]!);
}

function stripTags(html: string): string {
  return html
    .replace(/<annotation[\s\S]*?<\/annotation>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

/** 제목 글자로 주소 조각을 만듭니다. 한글은 그대로 두고 공백은 하이픈으로 바꿉니다. */
export function slugify(text: string): string {
  return (
    text
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-') || 'section'
  );
}

export class HelpMathError extends Error {
  readonly tex: string;

  constructor(tex: string, cause: unknown) {
    super(`수식을 KaTeX가 읽지 못합니다: ${tex}\n${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'HelpMathError';
    this.tex = tex;
  }
}

export function renderMath(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, { displayMode, output: 'mathml', throwOnError: true, strict: 'error', trust: false });
  } catch (cause) {
    throw new HelpMathError(tex, cause);
  }
}

/** 이스케이프되지 않은 첫 글자의 위치(백슬래시 뒤 글자는 건너뜀) */
function findUnescaped(src: string, needle: string): number | undefined {
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (src.startsWith(needle, i)) return i;
  }
  return undefined;
}

// 사이트 콜아웃 다섯 종류(데이터베이스 편집기 정책 7.1)
const CALLOUT_KIND: Record<string, 'info' | 'idea' | 'success' | 'warn' | 'error'> = {};
for (const name of ['note', 'info', 'todo', 'abstract', 'summary', 'tldr', 'question', 'help', 'faq', 'example', 'quote', 'cite']) {
  CALLOUT_KIND[name] = 'info';
}
for (const name of ['tip', 'hint', 'important']) CALLOUT_KIND[name] = 'idea';
for (const name of ['success', 'check', 'done']) CALLOUT_KIND[name] = 'success';
for (const name of ['warning', 'caution', 'attention']) CALLOUT_KIND[name] = 'warn';
for (const name of ['failure', 'fail', 'missing', 'danger', 'error', 'bug']) CALLOUT_KIND[name] = 'error';

const CALLOUT_ICON = { info: 'ⓘ', idea: '💡', success: '✓', warn: '▲', error: '⊗' } as const;

const HIGHLIGHT_COLOR: Record<string, string> = {
  '🔴': 'red',
  '🟠': 'orange',
  '🟡': 'yellow',
  '🟢': 'green',
  '🔵': 'blue',
  '🟣': 'purple',
};

interface CalloutToken extends Tokens.Generic {
  kind: string;
  fold: string;
  titleTokens: Tokens.Generic[];
  tokens: Tokens.Generic[];
}

/** Obsidian 표기 가운데 도움말 예시에 쓰는 것: 수식, 형광펜, 위키링크, 주석, 콜아웃 */
function obsidianExtensions(): TokenizerAndRendererExtension[] {
  const blockMath: TokenizerAndRendererExtension = {
    name: 'blockMath',
    level: 'block',
    start(src) {
      return /^\$\$/m.exec(src)?.index;
    },
    tokenizer(src) {
      const match = /^\$\$[ \t]*\n([\s\S]+?)\n[ \t]*\$\$[ \t]*(?:\n+|$)/.exec(src);
      if (!match) return undefined;
      return { type: 'blockMath', raw: match[0], text: match[1]!.trim() };
    },
    renderer(token) {
      return `<div class="math-block">${renderMath(String(token.text), true)}</div>\n`;
    },
  };

  // 정책 3.2: 여는 $ 뒤와 닫는 $ 앞이 공백이 아니고, 닫는 $ 뒤가 숫자가 아닐 때만 수식
  const inlineMath: TokenizerAndRendererExtension = {
    name: 'inlineMath',
    level: 'inline',
    start(src) {
      return findUnescaped(src, '$');
    },
    tokenizer(src) {
      const match = /^\$(?!\$)(?=\S)((?:\\.|[^\\$\n])+?)(?<=\S)\$(?!\d)/.exec(src);
      if (!match) return undefined;
      return { type: 'inlineMath', raw: match[0], text: match[1]! };
    },
    renderer(token) {
      return renderMath(String(token.text), false);
    },
  };

  const highlight: TokenizerAndRendererExtension = {
    name: 'highlight',
    level: 'inline',
    start(src) {
      return findUnescaped(src, '==');
    },
    tokenizer(src) {
      const match = /^==(?=\S)([^\n]*?\S)==/.exec(src);
      if (!match) return undefined;
      let inner = match[1]!;
      let color = 'yellow';
      for (const [emoji, name] of Object.entries(HIGHLIGHT_COLOR)) {
        if (inner.startsWith(emoji)) {
          color = name;
          inner = inner.slice(emoji.length);
          break;
        }
      }
      return { type: 'highlight', raw: match[0], color, tokens: this.lexer.inlineTokens(inner) };
    },
    renderer(token) {
      return `<mark class="hl hl-${String(token.color)}">${this.parser.parseInline(token.tokens ?? [])}</mark>`;
    },
  };

  const wikilink: TokenizerAndRendererExtension = {
    name: 'wikilink',
    level: 'inline',
    start(src) {
      const index = src.search(/!?\[\[/);
      return index < 0 ? undefined : index;
    },
    tokenizer(src) {
      const match = /^(!?)\[\[([^\]\n]+?)\]\]/.exec(src);
      if (!match) return undefined;
      const parts = match[2]!.replace(/\\\|/g, '|').split('|');
      return { type: 'wikilink', raw: match[0], embed: match[1] === '!', target: parts[0]!.trim(), alias: parts.slice(1).join('|').trim() };
    },
    renderer(token) {
      const target = String(token.target);
      const label = String(token.alias || target.replace(/#\^?/, ' › '));
      if (token.embed) return `<span class="wikilink-embed">⧉ ${escapeHtml(label)}</span>`;
      return `<span class="wikilink" title="[[${escapeHtml(target)}]]">${escapeHtml(label)}</span>`;
    },
  };

  const blockComment: TokenizerAndRendererExtension = {
    name: 'blockComment',
    level: 'block',
    start(src) {
      return /^%%[ \t]*$/m.exec(src)?.index;
    },
    tokenizer(src) {
      const match = /^%%[ \t]*\n[\s\S]*?\n%%[ \t]*(?:\n+|$)/.exec(src);
      return match ? { type: 'blockComment', raw: match[0] } : undefined;
    },
    renderer() {
      return '';
    },
  };

  const inlineComment: TokenizerAndRendererExtension = {
    name: 'inlineComment',
    level: 'inline',
    start(src) {
      return findUnescaped(src, '%%');
    },
    tokenizer(src) {
      const match = /^%%[\s\S]*?%%/.exec(src);
      return match ? { type: 'inlineComment', raw: match[0] } : undefined;
    },
    renderer() {
      return '';
    },
  };

  const callout: TokenizerAndRendererExtension = {
    name: 'callout',
    level: 'block',
    start(src) {
      return /^> ?\[!/m.exec(src)?.index;
    },
    tokenizer(src) {
      const match = /^> ?\[!([A-Za-z-]+)\]([+-]?)[ \t]*(.*)(?:\n|$)((?:>.*(?:\n|$))*)/.exec(src);
      if (!match) return undefined;
      const body = match[4]!
        .replace(/\n$/, '')
        .split('\n')
        .map((line) => line.replace(/^> ?/, ''))
        .join('\n');
      const token: CalloutToken = {
        type: 'callout',
        raw: match[0],
        kind: match[1]!.toLowerCase(),
        fold: match[2]!,
        titleTokens: [],
        tokens: [],
      };
      this.lexer.inline(match[3]!.trim(), token.titleTokens);
      this.lexer.blockTokens(body, token.tokens);
      return token;
    },
    renderer(token) {
      const t = token as CalloutToken;
      const kind = CALLOUT_KIND[t.kind] ?? 'info';
      const title = this.parser.parseInline(t.titleTokens) || escapeHtml(t.kind);
      const body = this.parser.parse(t.tokens);
      if (t.fold) {
        return `<details class="callout callout-${kind}"${t.fold === '+' ? ' open' : ''}><summary class="callout-title">${title}</summary><div class="callout-body">${body}</div></details>\n`;
      }
      return `<div class="callout callout-${kind}"><p class="callout-title"><span aria-hidden="true">${CALLOUT_ICON[kind]}</span> ${title}</p><div class="callout-body">${body}</div></div>\n`;
    },
    childTokens: ['titleTokens', 'tokens'],
  };

  return [blockMath, blockComment, callout, inlineMath, highlight, wikilink, inlineComment];
}

/** 할 일 목록의 네모: 입력란이 아니라 그림으로 그려 이름 없는 체크박스를 만들지 않습니다. */
function checkboxRenderer({ checked }: { checked: boolean }): string {
  return `<span class="help-task" role="img" aria-label="${checked ? '완료한 일' : '할 일'}">${checked ? '☑' : '☐'}</span> `;
}

function linkRenderer(this: { parser: { parseInline(tokens: Tokens.Generic[]): string } }, token: Tokens.Link): string {
  const text = this.parser.parseInline(token.tokens);
  const href = token.href;
  const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
  if (href.startsWith('#help-')) {
    return `<a href="${escapeHtml(href)}" data-help-link="${escapeHtml(href.slice('#help-'.length))}"${title}>${text}</a>`;
  }
  if (/^https:\/\//.test(href)) {
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"${title}>${text}<span class="sr-only">(새 탭에서 열림)</span></a>`;
  }
  throw new Error(`도움말 링크는 https:// 주소나 #help-<글 id>만 씁니다: ${href}`);
}

/** 예시의 "결과" 칸: 제목은 문서 구조에 끼지 않게 문단 모양으로 그립니다. */
function createExampleMarked(): Marked {
  const marked = new Marked({ gfm: true, breaks: false, async: false });
  const renderer: RendererObject = {
    heading({ tokens, depth }) {
      return `<p class="ex-heading ex-h${depth}">${this.parser.parseInline(tokens)}</p>\n`;
    },
    code({ text, lang }) {
      const info = (lang ?? '').trim().split(/\s+/)[0] ?? '';
      return `<pre class="help-code"${info ? ` data-lang="${escapeHtml(info)}"` : ''}><code>${escapeHtml(text)}</code></pre>\n`;
    },
    link: linkRenderer,
    checkbox: checkboxRenderer,
  };
  marked.use({ extensions: obsidianExtensions(), renderer });
  return marked;
}

function sourceBlock(text: string, label: string, kind: 'source' | 'bad'): string {
  return `<figure class="help-example help-example-${kind}"><figcaption class="help-example-label">${label}</figcaption><pre class="help-example-src"><code>${escapeHtml(text)}</code></pre></figure>\n`;
}

export interface RenderedHelp {
  readonly html: string;
  readonly headings: HelpHeading[];
}

/** 도움말 Markdown 한 편을 HTML로 바꿉니다. `example`은 입력과 결과, `source`는 입력만, `bad`는 쓰지 않는 표기입니다. */
export function renderHelpMarkdown(markdown: string, idPrefix: string, headingShift = 2): RenderedHelp {
  const example = createExampleMarked();
  const headings: HelpHeading[] = [];
  const used = new Map<string, number>();
  const marked = new Marked({ gfm: true, breaks: false, async: false });
  const renderer: RendererObject = {
    heading({ tokens, depth }) {
      const inner = this.parser.parseInline(tokens);
      const text = stripTags(inner);
      const base = `${idPrefix}-${slugify(text)}`;
      const count = used.get(base) ?? 0;
      used.set(base, count + 1);
      const id = count ? `${base}-${count}` : base;
      headings.push({ id, text, level: depth });
      // 도움말 창 안에서는 창 제목(h2)과 글 제목(h3) 아래에 들어가므로 두 단계 낮춥니다.
      const tag = Math.min(6, depth + headingShift);
      return `<h${tag} id="${escapeHtml(id)}">${inner}</h${tag}>\n`;
    },
    code({ text, lang }) {
      const info = (lang ?? '').trim().split(/\s+/)[0] ?? '';
      if (info === 'example') {
        const output = example.parse(text) as string;
        return `<figure class="help-example"><div class="help-example-pane"><p class="help-example-label">입력</p><pre class="help-example-src"><code>${escapeHtml(text)}</code></pre></div><div class="help-example-pane"><p class="help-example-label">결과</p><div class="help-example-out">${output}</div></div></figure>\n`;
      }
      if (info === 'source') return sourceBlock(text, '입력', 'source');
      if (info === 'bad') return sourceBlock(text, '쓰지 않는 표기', 'bad');
      return `<pre class="help-code"${info ? ` data-lang="${escapeHtml(info)}"` : ''}><code>${escapeHtml(text)}</code></pre>\n`;
    },
    link: linkRenderer,
    checkbox: checkboxRenderer,
  };
  marked.use({ extensions: obsidianExtensions(), renderer });
  const html = marked.parse(markdown) as string;
  return { html, headings };
}

export function splitFrontMatter(text: string): { data: unknown; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!match) return { data: null, body: text };
  return { data: parseYaml(match[1]!), body: text.slice(match[0].length) };
}

function listMarkdown(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md') && statSync(join(dir, name)).isFile())
    .sort()
    .map((name) => join(dir, name));
}

/** help/ 아래 편집기 폴더마다 .md 글을 읽어 HelpDoc 목록을 만듭니다. 틀린 머리말·수식·링크는 오류로 멈춥니다. */
export function loadHelpDocs(root: string): { docs: HelpDoc[]; files: string[] } {
  const docs: HelpDoc[] = [];
  const files: string[] = [];
  const helpDir = resolve(root, 'help');
  for (const editor of readdirSync(helpDir).sort()) {
    const dir = join(helpDir, editor);
    if (!statSync(dir).isDirectory()) continue;
    const ids = new Set<string>();
    for (const file of listMarkdown(dir)) {
      files.push(file);
      const where = relative(root, file);
      const { data, body } = splitFrontMatter(readFileSync(file, 'utf8'));
      const front = frontMatterSchema.safeParse(data);
      if (!front.success) {
        throw new Error(`${where}: 머리말이 틀렸습니다.\n${front.error.issues.map((issue) => `- ${issue.path.join('.')}: ${issue.message}`).join('\n')}`);
      }
      if (ids.has(front.data.id)) throw new Error(`${where}: 같은 id(${front.data.id})의 글이 이미 있습니다.`);
      ids.add(front.data.id);
      let rendered: RenderedHelp;
      try {
        rendered = renderHelpMarkdown(body, `help-${front.data.id}`);
      } catch (cause) {
        throw new Error(`${where}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
      }
      docs.push({
        editor,
        id: front.data.id,
        title: front.data.title,
        order: front.data.order,
        summary: front.data.summary,
        html: rendered.html,
        headings: rendered.headings,
        sources: front.data.sources,
      });
    }
  }
  docs.sort((a, b) => a.editor.localeCompare(b.editor) || a.order - b.order);
  return { docs, files };
}

/** 도움말 글을 `virtual:dsl-help`로 내보냅니다. */
export function helpPlugin(root = process.cwd()): Plugin {
  return {
    name: 'dsl-editor-help',
    resolveId(source) {
      return source === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      const { docs, files } = loadHelpDocs(root);
      for (const file of files) this.addWatchFile(file);
      this.addWatchFile(resolve(root, 'help'));
      return `export default ${JSON.stringify(docs)};`;
    },
  };
}
