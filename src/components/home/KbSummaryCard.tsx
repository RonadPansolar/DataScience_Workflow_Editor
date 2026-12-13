import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { shortSha } from '../../app/format.ts';
import type { LibraryData } from '../../app/library-data.ts';
import { href } from '../../app/router.ts';
import type { KbPage } from '../../core/kb/kb-index.ts';
import { librarySiteUrl, STATUS_LABEL, summarizeKb, type KbStatus, type StatusCounts } from '../../core/kb/summary.ts';
import type { SourceBundle } from '../../core/source/types.ts';
import { Card, ExternalLink, StatusChip } from '../ui.tsx';

// 첫 화면의 "데이터베이스 구조 요약"(데이터베이스 편집기 설계 초안 5절의 1번 화면의 축소판).
// 숫자는 라이브러리 사이트와 같은 기준으로 셉니다(core/kb/summary.ts). 줄을 펼치면 페이지 목록이 나오고,
// 페이지를 누르면 데이터베이스 편집기에서 열립니다.

const TABS = [
  { id: 'status', label: '작성 현황' },
  { id: 'collections', label: '컬렉션' },
  { id: 'phases', label: '작업 단계' },
  { id: 'links', label: '연결과 문제' },
] as const;
type TabId = (typeof TABS)[number]['id'];

function statusLabel(status: string | null): string {
  return status && status in STATUS_LABEL ? STATUS_LABEL[status as KbStatus] : '상태 없음';
}

