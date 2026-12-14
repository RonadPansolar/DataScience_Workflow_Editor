import { Marked, type RendererObject, type Tokens, type TokenizerAndRendererExtension } from 'marked';
import { parse as parseYaml } from 'yaml';
import { sourceLineOf, type SourceAnchor } from '../convert/types.ts';
import { plainText, Slugger } from '../convert/text.ts';

// 빠른 미리보기(데이터베이스 편집기 정책 V-3)의 근사 그리기: 출력(MDX)을 HTML로 바꿉니다.
// 사이트(Fumadocs)와 똑같이 그리지는 않습니다. 컴포넌트는 비슷한 모양의 HTML로, 목록 뷰·노트북 셀처럼
// 빌드가 채우는 것은 표시(V-9)로 그립니다. 결과는 격리된 틀(V-10, preview/frame.ts) 안에만 넣습니다.
// 맨 위 덩어리마다 data-src(편집 원문 줄)와 data-out(출력 줄)을 달아 따라 스크롤과 줄 찾아가기(V-5)에 씁니다.

export interface PreviewTarget {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface PreviewContext {
  /** 위키링크 대상(겹친 색인, 정책 6.1). 없으면 null */
  readonly resolve: (target: string) => PreviewTarget | null;
  /** 이미지 이름 → data: 주소. 없으면 null */
  readonly image: (name: string) => string | null;
  /** 다른 페이지 블록의 MDX(블록 삽입). 없으면 null */
  readonly block?: (id: string, block: string) => string | null;
  /** KaTeX MathML. 읽지 못하면 null */
  readonly math?: (tex: string, display: boolean) => string | null;
  /** 이 페이지의 id(같은 페이지 앵커) */
  readonly selfId?: string;
  /** 새 페이지면 반영 뒤 생길 사이트 주소(V-9 표시) */
  readonly newUrl?: string | null;
  /** false면 사이트 머리(제목·설명·배지)를 빼고 표시만 그립니다(읽기 보기는 제목·속성을 편집기가 그림) */
  readonly header?: boolean;
}

const CONTAINERS = ['Block', 'Callout', 'Tabs', 'Tab', 'Steps', 'Step', 'Cards', 'details'];

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}=(?:"((?:[^"\\\\]|\\\\.)*)"|\\{\\s*['"]((?:[^'"\\\\]|\\\\.)*)['"]\\s*\\})`).exec(tag);
  if (!match) return null;
  return (match[1] ?? match[2] ?? '').replace(/\\(.)/g, '$1');
}

function hasFlag(tag: string, name: string): boolean {
  return new RegExp(`\\s${name}(?=[\\s/>]|$)`).test(tag);
}

interface Chunk {
  readonly out: number;
  readonly lines: string[];
}

/** 출력 본문을 맨 위 덩어리로 나눕니다: 바깥 빈 줄에서 끊고, 코드·수식·컴포넌트 안에서는 끊지 않습니다. */
function chunksOf(lines: readonly string[], firstLine: number): Chunk[] {
  const chunks: Chunk[] = [];
  let current: Chunk | null = null;
  let fence: { char: string; length: number } | null = null;
  let math = false;
  let depth = 0;
  let comment = false;
  lines.forEach((line, index) => {
    const no = firstLine + index;
    const trimmed = line.trim();
    const blank = trimmed === '';
    if (!fence && !math && !comment && depth === 0 && blank) {
      current = null;
      return;
    }
    if (!current) {
      current = { out: no, lines: [] };
      chunks.push(current);
    }
    current.lines.push(line);
    if (fence) {
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = null;
      return;
    }
    const open = /^\s*(`{3,}|~{3,})/.exec(line);
    if (open) {
      fence = { char: open[1]![0]!, length: open[1]!.length };
      return;
    }
    if (trimmed === '$$') {
      math = !math;
      return;
    }
    if (math) return;
    if (comment) {
      if (trimmed.endsWith('*/}')) comment = false;
      return;
    }
    if (trimmed.startsWith('{/*') && !trimmed.endsWith('*/}')) {
      comment = true;
      return;
    }
    for (const match of trimmed.matchAll(/<(\/?)([A-Za-z]+)\b[^>]*?(\/?)>/g)) {
      if (!CONTAINERS.includes(match[2]!) || match[3] === '/') continue;
      depth += match[1] ? -1 : 1;
    }
    if (depth < 0) depth = 0;
  });
  return chunks;
}

function renderMarked(ctx: PreviewContext, depth: number): Marked {
  const marked = new Marked({ gfm: true, breaks: false, async: false });
  const slugger = new Slugger();
  const inline = (text: string) => marked.parseInline(text) as string;

  const wikiText = (inner: string) => {
    const parts = inner.split(/(?<!\\)\|/).map((part) => part.replace(/\\\|/g, '|'));
    const head = parts[0]!.trim();
    const alias = parts.length > 1 ? parts.slice(1).join('|').trim() : null;
    const hash = head.indexOf('#');
    return { target: hash < 0 ? head : head.slice(0, hash).trim(), anchor: hash < 0 ? null : head.slice(hash + 1).replace(/^\^/, ''), alias, parts };
  };

  const imageHtml = (inner: string) => {
    const { target, parts } = wikiText(inner);
    const size = parts.length > 1 && /^\d+(x\d+)?$/.test(parts[parts.length - 1]!.trim()) ? parts[parts.length - 1]!.trim().split('x')[0]! : null;
    const alt = (size ? parts.slice(1, -1) : parts.slice(1)).join('|').trim();
    const url = ctx.image(target);
    if (!url) return `<span class="pv-marker pv-missing">이미지를 찾지 못함: ${escapeHtml(target)}</span>`;
    return `<img class="pv-img" src="${escapeHtml(url)}" alt="${escapeHtml(alt)}"${size ? ` width="${size}"` : ''} />`;
  };

  const embedHtml = (inner: string) => {
    const { target, anchor } = wikiText(inner);
    const found = ctx.resolve(target || ctx.selfId || '');
    const title = found ? found.title : target;
    const body = found && anchor && depth < 1 ? ctx.block?.(found.id, anchor) : null;
    const content =
      body !== null && body !== undefined
        ? renderBody(body, null, { ...ctx, selfId: found!.id }, depth + 1, 1, false)
        : `<p class="pv-marker">${found ? (anchor ? `블록 ${escapeHtml(anchor)}을 찾지 못함` : '노트 전체 삽입은 사이트에 없음') : '대상 페이지를 찾지 못함'}</p>`;
    return `<div class="pv-embed"><p class="pv-embed-head"><a href="#" data-wiki="${escapeHtml(found?.id ?? target)}"${anchor ? ` data-anchor="${escapeHtml(anchor)}"` : ''}${found ? '' : ' data-missing="1"'}>${escapeHtml(title)}${anchor ? ` › ${escapeHtml(anchor)}` : ''}</a></p>${content}</div>`;
  };

  const extensions: TokenizerAndRendererExtension[] = [
    {
      name: 'pvMathBlock',
      level: 'block',
      start: (src: string) => src.match(/^\$\$[ \t]*$/m)?.index,
      tokenizer(src: string) {
        const match = /^\$\$[ \t]*\n([\s\S]*?)\n\$\$[ \t]*(?:\n|$)/.exec(src);
        if (match) return { type: 'pvMathBlock', raw: match[0], text: match[1]! };
        return undefined;
      },
      renderer(token) {
        const tex = String(token.text);
        const html = ctx.math?.(tex, true) ?? null;
        return html ? `<div class="pv-math">${html}</div>` : `<pre class="pv-math pv-math-raw"><code>${escapeHtml(tex)}</code></pre>`;
      },
    },
    {
      name: 'pvEmbedBlock',
      level: 'block',
      start: (src: string) => src.match(/^!\[\[/m)?.index,
      tokenizer(src: string) {
        const match = /^!\[\[([^\]\n]+?)\]\][ \t]*(?:\n|$)/.exec(src);
        if (!match) return undefined;
        const target = wikiText(match[1]!).target;
        if (/\.[A-Za-z0-9]{2,5}$/.test(target)) return { type: 'pvEmbedBlock', raw: match[0], text: match[1]!, image: true };
        return { type: 'pvEmbedBlock', raw: match[0], text: match[1]!, image: false };
      },
      renderer(token) {
        return token.image ? `<p>${imageHtml(String(token.text))}</p>` : embedHtml(String(token.text));
      },
    },
    {
      name: 'pvFootnoteDef',
      level: 'block',
      start: (src: string) => src.match(/^\[\^[^\]\s]+\]:/m)?.index,
      tokenizer(src: string) {
        const match = /^\[\^([^\]\s]+)\]:[ \t]?([^\n]*(?:\n(?: {2,}|\t)[^\n]*)*)(?:\n|$)/.exec(src);
        if (match) return { type: 'pvFootnoteDef', raw: match[0], label: match[1]!, text: match[2]!.replace(/\n\s+/g, ' ') };
        return undefined;
      },
      renderer(token) {
        const label = escapeHtml(String(token.label));
        return `<div class="pv-footnote" id="fn-${label}"><sup>${label}</sup> ${inline(String(token.text))}</div>`;
      },
    },
    {
      name: 'pvWiki',
      level: 'inline',
      start: (src: string) => src.match(/!?\[\[/)?.index,
      tokenizer(src: string) {
        const match = /^(!?)\[\[([^\]\n]+?)\]\]/.exec(src);
        if (match) return { type: 'pvWiki', raw: match[0], embed: match[1] === '!', text: match[2]! };
        return undefined;
      },
      renderer(token) {
        const inner = String(token.text);
        if (token.embed) {
          const target = wikiText(inner).target;
          return /\.[A-Za-z0-9]{2,5}$/.test(target) ? imageHtml(inner) : embedHtml(inner);
        }
        const { target, anchor, alias } = wikiText(inner);
        const found = ctx.resolve(target || ctx.selfId || '');
        const text = alias ?? (found ? found.title : target || anchor || '');
        return `<a class="pv-wiki${found ? '' : ' is-missing'}" href="#" data-wiki="${escapeHtml(found?.id ?? target)}"${anchor ? ` data-anchor="${escapeHtml(anchor)}"` : ''}${found ? '' : ' data-missing="1"'}>${escapeHtml(text)}</a>`;
      },
    },
    {
      name: 'pvMath',
      level: 'inline',
      start: (src: string) => src.match(/(?<!\\)\$/)?.index,
      tokenizer(src: string) {
        const match = /^\$(?!\$)((?:\\.|[^\\$\n])+?)\$/.exec(src);
        if (match) return { type: 'pvMath', raw: match[0], text: match[1]! };
        return undefined;
      },
      renderer(token) {
        const tex = String(token.text);
        const html = ctx.math?.(tex, false) ?? null;
        return html ? `<span class="pv-math-inline">${html}</span>` : `<code class="pv-math-raw">${escapeHtml(tex)}</code>`;
      },
    },
    {
      name: 'pvFootnoteRef',
      level: 'inline',
      start: (src: string) => src.match(/\[\^/)?.index,
      tokenizer(src: string) {
        const match = /^\[\^([^\]\s]+)\]/.exec(src);
        if (match) return { type: 'pvFootnoteRef', raw: match[0], label: match[1]! };
        return undefined;
      },
      renderer(token) {
        const label = escapeHtml(String(token.label));
        return `<sup class="pv-fnref"><a href="#fn-${label}">${label}</a></sup>`;
      },
    },
  ];

  const renderer: RendererObject = {
    heading({ tokens, depth: level }: Tokens.Heading) {
      const html = this.parser.parseInline(tokens);
      const slug = slugger.slug(plainText(tokens.map((token) => ('text' in token ? String(token.text) : token.raw)).join('')));
      return `<h${level} id="${escapeHtml(slug)}">${html}</h${level}>\n`;
    },
    code({ text, lang }: Tokens.Code) {
      const info = (lang ?? '').trim();
      const name = info.split(/\s+/)[0] ?? '';
      const tab = /tab="([^"]*)"/.exec(info)?.[1];
      if (name === 'mermaid') {
        return `<figure class="pv-code pv-mermaid"><figcaption>Mermaid 그림 · 미리보기는 그림 대신 코드를 보입니다</figcaption><pre><code>${escapeHtml(text)}</code></pre></figure>\n`;
      }
      return `<figure class="pv-code">${name || tab ? `<figcaption>${escapeHtml(tab ?? name)}</figcaption>` : ''}<pre><code>${escapeHtml(text)}</code></pre></figure>\n`;
    },
    link({ href, title, tokens }: Tokens.Link) {
      const text = this.parser.parseInline(tokens);
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      if (/^https?:\/\//i.test(href)) return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"${titleAttr}>${text}</a>`;
      if (href.startsWith('#')) return `<a href="${escapeHtml(href)}"${titleAttr}>${text}</a>`;
      return `<a href="#" data-site="${escapeHtml(href)}"${titleAttr}>${text}</a>`;
    },
    image({ href, title, text }: Tokens.Image) {
      // 사이트 밖 이미지는 미리보기 틀이 불러오지 않습니다(CSP img-src). 대체 텍스트를 보입니다(A-12).
      if (/^https?:\/\//i.test(href)) return `<span class="pv-marker" title="${escapeHtml(href)}">바깥 이미지: ${escapeHtml(text || href)}</span>`;
      return `<img class="pv-img" src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''} />`;
    },
  };
  marked.use({ extensions, renderer });
  return marked;
}

/** 컴포넌트 줄을 비슷한 HTML로 바꿉니다(코드 블록 밖). 모르는 컴포넌트는 표시로 남깁니다. */
function componentsToHtml(lines: readonly string[], inline: (text: string) => string): string[] {
  const out: string[] = [];
  let fence: { char: string; length: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (fence) {
      out.push(line);
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = null;
      continue;
    }
    const open = /^\s*(`{3,}|~{3,})/.exec(line);
    if (open) {
      fence = { char: open[1]![0]!, length: open[1]!.length };
      out.push(line);
      continue;
    }
    const trimmed = line.trim();
    // 여러 줄 컴포넌트(<CollectionView … />)는 한 줄로 모읍니다.
    if (/^<[A-Z][A-Za-z]*(\s|$)/.test(trimmed) && !/>\s*$/.test(trimmed)) {
      while (i + 1 < lines.length && !/>\s*$/.test(line)) line = `${line} ${lines[++i]!.trim()}`;
    }
    const tag = line.trim();
    let m: RegExpExecArray | null;
    if (/^<Block\s[^>]*>$/.test(tag)) out.push(`<div class="pv-block" data-block="${escapeHtml(attr(tag, 'id') ?? '')}" id="${escapeHtml(attr(tag, 'id') ?? '')}">`);
    else if (/^<\/(Block|Callout|Cards|Tabs)>$/.test(tag)) out.push('</div>');
    else if ((m = /^<Callout\b[^>]*?(\/?)>$/.exec(tag))) {
      const type = attr(tag, 'type') ?? 'info';
      const title = attr(tag, 'title');
      out.push(`<div class="pv-callout pv-callout-${escapeHtml(type)}">${title ? `<p class="pv-callout-title">${escapeHtml(title)}</p>` : ''}${m[1] ? '</div>' : ''}`);
    } else if (/^<Tabs\b[^>]*>$/.test(tag)) out.push('<div class="pv-tabs">');
    else if (/^<Tab\b[^>]*>$/.test(tag)) out.push(`<section class="pv-tab"><p class="pv-tab-label">${escapeHtml(attr(tag, 'value') ?? '')}</p>`);
    else if (tag === '</Tab>') out.push('</section>');
    else if (tag === '<Steps>') out.push('<ol class="pv-steps">');
    else if (tag === '</Steps>') out.push('</ol>');
    else if (tag === '<Step>') out.push('<li class="pv-step">');
    else if (tag === '</Step>') out.push('</li>');
    else if (tag === '<Cards>') out.push('<div class="pv-cards">');
    else if ((m = /^<Card\b([^>]*)>(.*)<\/Card>$/.exec(tag))) {
      const title = attr(tag, 'title') ?? '';
      const link = attr(m[1]!, 'href');
      const body = `<strong>${escapeHtml(title)}</strong>${m[2] ? `<span>${inline(m[2])}</span>` : ''}`;
      out.push(link ? `<a class="pv-card" href="#" data-site="${escapeHtml(link)}">${body}</a>` : `<div class="pv-card">${body}</div>`);
    } else if ((m = /^<summary>(.*)<\/summary>$/.exec(tag))) out.push(`<summary>${inline(m[1]!)}</summary>`);
    else if (/^<NotebookCell\b/.test(tag)) {
      const src = attr(tag, 'src') ?? '';
      const flags = [hasFlag(tag, 'hideCode') ? '코드 숨김' : '', hasFlag(tag, 'hideOutput') ? '결과 숨김' : ''].filter(Boolean).join(', ');
      out.push(`<div class="pv-marker pv-notebook">노트북 셀 <code>${escapeHtml(src)}</code>${flags ? ` (${flags})` : ''} — 실행 결과는 사이트에서 보입니다</div>`);
    } else if (/^<CollectionView\b/.test(tag)) {
      const collection = attr(tag, 'collection') ?? '';
      const layout = attr(tag, 'layout') ?? 'table';
      out.push(`<div class="pv-marker pv-collection">목록 뷰: ${escapeHtml(collection)} · ${escapeHtml(layout)} — 사이트가 빌드할 때 페이지 목록을 채웁니다</div>`);
    } else if (/^<Prerequisites\s*\/>$/.test(tag)) out.push('<div class="pv-marker">선행 조건 — 사이트가 속성에서 목록을 만듭니다</div>');
    else if ((m = /^<([A-Z][A-Za-z]*)\b/.exec(tag)) && !/^<(Block|Callout|Tabs|Tab|Steps|Step|Cards|Card)\b/.test(tag)) {
      out.push(`<div class="pv-marker">컴포넌트 &lt;${escapeHtml(m[1]!)}&gt; — 미리보기에서 그리지 않습니다</div>`);
    } else if (/^<\/[A-Z][A-Za-z]*>$/.test(tag)) {
      // 모르는 컴포넌트의 닫는 줄은 표시만 남겼으므로 버립니다.
    } else out.push(line.replace(/<mark style=\{\{[^}]*\}\}>/g, '<mark>'));
  }
  return out;
}

function stripComments(text: string): string {
  return text.replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
}

/** 본문(MDX)을 그립니다. map이 있으면 data-src를 편집 원문 줄로, 없으면 출력 줄로 답니다. */
function renderBody(body: string, map: readonly SourceAnchor[] | null, ctx: PreviewContext, depth: number, firstLine: number, mark = true): string {
  const marked = renderMarked(ctx, depth);
  const inline = (text: string) => marked.parseInline(stripComments(text)) as string;
  const parts: string[] = [];
  for (const chunk of chunksOf(body.split('\n'), firstLine)) {
    const text = stripComments(componentsToHtml(chunk.lines, inline).join('\n'));
    if (!text.trim()) continue;
    const html = marked.parse(text) as string;
    if (!mark) {
      parts.push(html);
      continue;
    }
    const src = map ? sourceLineOf(map, chunk.out) : chunk.out;
    parts.push(`<div class="pv-chunk" data-src="${src}" data-out="${chunk.out}">${html}</div>`);
  }
  return parts.join('\n');
}

const TYPE_LABEL: Record<string, string> = { step: '작업 단계', theory: '이론', code: '코드 레시피', error: '에러 복기', term: '용어', guide: '튜토리얼', hub: '개요' };
const STATUS_LABEL: Record<string, string> = { draft: '작성 중', review: '검수 중', published: '공개', deprecated: '폐기 예정' };

/** 페이지 출력(MDX 전체, 머리말 포함)을 미리보기 HTML로 그립니다. */
export function renderPreview(mdx: string, map: readonly SourceAnchor[] | null, ctx: PreviewContext): string {
  const text = mdx.replace(/\r\n?/g, '\n');
  let data: Record<string, unknown> = {};
  let body = text;
  let bodyLine = 1;
  const front = /^---\n([\s\S]*?)\n?---\n/.exec(text);
  if (front) {
    try {
      const value = parseYaml(front[1]!) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) data = value as Record<string, unknown>;
    } catch {
      data = {};
    }
    body = text.slice(front[0].length);
    bodyLine = front[0].split('\n').length;
  }
  const title = typeof data.title === 'string' ? data.title : '';
  const description = typeof data.description === 'string' ? data.description : '';
  const badges = [
    typeof data.type === 'string' ? (TYPE_LABEL[data.type] ?? data.type) : null,
    typeof data.status === 'string' ? (STATUS_LABEL[data.status] ?? data.status) : null,
    typeof data.domain === 'string' ? data.domain : null,
    typeof data.library === 'string' ? data.library : null,
    typeof data.phase === 'string' ? data.phase : null,
  ].filter((value): value is string => Boolean(value));
  const tags = Array.isArray(data.tags) ? data.tags.filter((tag): tag is string => typeof tag === 'string') : [];
  const markers = [
    ctx.newUrl ? `새 페이지 · 반영 뒤 주소 <code>${escapeHtml(ctx.newUrl)}</code>` : null,
    '마지막 수정 날짜는 반영 뒤 Git 기록으로 정해집니다',
    '검색 색인과 "쓰이는 곳"은 사이트가 빌드할 때 만듭니다',
  ].filter(Boolean);
  const showHead = ctx.header !== false;
  const head = `<header class="pv-head" data-src="1" data-out="1">${showHead && title ? `<h1>${escapeHtml(title)}</h1>` : ''}${showHead && description ? `<p class="pv-desc">${escapeHtml(description)}</p>` : ''}${
    !showHead ? '' :
    badges.length || tags.length
      ? `<p class="pv-badges">${badges.map((badge) => `<span class="pv-badge">${escapeHtml(badge)}</span>`).join('')}${tags.map((tag) => `<span class="pv-tag">#${escapeHtml(tag)}</span>`).join('')}</p>`
      : ''
  }<p class="pv-markers">${markers.map((item) => `<span>${item}</span>`).join('')}</p></header>`;
  return `${head}\n${renderBody(body, map, ctx, 0, bodyLine)}`;
}

/** 페이지 MDX에서 <Block id="…"> 안쪽을 꺼냅니다(블록 삽입 미리보기). */
export function blockBody(mdx: string, block: string): string | null {
  const lines = mdx.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === `<Block id="${block}">`);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (/^<Block\s/.test(trimmed)) depth++;
    if (trimmed === '</Block>') {
      depth--;
      if (depth === 0) return lines.slice(start + 1, i).join('\n');
    }
  }
  return null;
}

/** 미리보기에 들어가는 이미지 이름(![[이름.확장자…]]) */
export function imageNames(mdx: string): string[] {
  const names = new Set<string>();
  for (const match of mdx.matchAll(/!\[\[([^\]|#\n]+?\.(?:webp|png|jpe?g|gif|svg))(?:[|#][^\]\n]*)?\]\]/gi)) names.add(match[1]!.trim());
  return [...names];
}
