import { ChevronRight, FileText, FolderClosed, FolderOpen } from 'lucide-react';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { KbFolder, KbIndex, KbPage } from '../../core/kb/kb-index.ts';
import { fuzzyIncludes } from '../shared/keys.ts';

function Empty({ children }: { children: ReactNode }) {
  return <p className="obs-empty">{children}</p>;
}

/* ------------------------------------------------------------------ */
/* 파일 탐색기                                                          */
/* ------------------------------------------------------------------ */

interface ExplorerProps {
  readonly kb: KbIndex | null;
  readonly activePath: string | null;
  readonly expanded: ReadonlySet<string>;
  readonly onToggle: (path: string) => void;
  readonly onOpen: (page: KbPage, newTab: boolean) => void;
  readonly emptyText: ReactNode;
}

function indent(depth: number): CSSProperties {
  return { paddingLeft: `${8 + depth * 14}px` };
}

function PageItem({ page, depth, active, onOpen }: { page: KbPage; depth: number; active: boolean; onOpen: ExplorerProps['onOpen'] }) {
  return (
    <li>
      <button
        type="button"
        className="obs-tree-item obs-tree-file"
        style={indent(depth)}
        aria-current={active ? 'page' : undefined}
        title={`${page.path} · Ctrl/⌘+누르기는 새 탭`}
        data-path={page.path}
        onClick={(event) => onOpen(page, event.ctrlKey || event.metaKey)}
      >
        <FileText className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
        <span className="truncate">{page.isIndex ? `개요 · ${page.title}` : page.title}</span>
        {page.status === 'draft' && page.root !== 'templates' ? <span className="obs-tree-badge">작성 중</span> : null}
      </button>
    </li>
  );
}

