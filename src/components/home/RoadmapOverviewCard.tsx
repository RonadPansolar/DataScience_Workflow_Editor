import { useMemo, type CSSProperties } from 'react';
import type { LibraryData } from '../../app/library-data.ts';
import { href } from '../../app/router.ts';
import { useAppState } from '../../app/store.ts';
import { roadmapOverview, type OverviewLink, type OverviewPhase } from '../../core/roadmap/overview.ts';
import { PHASE_INFO, PHASES, ROADMAP_PATH } from '../../core/roadmap/schema.ts';
import { Card, StatusChip } from '../ui.tsx';

// 첫 화면의 "로드맵 개요"(로드맵 편집기 정책안 14.4). 19.6의 단계 블록 수준으로 그립니다.

/** 단계 상자 사이 굵은 선: 앞 단계로 돌아가는 연결을 상자 아래 곡선으로 그립니다(꾸밈, 같은 내용은 글로도 보임). */
function BackArcs({ links }: { links: readonly OverviewLink[] }) {
  const arcs = links.filter((link) => link.direction === 'back' || PHASES.indexOf(link.to) - PHASES.indexOf(link.from) > 1);
  if (arcs.length === 0) return null;
  // 단계 상자 폭 260, 간격 60(라이브러리 LAYOUT)으로 6단계 전체 폭 1860에 맞춥니다.
  const center = (phase: (typeof PHASES)[number]) => PHASES.indexOf(phase) * 320 + 130;
  const arrivals = new Map<string, number>();
  const paths = arcs.map((link, index) => {
    const span = Math.abs(PHASES.indexOf(link.to) - PHASES.indexOf(link.from));
    const depth = 22 + span * 16;
    const arriving = arrivals.get(link.to) ?? 0;
    arrivals.set(link.to, arriving + 1);
    const x1 = center(link.from) + 34;
    const x2 = center(link.to) - 34 + arriving * 22;
    return { key: `${link.from}-${link.to}-${index}`, d: `M ${x1} 2 C ${x1} ${depth}, ${x2} ${depth}, ${x2} 10`, dashed: link.feedback || link.direction === 'back' };
  });
  const height = Math.max(...arcs.map((link) => 22 + Math.abs(PHASES.indexOf(link.to) - PHASES.indexOf(link.from)) * 16)) + 8;
  return (
    <svg className="rmo-arcs" viewBox={`0 0 1860 ${height}`} aria-hidden="true" focusable="false">
      <defs>
        <marker id="rmo-arrow-up" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
        </marker>
      </defs>
      {paths.map((path) => (
        <path
          key={path.key}
          d={path.d}
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          strokeDasharray={path.dashed ? '16 12' : undefined}
          markerEnd="url(#rmo-arrow-up)"
        />
      ))}
    </svg>
  );
}

function PhaseBlock({ phase, next }: { phase: OverviewPhase; next: boolean }) {
  const style = { '--phase': phase.color } as CSSProperties;
  return (
    <li className="rmo-cell">
      <a className="rmo-block" href={href(`/roadmap?focus=${encodeURIComponent(phase.id)}`)} style={style} data-testid={`overview-phase-${phase.phase}`}>
        <span className="rmo-head">
          <span className="rmo-index" aria-hidden="true">
            {phase.order}
          </span>
          <span className="rmo-title">
            <span className="sr-only">{phase.order}단계 </span>
            {phase.title}
          </span>
        </span>
        <span className="rmo-line">
          <span className="sr-only">, </span>작업 {phase.tasks}
          {phase.decisions > 0 ? (
            <>
              <span aria-hidden="true"> · </span>
              <span className="sr-only">, </span>판단 {phase.decisions}
            </>
          ) : null}
        </span>
        {phase.draftTasks > 0 ? (
          <span className="rmo-line">
            <span className="sr-only">, </span>작성 중 페이지 {phase.draftTasks}
          </span>
        ) : null}
        {phase.problems > 0 ? (
          <span className="rmo-problem" data-testid={`overview-problems-${phase.phase}`}>
            <span className="sr-only">, </span>
            <span aria-hidden="true">⊗ </span>문제 {phase.problems}
          </span>
        ) : null}
        <span className="sr-only">, 로드맵 편집기에서 이 단계로 가기</span>
        {phase.dots.map((dot) => (
          <span key={dot.id} className="rmo-dot" style={{ left: `${dot.x * 100}%`, top: `${dot.y * 100}%` }} aria-hidden="true" />
        ))}
        {next ? <span className="rmo-arrow" aria-hidden="true" /> : null}
      </a>
    </li>
  );
}

export function RoadmapOverviewCard({ data }: { data: LibraryData }) {
  const roadmap = data.roadmap;
  const state = useAppState();
  const editing = state.bundles.find((bundle) => bundle.id === state.activeBundleId && bundle.status !== 'merged' && state.drafts.some((draft) => draft.bundleId === bundle.id && draft.path === ROADMAP_PATH));
  const overview = useMemo(() => (roadmap ? roadmapOverview(roadmap.view, roadmap.problems) : null), [roadmap]);
  if (!overview) {
    return (
      <Card title="로드맵 개요">
        <p data-testid="overview-error">
          <StatusChip tone="error">읽지 못함</StatusChip> {data.roadmapError ?? '로드맵 파일(content/roadmap/crisp-dm.json)이 없습니다.'}
        </p>
        <p className="muted mt-1 text-sm">저장소의 로드맵 파일을 고친 뒤 라이브러리를 다시 불러오세요.</p>
      </Card>
    );
  }
  const forward = new Set(overview.links.filter((link) => link.direction === 'forward').map((link) => `${link.from}>${link.to}`));
  const back = overview.links.filter((link) => link.direction === 'back');
  const problemTotal = overview.errors + overview.warnings;
  return (
    <Card title="로드맵 개요">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-testid="overview-meta">
        <StatusChip tone="plain">판 v{overview.version}</StatusChip>
        {problemTotal === 0 ? (
          <StatusChip tone="ok">문제 없음</StatusChip>
        ) : (
          <StatusChip tone={overview.errors > 0 ? 'error' : 'warn'}>
            문제 {problemTotal}(오류 {overview.errors} · 경고 {overview.warnings})
          </StatusChip>
        )}
        {editing ? <StatusChip tone="info">고치는 중: {editing.name}</StatusChip> : null}
        <span className="muted">
          노드 {overview.nodes} · 엣지 {overview.edges} · 최종 산출물 {overview.deliverables}
        </span>
      </div>
      <ol className="rmo-row" aria-label={`${overview.title}의 단계`}>
        {overview.phases.map((phase, index) => {
          const nextPhase = overview.phases[index + 1];
          return <PhaseBlock key={phase.id} phase={phase} next={Boolean(nextPhase && forward.has(`${phase.phase}>${nextPhase.phase}`))} />;
        })}
      </ol>
      <BackArcs links={overview.links} />
      {back.length > 0 ? (
        <p className="sr-only" data-testid="overview-back">
          되돌아가는 연결 {back.length}개:{' '}
          {back.map((link, index) => (
            <span key={`${link.from}-${link.to}`}>
              {index > 0 ? ', ' : ''}
              {PHASE_INFO[link.from].title} → {PHASE_INFO[link.to].title}
            </span>
          ))}
        </p>
      ) : null}
      <p className="muted mt-2 text-xs">
        단계를 누르면 로드맵 편집기의 그 자리로 갑니다.{problemTotal > 0 ? ' 빨간 점은 문제가 있는 노드의 자리입니다.' : ''}
      </p>
    </Card>
  );
}
