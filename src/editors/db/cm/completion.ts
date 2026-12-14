import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';

// 자동완성(데이터베이스 편집기 정책 6.1, Obsidian 링크 제안).
// [[ → 페이지(제목·별칭·id로 찾고 [[id]] 또는 [[id|별칭]]), [[id# → 제목, [[id#^ → 블록, ![[ → 이미지와 블록 삽입,
// #태그(content/tags.json), > [! → 콜아웃 종류, ``` → 사이트가 아는 언어와 확장 표기 이름.

export interface CompletionPage {
  readonly id: string;
  readonly title: string;
  readonly aliases: readonly string[];
  readonly kind: string | null;
}

export interface BlockCandidate {
  /** 편집 원문 줄(1부터) */
  readonly line: number;
  readonly text: string;
  /** 이미 있는 블록 id */
  readonly id: string | null;
}

export interface CompletionHost {
  readonly selfId: string;
  readonly pages: () => readonly CompletionPage[];
  /** 대상 페이지의 제목 글자 */
  readonly headings: (id: string) => readonly string[];
  /** 대상 페이지의 블록(이미 id가 있는 것과, id를 새로 달 수 있는 문단) */
  readonly blocks: (id: string) => Promise<readonly BlockCandidate[]>;
  /** 대상 페이지의 그 줄에 블록 id를 답니다(정책 6.1: 대상 페이지도 같은 편집 묶음에 들어감) */
  readonly addBlockId: (id: string, line: number, blockId: string) => Promise<boolean>;
  readonly images: () => readonly string[];
  readonly tags: () => readonly string[];
  readonly languages: () => readonly string[];
}

const CALLOUTS = ['note', 'info', 'tip', 'important', 'success', 'question', 'warning', 'caution', 'failure', 'danger', 'bug', 'example', 'quote', 'abstract', 'todo', 'tab', 'step', 'button'];
const SPECIAL_LANGS = ['notebook', 'collection', 'cards', 'prerequisites', 'mermaid', 'mdx-raw'];

function score(page: CompletionPage, query: string): { value: number; alias: string | null } | null {
  if (!query) return { value: 0, alias: null };
  const q = query.toLowerCase();
  const title = page.title.toLowerCase();
  if (page.id.startsWith(q) || title.startsWith(q)) return { value: 3, alias: null };
  const alias = page.aliases.find((item) => item.toLowerCase().startsWith(q));
  if (alias) return { value: 2, alias };
  if (page.id.includes(q) || title.includes(q)) return { value: 1, alias: null };
  const contains = page.aliases.find((item) => item.toLowerCase().includes(q));
  return contains ? { value: 0.5, alias: contains } : null;
}

/** 넣을 닫는 괄호와, 넣은 뒤 커서를 둘 거리(이미 ]]가 있으면 넣지 않고 그 뒤로 건너뜀) */
function closeAfter(view: EditorView, to: number): { text: string; skip: number } {
  return view.state.sliceDoc(to, to + 2) === ']]' ? { text: '', skip: 2 } : { text: ']]', skip: 2 };
}

/** 6자 블록 id(영문 소문자·숫자, Obsidian과 같은 길이) */
export function newBlockId(taken: ReadonlySet<string>): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  for (;;) {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    const id = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
    if (!taken.has(id) && /[a-z]/.test(id)) return id;
  }
}