function FolderItem({ folder, depth, props }: { folder: KbFolder; depth: number; props: ExplorerProps }) {
  const open = props.expanded.has(folder.path);
  const count = useMemo(() => {
    const walk = (node: KbFolder): number => node.pages.length + node.folders.reduce((sum, child) => sum + walk(child), 0);
    return walk(folder);
  }, [folder]);
  const Icon = open ? FolderOpen : FolderClosed;
  return (
    <li>
      <button type="button" className="obs-tree-item obs-tree-folder" style={indent(depth)} aria-expanded={open} onClick={() => props.onToggle(folder.path)}>
        <ChevronRight className={`size-3.5 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
        <Icon className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
        <span className="truncate">{folder.title}</span>
        <span className="obs-tree-count" aria-label={`페이지 ${count}개`}>
          {count}
        </span>
      </button>
      {open ? (
        <ul>
          {folder.pages
            .filter((page) => page.isIndex)
            .map((page) => (
              <PageItem key={page.path} page={page} depth={depth + 1} active={props.activePath === page.path} onOpen={props.onOpen} />
            ))}
          {folder.folders.map((child) => (
            <FolderItem key={child.path} folder={child} depth={depth + 1} props={props} />
          ))}
          {folder.pages
            .filter((page) => !page.isIndex)
            .map((page) => (
              <PageItem key={page.path} page={page} depth={depth + 1} active={props.activePath === page.path} onOpen={props.onOpen} />
            ))}
        </ul>
      ) : null}
    </li>
  );
}

export function FileExplorer(props: ExplorerProps) {
  if (!props.kb || props.kb.roots.length === 0) return <Empty>{props.emptyText}</Empty>;
  return (
    <ul className="obs-tree" aria-label="페이지 목록">
      {props.kb.roots.map((root) => (
        <FolderItem key={root.path} folder={root} depth={0} props={props} />
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* 찾기                                                                 */
/* ------------------------------------------------------------------ */

interface SearchHit {
  readonly page: KbPage;
  readonly lines: { no: number; text: string }[];
  readonly titleMatch: boolean;
}

function highlight(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const index = lower.indexOf(q.toLowerCase());
  if (index < 0) return text;
  const start = Math.max(0, index - 30);
  return (
    <>
      {start > 0 ? '…' : ''}
      {text.slice(start, index)}
      <mark>{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length, index + q.length + 60)}
    </>
  );
}

export function SearchPane({ kb, onOpen }: { kb: KbIndex | null; onOpen: (page: KbPage, line: number | null) => void }) {
  const [query, setQuery] = useState('');
  const hits = useMemo((): SearchHit[] => {
    const q = query.trim().toLowerCase();
    if (!kb || q.length < 1) return [];
    const result: SearchHit[] = [];
    for (const page of kb.pages) {
      const titleMatch = fuzzyIncludes(`${page.title} ${page.id} ${page.aliases.join(' ')}`, query);
      const lines: { no: number; text: string }[] = [];
      page.text.split(/\r?\n/).forEach((text, index) => {
        if (lines.length < 3 && text.toLowerCase().includes(q)) lines.push({ no: index + 1, text });
      });
      if (titleMatch || lines.length) result.push({ page, lines, titleMatch });
      if (result.length >= 60) break;
    }
    return result;
  }, [kb, query]);
  return (
    <div className="obs-search">
      <label htmlFor="obs-search-input" className="obs-field-label">
        모든 페이지에서 찾기
      </label>
      <input
        id="obs-search-input"
        type="search"
        className="obs-input"
        placeholder="낱말, id, 초성(ㄱㅊㅊ)"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <p className="obs-search-count" aria-live="polite">
        {query.trim() ? `${hits.length}쪽에서 찾음${hits.length >= 60 ? '(60쪽까지 보임)' : ''}` : '제목·별칭은 초성으로도 찾습니다.'}
      </p>
      <ul className="obs-search-results">
        {hits.map((hit) => (
          <li key={hit.page.path}>
            <button type="button" className="obs-search-page" onClick={() => onOpen(hit.page, null)}>
              {hit.page.title}
            </button>
            {hit.lines.length ? (
              <ul>
                {hit.lines.map((line) => (
                  <li key={line.no}>
                    <button type="button" className="obs-search-line" onClick={() => onOpen(hit.page, line.no)}>
                      <span className="obs-search-no">{line.no}</span> {highlight(line.text, query)}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 개요와 연결(오른쪽 사이드바)                                          */
/* ------------------------------------------------------------------ */

export function OutlinePane({ page, onLine }: { page: KbPage | null; onLine: (line: number) => void }) {
  if (!page) return <Empty>페이지를 열면 제목 목록이 보입니다.</Empty>;
  if (page.scan.headings.length === 0) return <Empty>이 페이지에는 제목이 없습니다.</Empty>;
  const min = Math.min(...page.scan.headings.map((heading) => heading.level));
  return (
    <ul className="obs-outline" aria-label="이 페이지의 제목">
      {page.scan.headings.map((heading) => (
        <li key={`${heading.line}`}>
          <button type="button" className="obs-outline-item" style={indent(heading.level - min)} onClick={() => onLine(heading.line)}>
            {heading.text}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function LinksPane({ page, kb, onOpen }: { page: KbPage | null; kb: KbIndex | null; onOpen: (page: KbPage, line: number | null) => void }) {
  if (!page || !kb) return <Empty>페이지를 열면 들어오는 링크와 나가는 링크가 보입니다.</Empty>;
  const backlinks = kb.backlinks.get(page.id) ?? [];
  const outgoing = page.scan.links;
  return (
    <div className="obs-links">
      <h3 className="obs-side-heading">들어오는 링크 {backlinks.length}</h3>
      {backlinks.length === 0 ? <Empty>이 페이지를 가리키는 페이지가 없습니다.</Empty> : null}
      <ul>
        {backlinks.map((backlink, index) => (
          <li key={`${backlink.from.path}-${backlink.link.line}-${index}`}>
            <button type="button" className="obs-link-row" onClick={() => onOpen(backlink.from, backlink.link.line)}>
              <span className="font-medium">{backlink.from.title}</span>
              <span className="obs-link-meta">
                {backlink.link.embed ? '삽입' : '링크'} · {backlink.link.line}줄
              </span>
            </button>
          </li>
        ))}
      </ul>
      <h3 className="obs-side-heading">나가는 링크 {outgoing.length}</h3>
      {outgoing.length === 0 ? <Empty>이 페이지에서 나가는 위키링크가 없습니다.</Empty> : null}
      <ul>
        {outgoing.map((link, index) => {
          const target = link.target ? kb.resolve(link.target) : page;
          const label = `${link.target || '(이 페이지)'}${link.anchor ? `#${link.anchor}` : ''}`;
          return (
            <li key={`${link.line}-${index}`}>
              {target ? (
                <button type="button" className="obs-link-row" onClick={() => onOpen(target, null)}>
                  <span className="font-medium">{target === page ? `이 페이지 #${link.anchor ?? ''}` : target.title}</span>
                  <span className="obs-link-meta">
                    {link.embed ? '삽입' : '링크'} · {label}
                  </span>
                </button>
              ) : (
                <p className="obs-link-row obs-link-missing">
                  <span className="font-medium">없는 페이지</span>
                  <span className="obs-link-meta">{label}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
