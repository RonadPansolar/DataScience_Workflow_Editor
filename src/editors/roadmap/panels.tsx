import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, CircleAlert, CircleHelp, ExternalLink, Info, Lock, TriangleAlert, X } from 'lucide-react';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { RoadmapProblem } from '../../core/roadmap/checks.ts';
import type { RoadmapView, ViewEdge, ViewNode } from '../../core/roadmap/view.ts';
import { formatKeys, fuzzyIncludes } from '../shared/keys.ts';
import { Fold } from '../shared/Fold.tsx';
import { PanelTabs } from '../shared/PanelTabs.tsx';
import { levelLabel, nodeTypeLabel, statusLabel } from './Canvas.tsx';
import { ACTION_TOOLS, TOOLS, type ToolDef } from './tools.ts';

const EDGE_TYPE_LABEL: Record<ViewEdge['type'], string> = { sequence: '진행', branch: '갈래', feedback: '되돌아가기' };
const SIDE_LABEL: Record<string, string> = { top: '위', right: '오른쪽', bottom: '아래', left: '왼쪽' };

function Empty({ children }: { children: ReactNode }) {
  return <p className="ps-empty">{children}</p>;
}

/** 패널 머리의 접기 단추(정책안 14.6) */
function ClosePanel({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <button type="button" className="ps-icon-button ps-panel-close" aria-label={`${label} 접기`} title={`${label} 접기`} onClick={onClose}>
      <X className="size-3.5" aria-hidden="true" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* 왼쪽 패널: 개요, 변경, 찾기                                            */
/* ------------------------------------------------------------------ */

interface LeftPanelProps {
  readonly view: RoadmapView | null;
  readonly selection: ReadonlySet<string>;
  readonly onPick: (id: string) => void;
  readonly tab: string;
  readonly onTab: (tab: string) => void;
  /** "분류 체계" 탭(14.5) */
  readonly taxonomy: ReactNode;
  readonly onClose: () => void;
}

function NodeLink({ node, selected, onPick, prefix, note }: { node: ViewNode; selected: boolean; onPick: (id: string) => void; prefix?: string; note?: string }) {
  return (
    <button type="button" className="ps-tree-item" aria-current={selected ? 'true' : undefined} onClick={() => onPick(node.id)}>
      <span className={`ps-tree-dot ps-tree-dot-${node.type}`} style={{ '--phase': node.color } as CSSProperties} aria-hidden="true" />
      <span className="truncate">
        {prefix}
        {node.title}
      </span>
      {note ? <span className="ps-tree-note">{note}</span> : null}
      {node.type === 'task' && node.status === 'draft' ? (
        <span className="ps-tree-draft" title="작성 중">
          <span className="sr-only">작성 중</span>
        </span>
      ) : null}
    </button>
  );
}

export function LeftPanel({ view, selection, onPick, tab, onTab, taxonomy, onClose }: LeftPanelProps) {
  const [query, setQuery] = useState('');
  // 단계는 접어 두고, 고른 노드가 든 단계만 저절로 폅니다. 직접 접고 편 것이 먼저입니다.
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map());
  const phases = useMemo(() => (view?.nodes ?? []).filter((node) => node.type === 'phase').sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), [view]);
  const results = useMemo(() => {
    if (!view || !query.trim()) return [];
    return view.nodes.filter((node) => fuzzyIncludes(`${node.title} ${node.id} ${node.description} ${node.crispTask ?? ''}`, query));
  }, [view, query]);

  const isOpen = (phase: ViewNode) => opened.get(phase.id) ?? (view?.nodes.some((node) => selection.has(node.id) && (node.id === phase.id || node.parent === phase.id)) ?? false);
  const allOpen = phases.length > 0 && phases.every(isOpen);
  const drafts = view?.nodes.some((node) => node.type === 'task' && node.status === 'draft') ?? false;
  const outline = view ? (
    <>
      <div className="ps-outline-head">
        <button type="button" className="ps-button ps-button-sm" onClick={() => setOpened(new Map(phases.map((phase) => [phase.id, !allOpen])))}>
          {allOpen ? <ChevronsDownUp className="size-3.5" aria-hidden="true" /> : <ChevronsUpDown className="size-3.5" aria-hidden="true" />}
          {allOpen ? '모두 접기' : '모두 펼치기'}
        </button>
        {drafts ? (
          <span className="ps-note" aria-hidden="true">
            <span className="ps-tree-draft" /> 작성 중
          </span>
        ) : null}
      </div>
      <ul className="ps-tree" aria-label="로드맵 개요">
        {phases.map((phase) => {
          const kids = view.nodes.filter((node) => node.parent === phase.id).sort((a, b) => a.y - b.y);
          const open = isOpen(phase);
          return (
            <li key={phase.id}>
              <div className="ps-tree-row">
                <button type="button" className="ps-tree-toggle" aria-expanded={open} aria-label={`${phase.title} ${open ? '접기' : '펼치기'}`} onClick={() => setOpened(new Map(opened).set(phase.id, !open))}>
                  {open ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />}
                </button>
                <NodeLink node={phase} selected={selection.has(phase.id)} onPick={onPick} prefix={`${phase.order}. `} {...(open ? {} : { note: `${kids.length}개` })} />
              </div>
              {open ? (
                <ul className="ps-tree-children">
                  {kids.map((node) => (
                    <li key={node.id}>
                      <NodeLink node={node} selected={selection.has(node.id)} onPick={onPick} prefix={node.type === 'task' ? `${node.order ?? '–'} · ` : ''} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
        {view.nodes.some((node) => node.type === 'deliverable') ? (
          <li>
            <p className="ps-tree-group">최종 산출물</p>
            <ul className="ps-tree-children">
              {view.nodes
                .filter((node) => node.type === 'deliverable')
                .map((node) => (
                  <li key={node.id}>
                    <NodeLink node={node} selected={selection.has(node.id)} onPick={onPick} />
                  </li>
                ))}
            </ul>
          </li>
        ) : null}
      </ul>
    </>
  ) : (
    <Empty>로드맵을 불러오면 단계와 작업이 여기에 나무 모양으로 보입니다.</Empty>
  );

  const find = (
    <div className="ps-find">
      <label className="ps-field-label" htmlFor="rm-find">
        노드 찾기
      </label>
      <input
        id="rm-find"
        type="search"
        className="ps-input"
        placeholder="제목, id, 초성(ㄷㅇㅌ)"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && results[0]) onPick(results[0].id);
        }}
      />
      <p className="ps-find-count" aria-live="polite">
        {query.trim() ? `${results.length}개 찾음` : '찾을 글자를 쓰면 바로 거릅니다.'}
      </p>
      <ul className="ps-tree">
        {results.map((node) => (
          <li key={node.id}>
            <NodeLink node={node} selected={selection.has(node.id)} onPick={onPick} prefix={`${nodeTypeLabel(node)} · `} />
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <PanelTabs
      label="왼쪽 패널"
      active={tab}
      onChange={onTab}
      className="ps-panel-body"
      tabListClassName="ps-tabs"
      tabClassName="ps-tab"
      panelClassName="ps-tabpanel"
      tabs={[
        { id: 'outline', label: '개요', content: outline },
        { id: 'taxonomy', label: '분류 체계', content: taxonomy },
        { id: 'find', label: '찾기', content: find },
      ]}
      trailing={<ClosePanel label="왼쪽 패널" onClose={onClose} />}
    />
  );
}

/* ------------------------------------------------------------------ */
/* 오른쪽 패널: 속성, 슬롯, 도움말                                        */
/* ------------------------------------------------------------------ */

interface RightPanelProps {
  readonly view: RoadmapView | null;
  readonly selection: ReadonlySet<string>;
  readonly problems: readonly RoadmapProblem[];
  readonly tool: ToolDef;
  readonly tab: string;
  readonly onTab: (tab: string) => void;
  readonly onPick: (id: string) => void;
  readonly onOpenInDb: (id: string) => void;
  readonly onShortcuts: () => void;
  readonly onPalette: () => void;
  /** 고칠 수 있을 때의 입력란(15.10). 없으면 읽기 전용 안내 */
  readonly editor?: ReactNode;
  readonly readOnlyReason?: string | null;
  /** 분류 체계에서 고른 방법·방법군의 폼. 있으면 "속성" 탭에 이것을 보입니다(14.5) */
  readonly taxonomyForm?: ReactNode;
  /** 작업 노드의 슬롯(15.11) */
  readonly slotPanel?: ReactNode;
  /** 연 레시피의 요약(14.5). 있으면 첫 탭이고, 속성 탭은 고른 것이 있을 때만 보입니다 */
  readonly recipePanel?: ReactNode;
  /** 더 보일 탭(작업자 제안 등) */
  readonly extraTabs?: readonly { readonly id: string; readonly label: string; readonly content: ReactNode }[];
  readonly onClose: () => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** 고른 노드: 제목과 상태 → 고칠 값 → 문제 → 접어 둔 것(엣지, 자세한 정보) */
function NodeProps({ node, view, problems, onPick, onOpenInDb, editor }: { node: ViewNode; view: RoadmapView; problems: readonly RoadmapProblem[]; onPick: (id: string) => void; onOpenInDb: (id: string) => void; editor: ReactNode }) {
  const parent = node.parent ? view.nodes.find((candidate) => candidate.id === node.parent) : null;
  const out = view.edges.filter((edge) => edge.from === node.id);
  const incoming = view.edges.filter((edge) => edge.to === node.id);
  const titleOf = (id: string) => view.nodes.find((candidate) => candidate.id === id)?.title ?? id;
  const relX = parent ? node.x - parent.x : node.x;
  const relY = parent ? node.y - parent.y : node.y;
  const mine = problems.filter((problem) => problem.target === node.id);
  const status = node.type === 'task' ? statusLabel(node.status) : null;
  return (
    <div className="ps-props">
      <p className="ps-props-kind">
        {nodeTypeLabel(node)}
        {parent ? ` · ${parent.title}` : ''}
        {status ? ` · ${status}` : ''}
      </p>
      <h3 className="ps-props-title">{node.title}</h3>
      {node.description && node.type === 'task' ? <p className="ps-props-desc">{node.description}</p> : null}
      {node.page ? (
        <button type="button" className="ps-button mb-3" onClick={() => onOpenInDb(node.id)}>
          <ExternalLink className="size-3.5" aria-hidden="true" /> 제목·설명·본문 고치기
        </button>
      ) : null}
      {editor}
      {mine.length ? (
        <>
          <h4 className="ps-subhead">이 노드의 문제</h4>
          <ul className="ps-list mb-3">
            {mine.map((problem, index) => (
              <li key={index} className={problem.level === 'error' ? 'ps-error-text' : ''}>
                {problem.message.replace(/^\[[A-Z]+-\d+\]\s*/, '').replace(`${node.id} `, '')}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Fold id="node-edges" title="이어진 엣지" note={`${out.length + incoming.length}개`}>
        <ul className="ps-list">
          {out.map((edge) => (
            <li key={edge.id}>
              <button type="button" className="ps-link" onClick={() => onPick(edge.to)}>
                나감 · {EDGE_TYPE_LABEL[edge.type]}
                {edge.label ? `(${edge.label})` : ''} → {titleOf(edge.to)}
              </button>
            </li>
          ))}
          {incoming.map((edge) => (
            <li key={edge.id}>
              <button type="button" className="ps-link" onClick={() => onPick(edge.from)}>
                들어옴 · {EDGE_TYPE_LABEL[edge.type]}
                {edge.label ? `(${edge.label})` : ''} ← {titleOf(edge.from)}
              </button>
            </li>
          ))}
        </ul>
      </Fold>
      <Fold id="node-details" title="자세한 정보">
        <dl className="ps-kv">
          <Field label="id">
            <code>{node.id}</code>
          </Field>
          {node.description && node.type !== 'task' ? <Field label="설명">{node.description}</Field> : null}
          {node.type === 'task' ? (
            <>
              {node.level ? <Field label="난이도">{levelLabel(node.level)}</Field> : null}
              {editor ? null : (
                <>
                  <Field label="순서">{node.order ?? '없음'}번째</Field>
                  <Field label="선택 작업">{node.optional ? '예' : '아니오'}</Field>
                </>
              )}
              {node.crispTask ? <Field label="CRISP-DM 작업">{node.crispTask}</Field> : null}
              {node.outputs.length ? <Field label="산출물">{node.outputs.join(', ')}</Field> : null}
            </>
          ) : null}
{editor ? null : (<>
          <Field label="위치">
            x {relX}, y {relY}
            <span className="ps-note"> · {parent ? '단계 상자 안, ' : ''}{node.placed ? 'JSON에 적은 좌표' : '기본 배치'}</span>
          </Field>
          <Field label="크기">
            {node.width} × {node.height}
          </Field>
</>)}
          {node.page ? (
            <Field label="짝 페이지">
              <code className="break-all">{node.page.path}</code>
            </Field>
          ) : null}
        </dl>
      </Fold>
    </div>
  );
}

function EdgeProps({ edge, view, onPick, editor }: { edge: ViewEdge; view: RoadmapView; onPick: (id: string) => void; editor: ReactNode }) {
  const titleOf = (id: string) => view.nodes.find((candidate) => candidate.id === id)?.title ?? id;
  return (
    <div className="ps-props">
      <p className="ps-props-kind">엣지 · {EDGE_TYPE_LABEL[edge.type]}</p>
      <h3 className="ps-props-title">
        <button type="button" className="ps-link" onClick={() => onPick(edge.from)}>
          {titleOf(edge.from)}
        </button>{' '}
        →{' '}
        <button type="button" className="ps-link" onClick={() => onPick(edge.to)}>
          {titleOf(edge.to)}
        </button>
      </h3>
      {editor}
      <Fold id="edge-details" title="자세한 정보">
        <dl className="ps-kv">
          <Field label="id">
            <code>{edge.id}</code>
          </Field>
          {editor ? null : (
            <>
              <Field label="라벨">{edge.label ?? '없음'}</Field>
              <Field label="방향">
                {SIDE_LABEL[edge.fromSide]} → {SIDE_LABEL[edge.toSide]}
              </Field>
            </>
          )}
        </dl>
      </Fold>
    </div>
  );
}

const CONTEXT_HELP: Record<ViewNode['type'], string> = {
  phase: '단계 노드는 여섯 개로 고정이고(구조 잠금) 더하거나 지울 수 없습니다. 설명과 상자 크기만 고칩니다.',
  task: '작업 노드의 제목·설명·순서·산출물은 같은 id의 작업 단계 페이지 속성입니다. 데이터베이스 편집기에서 고칩니다.',
  decision: '판단 노드에서는 라벨 붙은 갈래(branch) 엣지가 2개 이상 나가야 합니다. 라벨은 15자 안으로 씁니다.',
  deliverable: '최종 산출물은 배포 단계 아래에 놓입니다. 배포 단계에서 진행 엣지로 이어집니다.',
};

export function RightPanel(props: RightPanelProps) {
  const { view, selection } = props;
  const ids = [...selection];
  const node = view && ids.length === 1 ? view.nodes.find((candidate) => candidate.id === ids[0]) : undefined;
  const edge = view && ids.length === 1 ? view.edges.find((candidate) => candidate.id === ids[0]) : undefined;

  let properties: ReactNode;
  if (!view) properties = <Empty>로드맵을 불러오면 고른 노드나 엣지의 속성이 여기에 보입니다.</Empty>;
  else if (node) properties = <NodeProps node={node} view={view} problems={props.problems} onPick={props.onPick} onOpenInDb={props.onOpenInDb} editor={props.editor ?? null} />;
  else if (edge) properties = <EdgeProps edge={edge} view={view} onPick={props.onPick} editor={props.editor ?? null} />;
  else if (ids.length > 1) properties = props.editor ?? <Empty>{ids.length}개를 골랐습니다. 편집 묶음을 열면 공통 필드(선택 작업, 기본 배치로)를 한꺼번에 고칩니다.</Empty>;
  else properties = <Empty>캔버스나 개요에서 고칠 것을 고르세요. 여럿을 고르려면 Shift를 누른 채 빈 곳을 끕니다.</Empty>;

  // 고른 것도 없고 고칠 수 없는 까닭도 없으면 안내할 것이 없습니다.
  const readOnlyNote = props.editor || (!props.readOnlyReason && ids.length === 0) ? null : (
    <p className="ps-readonly">
      <Lock className="size-3.5 shrink-0" aria-hidden="true" /> {props.readOnlyReason ?? '이 값들은 볼 수만 있습니다.'}
    </p>
  );

  const help = (
    <div className="ps-help">
      <h3 className="ps-props-title">지금 도구: {props.tool.label}</h3>
      <p>
        {props.tool.description} <kbd>{formatKeys(props.tool.keys)}</kbd>
      </p>
      {node ? (
        <>
          <h4 className="ps-subhead">{nodeTypeLabel(node)} 노드</h4>
          <p>{CONTEXT_HELP[node.type]}</p>
        </>
      ) : null}
      <h4 className="ps-subhead">도구 한눈에 보기</h4>
      <ul className="ps-help-tools">
        {TOOLS.map((tool) => (
          <li key={tool.id}>
            <tool.icon className="size-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>{tool.label}</strong> <kbd>{formatKeys(tool.keys)}</kbd> — {tool.description}
            </span>
          </li>
        ))}
        {Object.values(ACTION_TOOLS).map((tool) => (
          <li key={tool.label}>
            <tool.icon className="size-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>{tool.label}</strong> <kbd>{formatKeys(tool.keys)}</kbd> — {tool.description}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="ps-button" onClick={props.onShortcuts}>
          단축키 안내 <kbd>{formatKeys('Mod+Shift+/')}</kbd>
        </button>
        <button type="button" className="ps-button" onClick={props.onPalette}>
          명령 팔레트 <kbd>{formatKeys('Mod+P')}</kbd>
        </button>
      </div>
    </div>
  );

  const picked = Boolean(props.taxonomyForm) || ids.length > 0;
  const tabs = [
    ...(props.recipePanel ? [{ id: 'recipe', label: '레시피', content: props.recipePanel }] : []),
    ...(props.recipePanel && !picked
      ? []
      : [
          {
            id: 'props',
            label: '속성',
            content: props.taxonomyForm ?? (
              <>
                {readOnlyNote}
                {properties}
              </>
            ),
          },
        ]),
    ...(node?.type === 'task'
      ? [{ id: 'slots', label: '슬롯', content: props.slotPanel ?? <Empty>로드맵을 읽는 중입니다.</Empty> }]
      : []),
    ...(props.extraTabs ?? []),
    { id: 'help', label: '도움말', content: help },
  ];
  return (
    <PanelTabs
      label="오른쪽 패널"
      active={tabs.some((tab) => tab.id === props.tab) ? props.tab : tabs[0]!.id}
      onChange={props.onTab}
      className="ps-panel-body"
      tabListClassName="ps-tabs"
      tabClassName="ps-tab"
      panelClassName="ps-tabpanel"
      tabs={tabs}
      trailing={<ClosePanel label="오른쪽 패널" onClose={props.onClose} />}
    />
  );
}

/* ------------------------------------------------------------------ */
/* 아래 패널: 문제                                                       */
/* ------------------------------------------------------------------ */

interface BottomPanelProps {
  readonly problems: readonly RoadmapProblem[];
  readonly loaded: boolean;
  readonly onPick: (problem: RoadmapProblem) => void;
  /** S-7의 빠른 고침: 커버리지 표 열기 */
  readonly onCoverage?: (() => void) | undefined;
  /** 규칙 설명(정책안 20.4) */
  readonly onRuleHelp: (rule: string) => void;
  /** 노드·엣지·방법의 이름. 모르면 null */
  readonly nameOf: (id: string) => string | null;
  readonly onClose: () => void;
}

const LEVEL_ORDER = { error: 0, warning: 1, notice: 2 } as const;

/** 메시지에서 규칙 번호를 떼고, 같은 규칙의 문제를 한 묶음으로 */
function groupProblems(problems: readonly RoadmapProblem[]) {
  const groups = new Map<string, { rule: string | null; level: RoadmapProblem['level']; items: { problem: RoadmapProblem; text: string }[] }>();
  problems.forEach((problem, index) => {
    const match = /^\[([A-Z]+-\d+)\]\s*/.exec(problem.message);
    const rule = match?.[1] ?? null;
    const key = rule ? `${rule}:${problem.level}` : `#${index}`;
    const group = groups.get(key) ?? { rule, level: problem.level, items: [] };
    group.items.push({ problem, text: match ? problem.message.slice(match[0].length) : problem.message });
    groups.set(key, group);
  });
  return [...groups.values()].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

function LevelIcon({ level }: { level: RoadmapProblem['level'] }) {
  if (level === 'error') return <CircleAlert className="ps-level-error size-4 shrink-0" aria-label="오류" />;
  if (level === 'warning') return <TriangleAlert className="ps-level-warning size-4 shrink-0" aria-label="경고" />;
  return <Info className="ps-level-notice size-4 shrink-0" aria-label="알림" />;
}

export function BottomPanel({ problems, loaded, onPick, onCoverage, onRuleHelp, nameOf, onClose }: BottomPanelProps) {
  const count = (level: RoadmapProblem['level']) => problems.filter((problem) => problem.level === level).length;
  return (
    <div className="ps-panel-body">
      <div className="ps-tabs ps-problems-head">
        <h2 className="font-semibold">문제 {problems.length}</h2>
        {problems.length ? (
          <span className="ps-note">
            오류 {count('error')} · 경고 {count('warning')} · 알림 {count('notice')}
            {count('error') === 0 ? ' — 오류가 없어 내보낼 수 있습니다' : ' — 오류를 고쳐야 내보낼 수 있습니다'}
          </span>
        ) : null}
        <span className="flex-1" />
        <ClosePanel label="아래 패널" onClose={onClose} />
      </div>
      <div className="ps-tabpanel" tabIndex={0} role="group" aria-label="문제 목록">
        {!loaded ? (
          <Empty>로드맵을 불러오면 검사 결과가 여기에 보입니다.</Empty>
        ) : problems.length === 0 ? (
          <Empty>문제가 없습니다.</Empty>
        ) : (
          <ul className="ps-problems">
            {groupProblems(problems).map((group) => (
              <li key={`${group.rule ?? group.items[0]!.text}:${group.level}`} className="ps-problem-group">
                <LevelIcon level={group.level} />
                <ul className="ps-problem-items">
                  {group.items.map(({ problem, text }, index) => {
                    const [whole = text, fix] = text.split(' — ');
                    // 문장 앞의 id는 이름으로 바꿔 보이고, id는 올리면 보입니다.
                    const place = problem.target ?? problem.recipe ?? null;
                    const name = place && whole.startsWith(`${place} `) ? nameOf(place) : null;
                    const body = name ? whole.slice(place!.length + 1) : whole;
                    const content = (
                      <>
                        <span className="sr-only">{group.rule ? `[${group.rule}] ` : ''}</span>
                        {name ? (
                          <strong title={place ?? undefined}>
                            {name}
                            <span className="sr-only"> ({place})</span>:{' '}
                          </strong>
                        ) : null}
                        {body}
                        {fix && !(onCoverage && group.rule === 'S-7') ? <span className="ps-problem-fix">고치는 법: {fix}</span> : null}
                      </>
                    );
                    return (
                      <li key={index} className="ps-problem">
                        {problem.target || problem.term || problem.recipe ? (
                          <button type="button" className="ps-problem-go" title="그 자리로 가기" onClick={() => onPick(problem)}>
                            <span>{content}</span>
                            <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
                          </button>
                        ) : (
                          <p className="ps-problem-text">{content}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {onCoverage && group.rule === 'S-7' ? (
                  <button type="button" className="ps-button ps-button-sm" onClick={onCoverage}>
                    커버리지 표
                  </button>
                ) : null}
                {group.rule ? (
                  <button type="button" className="ps-button ps-button-sm" aria-label={`규칙 설명: ${group.rule}`} title="규칙 설명" onClick={() => onRuleHelp(group.rule!)}>
                    <CircleHelp className="size-3.5" aria-hidden="true" />
                    {group.rule}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