export function obsidianCompletions(getHost: () => CompletionHost): CompletionSource {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const host = getHost();
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);

    // [[대상#^블록 / [[대상#제목
    const anchor = /(!?)\[\[([^\]\n#|]*)#(\^?)([^\]\n|]*)$/.exec(before);
    if (anchor) {
      const targetText = anchor[2]!.trim();
      const target = targetText ? (host.pages().find((page) => page.id === targetText || page.id === targetText.toLowerCase())?.id ?? null) : host.selfId;
      if (!target) return null;
      const from = context.pos - anchor[4]!.length;
      if (anchor[3]) {
        const blocks = await host.blocks(target);
        const taken = new Set(blocks.flatMap((block) => (block.id ? [block.id] : [])));
        const options: Completion[] = blocks.map((block) => ({
          label: block.id ?? block.text.slice(0, 60),
          detail: block.id ? block.text.slice(0, 50) : '블록 id 새로 달기',
          type: block.id ? 'constant' : 'text',
          boost: block.id ? 1 : 0,
          apply: (view: EditorView, _completion: Completion, start: number, end: number) => {
            const id = block.id ?? newBlockId(taken);
            const close = closeAfter(view, end);
            view.dispatch({ changes: { from: start, to: end, insert: `${id}${close.text}` }, selection: { anchor: start + id.length + close.skip } });
            if (!block.id) void host.addBlockId(target, block.line, id);
          },
        }));
        return { from, options, filter: true };
      }
      const options: Completion[] = host.headings(target).map((heading) => ({
        label: heading,
        type: 'property',
        apply: (view: EditorView, _completion: Completion, start: number, end: number) => {
          const close = closeAfter(view, end);
          view.dispatch({ changes: { from: start, to: end, insert: `${heading}${close.text}` }, selection: { anchor: start + heading.length + close.skip } });
        },
      }));
      return { from, options, filter: true };
    }

    // [[페이지 / ![[이미지·페이지
    const link = /(!?)\[\[([^\]\n#|]*)$/.exec(before);
    if (link) {
      const query = link[2]!;
      const from = context.pos - query.length;
      const options: Completion[] = [];
      if (link[1]) {
        for (const name of host.images()) {
          if (query && !name.toLowerCase().includes(query.toLowerCase())) continue;
          options.push({
            label: name,
            type: 'variable',
            detail: '이미지',
            boost: 2,
            apply: (view, _completion, start, end) => {
              const insert = `${name}|`;
              const close = closeAfter(view, end);
              // 대체 텍스트를 바로 쓰게 커서를 | 뒤에 둡니다(A-6).
              view.dispatch({ changes: { from: start, to: end, insert: `${insert}${close.text}` }, selection: { anchor: start + insert.length } });
            },
          });
        }
      }
      const scored = host
        .pages()
        .map((page) => ({ page, hit: score(page, query) }))
        .filter((item): item is { page: CompletionPage; hit: { value: number; alias: string | null } } => item.hit !== null)
        .sort((a, b) => b.hit.value - a.hit.value || a.page.title.localeCompare(b.page.title, 'ko'))
        .slice(0, 80);
      for (const { page, hit } of scored) {
        const text = hit.alias ? `${page.id}|${hit.alias}` : page.id;
        options.push({
          label: hit.alias ?? page.title,
          detail: hit.alias ? `${page.title} · ${page.id}` : page.id,
          type: link[1] ? 'class' : 'namespace',
          boost: hit.value,
          apply: (view, _completion, start, end) => {
            // 삽입은 블록을 골라야 하므로 #^까지 넣고 블록 제안을 엽니다(L-16).
            const insert = link[1] ? `${page.id}#^` : text;
            const close = link[1] ? { text: '', skip: 0 } : closeAfter(view, end);
            view.dispatch({ changes: { from: start, to: end, insert: `${insert}${close.text}` }, selection: { anchor: start + insert.length + close.skip } });
          },
        });
      }
      return { from, options, filter: false };
    }

    // > [!콜아웃
    const callout = /^\s*(?:>\s*)+\[!([a-z-]*)$/i.exec(before);
    if (callout) return { from: context.pos - callout[1]!.length, options: CALLOUTS.map((kind) => ({ label: kind, type: 'keyword' })) };

    // ```언어
    const fence = /^\s*(?:>\s*)*(`{3,}|~{3,})([A-Za-z0-9+#.-]*)$/.exec(before);
    if (fence) {
      const query = fence[2]!.toLowerCase();
      const names = [...SPECIAL_LANGS, ...host.languages()].filter((name) => !query || name.startsWith(query)).slice(0, 60);
      return { from: context.pos - fence[2]!.length, options: names.map((name, index) => ({ label: name, type: SPECIAL_LANGS.includes(name) ? 'keyword' : 'type', boost: SPECIAL_LANGS.includes(name) ? 1 : -index / 1000 })) };
    }

    // #태그(제목 줄의 # 뒤 공백은 태그가 아님)
    const tag = /(^|\s)#([\p{L}\p{N}_/-]*)$/u.exec(before);
    if (tag && !/^#{1,6}$/.test(before.trim())) {
      const query = tag[2]!;
      const options = host
        .tags()
        .filter((name) => !query || name.startsWith(query) || name.includes(query))
        .map((name) => ({ label: name, type: 'constant' }));
      if (options.length === 0) return null;
      return { from: context.pos - query.length, options };
    }
    return null;
  };
}
