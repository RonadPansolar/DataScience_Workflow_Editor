import { Calendar, CheckSquare, Hash, List, Type } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { propertyText } from '../../core/kb/front-matter.ts';
import type { KbIndex, KbPage } from '../../core/kb/kb-index.ts';
import { parseWikiTarget } from '../../core/kb/scan.ts';

// 노트 보기: Obsidian처럼 맨 위에 제목, 그 아래 속성, 그 아래 본문입니다.
// 읽기 보기의 본문은 빠른 미리보기(PreviewFrame)이고, "저장소 원문 보이기"를 켜면 이 파일의 NoteView가
// 저장소 원문(MDX)을 읽기 전용으로 보여 주며 제목·코드·인용·표 줄에 모양만 입힙니다.

type LineKind = 'blank' | 'heading' | 'fence' | 'code' | 'math' | 'quote' | 'callout' | 'list' | 'table' | 'jsx' | 'hr' | 'text';

interface Line {
  readonly no: number;
  readonly text: string;
  readonly kind: LineKind;
  readonly level?: number;
}

export function classifyLines(body: string, firstLine: number): Line[] {
  const lines: Line[] = [];
  let fence: { char: string; length: number } | null = null;
  let math = false;
  body.split(/\r?\n/).forEach((text, index) => {
    const no = firstLine + index;
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(text);
    if (fence) {
      if (fenceMatch && fenceMatch[1]![0] === fence.char && fenceMatch[1]!.length >= fence.length && text.slice(fenceMatch[0].length).trim() === '') {
        fence = null;
        lines.push({ no, text, kind: 'fence' });
      } else {
        lines.push({ no, text, kind: 'code' });
      }
      return;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
      lines.push({ no, text, kind: 'fence' });
      return;
    }
    const trimmed = text.trim();
    if (trimmed === '$$') {
      math = !math;
      lines.push({ no, text, kind: 'math' });
      return;
    }
    if (math) {
      lines.push({ no, text, kind: 'math' });
      return;
    }
    if (trimmed === '') lines.push({ no, text, kind: 'blank' });
    else if (/^ {0,3}#{1,6}\s/.test(text)) lines.push({ no, text, kind: 'heading', level: /^ {0,3}(#{1,6})/.exec(text)![1]!.length });
    else if (/^ {0,3}>\s?\[!/.test(text)) lines.push({ no, text, kind: 'callout' });
    else if (/^ {0,3}>/.test(text)) lines.push({ no, text, kind: 'quote' });
    else if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(text)) lines.push({ no, text, kind: 'hr' });
    else if (/^\s*([-*+]|\d+[.)])\s/.test(text)) lines.push({ no, text, kind: 'list' });
    else if (/^\s*\|/.test(text)) lines.push({ no, text, kind: 'table' });
    else if (/^\s*(<\/?[A-Za-z]|\{\/\*)/.test(text)) lines.push({ no, text, kind: 'jsx' });
    else lines.push({ no, text, kind: 'text' });
  });
  return lines;
}

function InlineText({ text, kb, onOpen }: { text: string; kb: KbIndex; onOpen: (page: KbPage) => void }) {
  const parts: ReactNode[] = [];
  const pattern = /(!?\[\[[^\]\n]+?\]\])|(`[^`\n]+`)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(text.slice(last, index));
    if (match[1]) {
      const raw = match[1];
      const parsed = parseWikiTarget(raw.replace(/^!?\[\[/, '').replace(/\]\]$/, ''));
      const target = parsed.target ? kb.resolve(parsed.target) : null;
      parts.push(
        target ? (
          <button key={index} type="button" className="obs-wikilink" title={`${target.title}(${target.id}) 열기`} onClick={() => onOpen(target)}>
            {raw}
          </button>
        ) : (
          <span key={index} className="obs-wikilink obs-wikilink-missing" title={parsed.target ? `없는 페이지: ${parsed.target}` : '같은 페이지 안 링크'}>
            {raw}
          </span>
        ),
      );
    } else if (match[2]) {
      parts.push(
        <code key={index} className="obs-inline-code">
          {match[2]}
        </code>,
      );
    }
    last = index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

function valueIcon(value: unknown) {
  if (Array.isArray(value)) return List;
  if (typeof value === 'number') return Hash;
  if (typeof value === 'boolean') return CheckSquare;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return Calendar;
  return Type;
}

function PropertyValue({ value, kb, onOpen }: { value: unknown; kb: KbIndex; onOpen: (page: KbPage) => void }) {
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="obs-prop-empty">비어 있음</span>;
    return (
      <span className="obs-prop-pills">
        {value.map((item, index) => {
          // 출처처럼 객체가 든 목록은 제목(과 https 주소면 링크)으로 보입니다.
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const record = item as Record<string, unknown>;
            const title = typeof record.title === 'string' ? record.title : propertyText(item);
            const url = typeof record.url === 'string' && record.url.startsWith('https://') ? record.url : null;
            return url ? (
              <a key={index} className="obs-pill obs-pill-link" href={url} target="_blank" rel="noopener noreferrer" title={url}>
                {title}
                <span className="sr-only">(새 탭에서 열림)</span>
              </a>
            ) : (
              <span key={index} className="obs-pill">
                {title}
              </span>
            );
          }
          const text = propertyText(item);
          const page = typeof item === 'string' ? kb.byId.get(item) : undefined;
          return page ? (
            <button key={index} type="button" className="obs-pill obs-pill-link" onClick={() => onOpen(page)} title={`${page.title} 열기`}>
              {text}
            </button>
          ) : (
            <span key={index} className="obs-pill">
              {text}
            </span>
          );
        })}
      </span>
    );
  }
  if (typeof value === 'boolean') return <span>{value ? '예' : '아니오'}</span>;
  if (value === null || value === undefined || value === '') return <span className="obs-prop-empty">비어 있음</span>;
  return <span>{propertyText(value)}</span>;
}

interface NoteViewProps {
  readonly page: KbPage;
  readonly kb: KbIndex;
  readonly onOpen: (page: KbPage, newTab?: boolean) => void;
  /** 이 줄로 옮겨 보이기(개요·찾기에서 누름) */
  readonly scrollTo: { line: number; nonce: number } | null;
}

/** 노트 머리: 제목과 속성(읽기 보기의 미리보기 위, Obsidian처럼 속성을 늘 보임 — 정책 3.4) */
export function NoteHeader({ page, kb, onOpen }: { page: KbPage; kb: KbIndex; onOpen: (page: KbPage, newTab?: boolean) => void }) {
  const entries = page.data ? Object.entries(page.data) : [];
  return (
    <>
      <h2 className="obs-inline-title">{page.title}</h2>
      <section aria-label="속성" className="obs-props">
        <p className="obs-props-heading">속성</p>
        {page.frontMatterError ? <p className="obs-error">{page.frontMatterError}</p> : null}
        {entries.length === 0 && !page.frontMatterError ? <p className="obs-prop-empty">속성이 없습니다.</p> : null}
        <dl className="obs-props-list">
          {entries.map(([key, value]) => {
            const Icon = valueIcon(value);
            return (
              <Fragment key={key}>
                <dt className="obs-prop-key">
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  {key}
                </dt>
                <dd className="obs-prop-value">
                  <PropertyValue value={value} kb={kb} onOpen={(target) => onOpen(target)} />
                </dd>
              </Fragment>
            );
          })}
        </dl>
      </section>
    </>
  );
}

export function NoteView({ page, kb, onOpen, scrollTo }: NoteViewProps) {
  const lines = useMemo(() => classifyLines(page.body, page.bodyLine), [page]);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!scrollTo) return;
    const element = containerRef.current?.querySelector<HTMLElement>(`[data-line="${scrollTo.line}"]`);
    if (!element) return;
    element.scrollIntoView({ block: 'center' });
    element.classList.remove('obs-line-flash');
    void element.offsetWidth;
    element.classList.add('obs-line-flash');
  }, [scrollTo]);

  return (
    <div ref={containerRef} className="obs-note">
      <NoteHeader page={page} kb={kb} onOpen={onOpen} />
      <div className="obs-source" aria-label="본문 원문(읽기 전용)" role="group">
        {lines.map((line) => (
          <div key={line.no} data-line={line.no} className={`obs-line obs-line-${line.kind} ${line.level ? `obs-line-h${line.level}` : ''}`}>
            {line.kind === 'code' || line.kind === 'fence' || line.kind === 'math' ? (
              line.text || ' '
            ) : line.kind === 'blank' ? (
              ' '
            ) : (
              <InlineText text={line.text} kb={kb} onOpen={(target) => onOpen(target)} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
