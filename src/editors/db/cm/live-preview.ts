import { Facet, StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';

// 실시간 미리보기(데이터베이스 편집기 정책 3.1, Obsidian 라이브 프리뷰). 커서가 없는 줄의 서식 기호를 숨기고
// 위키링크는 대상 페이지 제목(6.1), 이미지 삽입은 그림, 수식은 KaTeX로 보입니다. 원문 모드에서는 모양만 입힙니다.
// 문서가 짧아(한 페이지) 문서 전체를 한 번에 훑어 장식을 만듭니다(여러 줄을 덮는 장식은 StateField에서만 됨).

export type EditMode = 'live' | 'source';

export interface PreviewHost {
  readonly mode: EditMode;
  /** 위키링크 대상의 제목(별칭이 없을 때 보이는 글자). 없으면 null */
  readonly title: (target: string) => string | null;
  /** 이미지 이름 → data: 주소(이미 읽은 것만). 없으면 null */
  readonly image: (name: string) => string | null;
  /** 수식 → MathML HTML. 읽지 못하면 null */
  readonly math: (tex: string, display: boolean) => string | null;
  /** Ctrl/⌘+누름으로 링크 열기 */
  readonly open: (target: string, anchor: string | null) => void;
}

const DEFAULT_HOST: PreviewHost = { mode: 'source', title: () => null, image: () => null, math: () => null, open: () => undefined };

export const previewHost = Facet.define<PreviewHost, PreviewHost>({ combine: (values) => values[values.length - 1] ?? DEFAULT_HOST });

/** 제목·이미지·수식 자료가 바뀌었을 때 장식을 다시 만들게 합니다. */
export const refreshPreview = StateEffect.define<null>();

class TextWidget extends WidgetType {
  readonly text: string;
  readonly className: string;
  readonly link: { target: string; anchor: string | null } | null;
  constructor(text: string, className: string, link: { target: string; anchor: string | null } | null) {
    super();
    this.text = text;
    this.className = className;
    this.link = link;
  }
  override eq(other: TextWidget): boolean {
    return other.text === this.text && other.className === this.className && other.link?.target === this.link?.target && other.link?.anchor === this.link?.anchor;
  }
  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = this.className;
    span.textContent = this.text;
    if (this.link) {
      const link = this.link;
      span.title = `${link.target}${link.anchor ? `#${link.anchor}` : ''} — Ctrl/⌘를 누른 채 누르면 엽니다`;
      span.addEventListener('mousedown', (event) => {
        if (!(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        view.state.facet(previewHost).open(link.target, link.anchor);
      });
    }
    return span;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

class ImageWidget extends WidgetType {
  readonly url: string | null;
  readonly name: string;
  readonly alt: string;
  readonly width: string | null;
  constructor(url: string | null, name: string, alt: string, width: string | null) {
    super();
    this.url = url;
    this.name = name;
    this.alt = alt;
    this.width = width;
  }
  override eq(other: ImageWidget): boolean {
    return other.url === this.url && other.name === this.name && other.alt === this.alt && other.width === this.width;
  }
  toDOM(): HTMLElement {
    if (!this.url) {
      const span = document.createElement('span');
      span.className = 'cm-embed-missing';
      span.textContent = `이미지 ${this.name}`;
      return span;
    }
    const img = document.createElement('img');
    img.className = 'cm-embed-image';
    img.src = this.url;
    img.alt = this.alt;
    if (this.width) img.width = Number(this.width);
    return img;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

class MathWidget extends WidgetType {
  readonly html: string;
  readonly display: boolean;
  constructor(html: string, display: boolean) {
    super();
    this.html = html;
    this.display = display;
  }
  override eq(other: MathWidget): boolean {
    return other.html === this.html && other.display === this.display;
  }
  toDOM(): HTMLElement {
    const element = document.createElement(this.display ? 'div' : 'span');
    element.className = this.display ? 'cm-math-block' : 'cm-math-inline';
    // KaTeX의 MathML 출력(우리가 만든 글자)만 넣습니다. 수식 글자는 KaTeX가 이스케이프합니다.
    element.innerHTML = this.html;
    return element;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

class PropertiesWidget extends WidgetType {
  readonly count: number;
  constructor(count: number) {
    super();
    this.count = count;
  }
  override eq(other: PropertiesWidget): boolean {
    return other.count === this.count;
  }
  toDOM(): HTMLElement {
    const div = document.createElement('div');
    div.className = 'cm-properties-note';
    div.textContent = `속성 ${this.count}줄 — 위 속성 칸에서 고칩니다. 원문 모드에서는 YAML을 바로 고칩니다.`;
    return div;
  }
}

const hidden = Decoration.replace({});

function lineClass(className: string): Decoration {
  return Decoration.line({ class: className });
}

function mark(className: string): Decoration {
  return Decoration.mark({ class: className });
}

function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>();
  for (const range of state.selection.ranges) {
    const from = state.doc.lineAt(range.from).number;
    const to = state.doc.lineAt(range.to).number;
    for (let n = from; n <= to; n++) lines.add(n);
  }
  return lines;
}

function splitWiki(inner: string): { target: string; anchor: string | null; alias: string | null; parts: string[] } {
  const parts = inner.split(/(?<!\\)\|/).map((part) => part.replace(/\\\|/g, '|'));
  const head = parts[0]!.trim();
  const hash = head.indexOf('#');
  return {
    target: hash < 0 ? head : head.slice(0, hash).trim(),
    anchor: hash < 0 ? null : head.slice(hash + 1).trim() || null,
    alias: parts.length > 1 ? parts.slice(1).join('|').trim() || null : null,
    parts,
  };
}

const IMAGE = /\.(webp|png|jpe?g|gif|svg|avif|bmp|tiff?|heic)$/i;

/** 한 줄(코드·수식·속성 밖)의 글 안 장식 */
function inlineDecorations(text: string, offset: number, live: boolean, host: PreviewHost, out: Range<Decoration>[]): void {
  const taken: [number, number][] = [];
  const free = (from: number, to: number) => !taken.some(([a, b]) => from < b && to > a);
  const take = (from: number, to: number) => taken.push([from, to]);
  // 코드 조각
  for (const match of text.matchAll(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g)) {
    const from = match.index;
    const to = from + match[0].length;
    take(from, to);
    out.push(mark('cm-inline-code').range(offset + from, offset + to));
    if (live) {
      out.push(hidden.range(offset + from, offset + from + match[1]!.length));
      out.push(hidden.range(offset + to - match[1]!.length, offset + to));
    }
  }
  // 주석 %%…%%
  for (const match of text.matchAll(/%%[\s\S]*?%%/g)) {
    if (!free(match.index, match.index + match[0].length)) continue;
    take(match.index, match.index + match[0].length);
    out.push(mark('cm-obs-comment').range(offset + match.index, offset + match.index + match[0].length));
  }
  // 수식 $…$
  for (const match of text.matchAll(/(?<![\\$])\$(?!\$)((?:\\.|[^\\$])+?)\$(?!\$)/g)) {
    const from = match.index;
    const to = from + match[0].length;
    if (!free(from, to)) continue;
    take(from, to);
    const html = live ? host.math(match[1]!, false) : null;
    if (html) out.push(Decoration.replace({ widget: new MathWidget(html, false) }).range(offset + from, offset + to));
    else out.push(mark('cm-obs-math').range(offset + from, offset + to));
  }
  // 위키링크·삽입
  for (const match of text.matchAll(/(!?)\[\[([^\]\n]+?)\]\]/g)) {
    const from = match.index;
    const to = from + match[0].length;
    if (!free(from, to)) continue;
    take(from, to);
    const parsed = splitWiki(match[2]!);
    if (match[1] && IMAGE.test(parsed.target)) {
      if (live) {
        const size = parsed.parts.length > 1 && /^\d+(x\d+)?$/.test(parsed.parts[parsed.parts.length - 1]!.trim()) ? parsed.parts[parsed.parts.length - 1]!.trim().split('x')[0]! : null;
        const alt = (size ? parsed.parts.slice(1, -1) : parsed.parts.slice(1)).join('|');
        out.push(Decoration.replace({ widget: new ImageWidget(host.image(parsed.target), parsed.target, alt, size) }).range(offset + from, offset + to));
      } else out.push(mark('cm-embed').range(offset + from, offset + to));
      continue;
    }
    const title = parsed.target ? host.title(parsed.target) : null;
    const missing = parsed.target !== '' && title === null;
    const className = `cm-wikilink${missing ? ' is-missing' : ''}${match[1] ? ' is-embed' : ''}`;
    if (live) {
      const shown = match[1]
        ? `삽입: ${title ?? parsed.target}${parsed.anchor ? ` › ${parsed.anchor.replace(/^\^/, '')}` : ''}`
        : (parsed.alias ?? (title ? title : parsed.target || parsed.anchor || ''));
      out.push(Decoration.replace({ widget: new TextWidget(shown, className, { target: parsed.target, anchor: parsed.anchor }) }).range(offset + from, offset + to));
    } else out.push(mark(className).range(offset + from, offset + to));
  }
  // 마크다운 링크 [글자](주소)
  for (const match of text.matchAll(/(!?)\[([^\]\n]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g)) {
    const from = match.index;
    const to = from + match[0].length;
    if (!free(from, to)) continue;
    take(from, to);
    const labelFrom = from + match[1]!.length + 1;
    const labelTo = labelFrom + match[2]!.length;
    out.push(mark('cm-link').range(offset + labelFrom, offset + labelTo));
    if (live && !match[1]) {
      out.push(hidden.range(offset + from, offset + labelFrom));
      out.push(hidden.range(offset + labelTo, offset + to));
    }
  }
  // 강조·굵게·취소선·형광펜
  const pairs: [RegExp, string, number][] = [
    [/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, 'cm-strong', 2],
    [/(?<![*\w])([*_])(?=[^\s*_])((?:[^*_\n]|\\.)*?[^\s\\*_])\1(?![*\w])/g, 'cm-em', 1],
    [/(~~)(?=\S)([\s\S]*?\S)~~/g, 'cm-strike', 2],
    [/(==)(?=\S)([\s\S]*?\S)==/g, 'cm-obs-highlight', 2],
  ];
  for (const [pattern, className, size] of pairs) {
    for (const match of text.matchAll(pattern)) {
      const from = match.index;
      const to = from + match[0].length;
      if (!free(from, to)) continue;
      out.push(mark(className).range(offset + from, offset + to));
      if (live) {
        out.push(hidden.range(offset + from, offset + from + size));
        out.push(hidden.range(offset + to - size, offset + to));
      }
    }
  }
  // 태그와 블록 id
  for (const match of text.matchAll(/(^|\s)(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)) {
    const from = match.index + match[1]!.length;
    const to = from + match[2]!.length;
    if (free(from, to)) out.push(mark('cm-obs-tag').range(offset + from, offset + to));
  }
  const blockId = /\s\^([A-Za-z0-9-]+)\s*$/.exec(text);
  if (blockId && free(blockId.index, text.length)) out.push(mark('cm-obs-blockid').range(offset + blockId.index + 1, offset + text.length));
}

function buildDecorations(state: EditorState): DecorationSet {
  const host = state.facet(previewHost);
  const live = host.mode === 'live';
  const doc = state.doc;
  const active = activeLines(state);
  const out: Range<Decoration>[] = [];
  let n = 1;
  // 속성 블록
  if (doc.lines > 1 && /^---\s*$/.test(doc.line(1).text)) {
    let close = -1;
    for (let i = 2; i <= doc.lines; i++) {
      if (/^---\s*$/.test(doc.line(i).text)) {
        close = i;
        break;
      }
    }
    if (close > 0) {
      // 실시간 미리보기에서는 속성 블록을 늘 속성 칸으로 대신합니다(Obsidian 속성 보기). 원문 모드에서 YAML을 고칩니다.
      if (live) {
        out.push(Decoration.replace({ widget: new PropertiesWidget(close - 2), block: true }).range(doc.line(1).from, doc.line(close).to));
      } else {
        for (let i = 1; i <= close; i++) out.push(lineClass('cm-frontmatter').range(doc.line(i).from));
      }
      n = close + 1;
    }
  }
  let fence: { char: string; length: number } | null = null;
  let math: { start: number } | null = null;
  for (; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    const quote = /^(\s*(?:>\s?)*)/.exec(text)![1]!;
    const inner = text.slice(quote.length);
    if (fence) {
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(inner);
      out.push(lineClass(close && close[1]![0] === fence.char && close[1]!.length >= fence.length ? 'cm-codeblock cm-fence' : 'cm-codeblock').range(line.from));
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (math) {
      if (inner.trim() === '$$') {
        const startLine = doc.line(math.start);
        const touched = [...active].some((at) => at >= math!.start && at <= n);
        const tex = doc.sliceString(doc.line(math.start).to + 1, line.from - 1);
        const html = live && !touched ? host.math(tex, true) : null;
        if (html && !quote) out.push(Decoration.replace({ widget: new MathWidget(html, true), block: true }).range(startLine.from, line.to));
        else for (let i = math.start; i <= n; i++) out.push(lineClass('cm-mathblock').range(doc.line(i).from));
        math = null;
      }
      continue;
    }
    const open = /^\s*(`{3,}|~{3,})(.*)$/.exec(inner);
    if (open) {
      fence = { char: open[1]![0]!, length: open[1]!.length };
      out.push(lineClass('cm-codeblock cm-fence').range(line.from));
      continue;
    }
    if (inner.trim() === '$$') {
      math = { start: n };
      continue;
    }
    const isActive = active.has(n);
    const liveHere = live && !isActive;
    const heading = /^(#{1,6})(\s+)/.exec(inner);
    if (heading && !quote) {
      out.push(lineClass(`cm-heading cm-h${heading[1]!.length}`).range(line.from));
      if (liveHere) out.push(hidden.range(line.from, line.from + heading[0].length));
    }
    if (quote.includes('>')) {
      const callout = /^\[!([^\]|]+)/.exec(inner.trim());
      out.push(lineClass(callout ? `cm-quote cm-callout-head cm-callout-${callout[1]!.toLowerCase().replace(/[^a-z-]/g, '')}` : 'cm-quote').range(line.from));
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(inner) && !quote) out.push(lineClass('cm-hr').range(line.from));
    inlineDecorations(text, line.from, liveHere, host, out);
  }
  return Decoration.set(out, true);
}

const decorationField = StateField.define<DecorationSet>({
  create: (state) => buildDecorations(state),
  update(value, tr) {
    const hostChanged = tr.startState.facet(previewHost) !== tr.state.facet(previewHost);
    if (tr.docChanged || tr.selection || hostChanged || tr.effects.some((effect) => effect.is(refreshPreview))) return buildDecorations(tr.state);
    return value;
  },
  provide: (field) => [
    EditorView.decorations.from(field),
    // 숨긴 속성 블록과 그림·수식 자리는 커서가 한 번에 건너뜁니다.
    EditorView.atomicRanges.of((view) => {
      const set = view.state.field(field);
      const builder: Range<Decoration>[] = [];
      set.between(0, view.state.doc.length, (from, to, deco) => {
        if (deco.spec.widget && (deco.spec.block || deco.spec.widget instanceof ImageWidget || deco.spec.widget instanceof MathWidget)) builder.push(deco.range(from, to));
      });
      return Decoration.set(builder, true);
    }),
  ],
});

/** 실시간 미리보기에서 커서를 둘 첫 자리(속성 블록 다음 줄) */
export function bodyStart(text: string): number {
  if (!/^---[ \t]*\r?\n/.test(text)) return 0;
  const close = /\n---[ \t]*(?:\r?\n|$)/.exec(text.slice(3));
  return close ? Math.min(text.length, 3 + close.index + close[0].length) : 0;
}

export function livePreview(): Extension {
  return [decorationField];
}