function PageList({ pages, showOrder = false }: { pages: readonly KbPage[]; showOrder?: boolean }) {
  if (pages.length === 0) return <p className="muted mt-2 text-sm">페이지가 없습니다.</p>;
  return (
    <ul className="kbs-pages">
      {pages.map((page) => (
        <li key={page.path}>
          <a className="btn-link" href={href(`/db?open=${encodeURIComponent(page.id)}`)}>
            {showOrder && page.order !== null ? `${page.order}. ` : ''}
            {page.title}
          </a>{' '}
          <span className="muted text-xs">
            {statusLabel(page.status)} · <span className="mono">{page.id}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Counts({ counts }: { counts: StatusCounts }) {
  const parts = [`공개 ${counts.published}`, `검수 중 ${counts.review}`, `작성 중 ${counts.draft}`];
  if (counts.deprecated > 0) parts.push(`폐기 예정 ${counts.deprecated}`);
  if (counts.none > 0) parts.push(`상태 없음 ${counts.none}`);
  return <span className="muted">{parts.join(' · ')}</span>;
}

export function KbSummaryCard({ data, bundle }: { data: LibraryData; bundle: SourceBundle }) {
  const summary = useMemo(() => summarizeKb(data.kb), [data]);
  const site = librarySiteUrl(bundle.repo);
  const [tab, setTab] = useState<TabId>('status');
  const baseId = useId();
  const boardTotal = summary.board.draft + summary.board.review + summary.board.published;

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = TABS.findIndex((candidate) => candidate.id === tab);
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    else return;
    event.preventDefault();
    const target = TABS[next]!;
    setTab(target.id);
    document.getElementById(`${baseId}-tab-${target.id}`)?.focus();
  };

  return (
    <Card
      title="데이터베이스 구조 요약"
      actions={
        <a className="btn btn-secondary" href={href('/db')}>
          데이터베이스 편집기 열기
        </a>
      }
    >
      <p className="text-sm" data-testid="kbs-headline">
        지식 베이스 <strong data-testid="kbs-total">{summary.total}</strong>쪽: 본문 <strong data-testid="kbs-body">{summary.body}</strong> · 개요{' '}
        <strong data-testid="kbs-hubs">{summary.hubs}</strong> · 템플릿 {summary.templates}개
        <span className="muted">
          {' '}
          · 기준 {bundle.ref ?? 'zip'}@{shortSha(bundle.commit)} · 열린 편집 묶음 없음
        </span>
      </p>
      <div className="kbs-tabs mt-3" role="tablist" aria-label="구조 요약 보기">
        {TABS.map((candidate) => (
          <button
            key={candidate.id}
            id={`${baseId}-tab-${candidate.id}`}
            type="button"
            role="tab"
            className="kbs-tab"
            aria-selected={tab === candidate.id}
            aria-controls={`${baseId}-panel-${candidate.id}`}
            tabIndex={tab === candidate.id ? 0 : -1}
            onClick={() => setTab(candidate.id)}
            onKeyDown={onTabKey}
          >
            {candidate.label}
          </button>
        ))}
      </div>
      <div id={`${baseId}-panel-${tab}`} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`} className="kbs-panel" data-testid={`kbs-panel-${tab}`}>
        {tab === 'status' ? (
          <>
            <p className="muted text-sm">
              개요와 폐기 예정 페이지를 뺀 본문 {boardTotal}쪽의 상태입니다. 사이트의 지식 베이스 첫 화면에 있는 "작성 현황" 보드와 같은 기준입니다.{' '}
              <ExternalLink href={`${site}kb/`}>사이트에서 확인</ExternalLink>
            </p>
            {boardTotal > 0 ? (
              <div className="kbs-bar mt-3" aria-hidden="true">
                <span className="kbs-seg kbs-seg-published" style={{ width: `${(summary.board.published / boardTotal) * 100}%` }} />
                <span className="kbs-seg kbs-seg-review" style={{ width: `${(summary.board.review / boardTotal) * 100}%` }} />
                <span className="kbs-seg kbs-seg-draft" style={{ width: `${(summary.board.draft / boardTotal) * 100}%` }} />
              </div>
            ) : null}
            {(['draft', 'review', 'published'] as const).map((status) => (
              <details key={status} className="kbs-row" data-testid={`kbs-status-${status}`}>
                <summary>
                  <span className={`kbs-swatch kbs-seg-${status}`} aria-hidden="true" />
                  {STATUS_LABEL[status]} <strong>{summary.board[status]}</strong>개
                </summary>
                <PageList pages={summary.boardPages[status]} />
              </details>
            ))}
            {summary.deprecated.length > 0 ? (
              <details className="kbs-row">
                <summary>
                  폐기 예정 <strong>{summary.deprecated.length}</strong>개 <span className="muted">(보드에 나오지 않음)</span>
                </summary>
                <PageList pages={summary.deprecated} />
              </details>
            ) : null}
            {summary.unknownStatus.length > 0 ? (
              <details className="kbs-row">
                <summary>
                  <StatusChip tone="warn">상태를 읽지 못함 {summary.unknownStatus.length}개</StatusChip>
                </summary>
                <PageList pages={summary.unknownStatus} />
              </details>
            ) : null}
          </>
        ) : null}
        {tab === 'collections' ? (
          <>
            <p className="muted text-sm">
              유형(<code>type</code>)별 페이지 수입니다. "사이트 목록"은 각 컬렉션 개요 페이지의 목록에 보이는 수이고, 작업 단계 목록만 작성 중 페이지도
              보입니다.
            </p>
            {summary.collections.map((collection) => (
              <details key={collection.type} className="kbs-row" data-testid={`kbs-collection-${collection.type}`}>
                <summary>
                  {collection.title} <strong>{collection.total}</strong>쪽 <Counts counts={collection.byStatus} />
                  <span className="muted"> · 사이트 목록 {collection.listed}</span>
                </summary>
                <p className="mt-2 text-sm">
                  <ExternalLink href={`${site}${collection.sitePath}`}>사이트의 {collection.title} 목록</ExternalLink>
                </p>
                <PageList pages={collection.pages} />
              </details>
            ))}
          </>
        ) : null}
        {tab === 'phases' ? (
          <>
            <p className="muted text-sm">
              작업 단계 페이지를 CRISP-DM 단계별로 센 수입니다. 사이트 작업 단계 목록의 단계별 묶음 수, 로드맵의 단계별 작업 수와 같아야 합니다.{' '}
              <ExternalLink href={`${site}kb/steps/`}>사이트에서 확인</ExternalLink>
            </p>
            {summary.phases.map((phase, index) => (
              <details key={phase.phase} className="kbs-row" data-testid={`kbs-phase-${phase.phase}`}>
                <summary>
                  <span className="kbs-swatch" style={{ background: phase.color }} aria-hidden="true" />
                  {index + 1}. {phase.title} <strong>{phase.total}</strong>개 <Counts counts={phase.byStatus} />
                </summary>
                <PageList pages={phase.pages} showOrder />
              </details>
            ))}
          </>
        ) : null}
        {tab === 'links' ? (
          <>
            <p className="muted text-sm">
              페이지끼리 잇는 연결과 읽지 못한 것입니다. 사이트에는 숫자로 나오지 않고, 저장소 검사(<code>pnpm index</code>)가 같은 것을 오류나 경고로 봅니다.
            </p>
            <dl className="kv mt-2" data-testid="kbs-links">
              <dt>관계 속성</dt>
              <dd>
                {summary.links.relations}개
                {summary.links.relationsMissing > 0 ? (
                  <>
                    {' '}
                    <StatusChip tone="error">대상 없음 {summary.links.relationsMissing}</StatusChip>
                  </>
                ) : null}
                <span className="muted"> (theories, code, prerequisites, steps, theory)</span>
              </dd>
              <dt>본문 페이지 링크</dt>
              <dd>{summary.links.links}곳</dd>
              <dt>삽입 인용</dt>
              <dd>{summary.links.embeds}곳</dd>
              <dt>대상을 찾지 못한 링크·삽입</dt>
              <dd>{summary.links.unresolved === 0 ? <StatusChip tone="ok">0곳</StatusChip> : <StatusChip tone="error">{summary.links.unresolved}곳</StatusChip>}</dd>
              <dt>속성 블록을 읽지 못한 페이지</dt>
              <dd>
                {summary.links.frontMatterErrors === 0 ? (
                  <StatusChip tone="ok">0쪽</StatusChip>
                ) : (
                  <StatusChip tone="error">{summary.links.frontMatterErrors}쪽</StatusChip>
                )}
              </dd>
              <dt>유형을 모르는 본문 페이지</dt>
              <dd>{summary.links.untyped === 0 ? <StatusChip tone="ok">0쪽</StatusChip> : <StatusChip tone="warn">{summary.links.untyped}쪽</StatusChip>}</dd>
            </dl>
          </>
        ) : null}
      </div>
      {summary.unknownStatus.length > 0 && tab !== 'status' ? (
        <p className="mt-2 text-sm">
          <StatusChip tone="warn">상태를 읽지 못한 페이지 {summary.unknownStatus.length}개</StatusChip>
        </p>
      ) : null}
    </Card>
  );
}
