import { CircleAlert, ExternalLink, Info, Lock, TriangleAlert } from 'lucide-react';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { RoadmapProblem } from '../../core/roadmap/checks.ts';
import type { RoadmapView, ViewEdge, ViewNode } from '../../core/roadmap/view.ts';
import { formatKeys, fuzzyIncludes } from '../shared/keys.ts';
import { PanelTabs } from '../shared/PanelTabs.tsx';
import { levelLabel, nodeTypeLabel, statusLabel } from './Canvas.tsx';
import { ACTION_TOOLS, TOOLS, type ToolDef } from './tools.ts';

const EDGE_TYPE_LABEL: Record<ViewEdge['type'], string> = { sequence: '진행', branch: '갈래', feedback: '되돌아가기' };
const SIDE_LABEL: Record<string, string> = { top: '위', right: '오른쪽', bottom: '아래', left: '왼쪽' };

function Empty({ children }: { children: ReactNode }) {
  return <p className="ps-empty">{children}</p>;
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
}

function NodeLink({ node, selected, onPick, prefix }: { node: ViewNode; selected: boolean; onPick: (id: string) => void; prefix?: string }) {
  return (
    <button type="button" className="ps-tree-item" aria-current={selected ? 'true' : undefined} onClick={() => onPick(node.id)}>
      <span className={`ps-tree-dot ps-tree-dot-${node.type}`} style={{ '--phase': node.color } as CSSProperties} aria-hidden="true" />
      <span className="truncate">
        {prefix}
        {node.title}
      </span>
      {node.type === 'task' && node.status === 'draft' ? <span className="ps-tree-note">작성 중</span> : null}
    </button>
  );
}

export function LeftPanel({ view, selection, onPick, tab, onTab, taxonomy }: LeftPanelProps) {
  const [query, setQuery] = useState('');
  const phases = useMemo(() => (view?.nodes ?? []).filter((node) => node.type === 'phase').sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), [view]);
  const results = useMemo(() => {
    if (!view || !query.trim()) return [];
    return view.nodes.filter((node) => fuzzyIncludes(`${node.title} ${node.id} ${node.description} ${node.crispTask ?? ''}`, query));
  }, [view, query]);

  const outline = view ? (
    <ul className="ps-tree" aria-label="로드맵 개요">
      {phases.map((phase) => {
        const kids = view.nodes.filter((node) => node.parent === phase.id).sort((a, b) => a.y - b.y);
        return (
          <li key={phase.id}>
            <NodeLink node={phase} selected={selection.has(phase.id)} onPick={onPick} prefix={`${phase.order}. `} />
            <ul className="ps-tree-children">
              {kids.map((node) => (
                <li key={node.id}>
                  <NodeLink node={node} selected={selection.has(node.id)} onPick={onPick} prefix={node.type === 'task' ? `${node.order ?? '–'} · ` : '◇ '} />
                </li>
              ))}
            </ul>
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
        { id: 'changes', label: '변경', content: <Empty>아직 바뀐 것이 없습니다. 노드를 옮기거나 더하면 편집 묶음에 쌓여 여기에 보입니다(5단계).</Empty> },
        { id: 'find', label: '찾기', content: find },
      ]}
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
  /** 더 보일 탭(작업자 제안 등) */
  readonly extraTabs?: readonly { readonly id: string; readonly label: string; readonly content: ReactNode }[];
}

function Field({ label, children, locked = true }: { label: string; children: ReactNode; locked?: boolean }) {
  return (
    <>
      <dt>
        {label}
        {locked ? <Lock className="ml-1 inline size-3 opacity-70" aria-label="읽기 전용" /> : null}
      </dt>
      <dd>{children}</dd>
    </>
  );
}

function NodeProps({ node, view, problems, onPick, onOpenInDb }: { node: ViewNode; view: RoadmapView; problems: readonly RoadmapProblem[]; onPick: (id: string) => void; onOpenInDb: (id: string) => void }) {
  const parent = node.parent ? view.nodes.find((candidate) => candidate.id === node.parent) : null;
  const out = view.edges.filter((edge) => edge.from === node.id);
  const incoming = view.edges.filter((edge) => edge.to === node.id);
  const titleOf = (id: string) => view.nodes.find((candidate) => candidate.id === id)?.title ?? id;
  const relX = parent ? node.x - parent.x : node.x;
  const relY = parent ? node.y - parent.y : node.y;
  const mine = problems.filter((problem) => problem.target === node.id);
  return (
    <div className="ps-props">
      <h3 className="ps-props-title">
        {nodeTypeLabel(node)} · {node.title}
      </h3>
      <dl className="ps-kv">
        <Field label="id">
          <code>{node.id}</code>
        </Field>
        <Field label="종류">{nodeTypeLabel(node)}</Field>
        {parent ? (
          <Field label="부모 단계">
            <button type="button" className="ps-link" onClick={() => onPick(parent.id)}>
              {parent.title}
            </button>
          </Field>
        ) : null}
        <Field label="제목">
          {node.title}
          {node.type === 'task' ? <span className="ps-note"> · 작업 단계 페이지의 값</span> : null}
        </Field>
        {node.description ? <Field label="설명">{node.description}</Field> : null}
        {node.type === 'task' ? (
          <>
            <Field label="순서">{node.order ?? '없음'}번째</Field>
            <Field label="상태">{statusLabel(node.status) ?? '없음'}</Field>
            {node.level ? <Field label="난이도">{levelLabel(node.level)}</Field> : null}
            <Field label="선택 작업">{node.optional ? '예' : '아니오'}</Field>
            {node.crispTask ? <Field label="CRISP-DM 작업">{node.crispTask}</Field> : null}
            {node.outputs.length ? (
              <Field label="산출물">
                <ul className="ps-list">
                  {node.outputs.map((output) => (
                    <li key={output}>{output}</li>
                  ))}
                </ul>
              </Field>
            ) : null}
          </>
        ) : null}
        <Field label="위치">
          x {relX}, y {relY}
          <span className="ps-note"> · {parent ? '단계 상자 안, ' : ''}{node.placed ? 'JSON에 적은 좌표' : '기본 배치'}</span>
        </Field>
        <Field label="크기">
          {node.width} × {node.height}
        </Field>
        {node.page ? (
          <Field label="짝 페이지">
            <code className="break-all">{node.page.path}</code>
          </Field>
        ) : null}
      </dl>
      {node.page ? (
        <button type="button" className="ps-button mt-2" onClick={() => onOpenInDb(node.id)}>
          <ExternalLink className="size-3.5" aria-hidden="true" /> 데이터베이스 편집기에서 열기
        </button>
      ) : null}
      <h4 className="ps-subhead">이어진 엣지</h4>
      {out.length + incoming.length === 0 ? <Empty>이어진 엣지가 없습니다.</Empty> : null}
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
      <h4 className="ps-subhead">이 노드의 문제</h4>
      {mine.length ? (
        <ul className="ps-list">
          {mine.map((problem, index) => (
            <li key={index} className={problem.level === 'error' ? 'ps-error-text' : ''}>
              {problem.message}
            </li>
          ))}
        </ul>
      ) : (
        <Empty>문제가 없습니다.</Empty>
      )}
    </div>
  );
}

function EdgeProps({ edge, view, onPick }: { edge: ViewEdge; view: RoadmapView; onPick: (id: string) => void }) {
  const titleOf = (id: string) => view.nodes.find((candidate) => candidate.id === id)?.title ?? id;
  return (
    <div className="ps-props">
      <h3 className="ps-props-title">엣지 · {EDGE_TYPE_LABEL[edge.type]}</h3>
      <dl className="ps-kv">
        <Field label="id">
          <code>{edge.id}</code>
        </Field>
        <Field label="종류">{EDGE_TYPE_LABEL[edge.type]}</Field>
        <Field label="출발">
          <button type="button" className="ps-link" onClick={() => onPick(edge.from)}>
            {titleOf(edge.from)}
          </button>
        </Field>
        <Field label="도착">
          <button type="button" className="ps-link" onClick={() => onPick(edge.to)}>
            {titleOf(edge.to)}
          </button>
        </Field>
        <Field label="라벨">{edge.label ?? '없음'}</Field>
        <Field label="손잡이">
          {SIDE_LABEL[edge.fromSide]} → {SIDE_LABEL[edge.toSide]}
        </Field>
      </dl>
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
  else if (node) properties = <NodeProps node={node} view={view} problems={props.problems} onPick={props.onPick} onOpenInDb={props.onOpenInDb} />;
  else if (edge) properties = <EdgeProps edge={edge} view={view} onPick={props.onPick} />;
  else if (ids.length > 1) properties = props.editor ? null : <Empty>{ids.length}개를 골랐습니다. 편집 묶음을 열면 공통 필드(선택 작업, 기본 배치로)를 한꺼번에 고칩니다.</Empty>;
  else properties = <Empty>캔버스나 개요에서 노드를 고르면 속성이 보입니다. Tab으로 노드를 옮겨 다니고 Enter로 여기를 엽니다.</Empty>;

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
              {tool.disabledReason ? <span className="ps-note"> (5단계)</span> : null}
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

  const tabs = [
    {
      id: 'props',
      label: '속성',
      content: props.taxonomyForm ?? (
        <>
          {readOnlyNote}
          {props.editor}
          {properties}
        </>
      ),
    },
    ...(node?.type === 'task'
      ? [{ id: 'slots', label: '슬롯', content: props.slotPanel ?? <Empty>로드맵을 읽는 중입니다.</Empty> }]
      : []),
    ...(props.extraTabs ?? []),
    { id: 'help', label: '도움말', content: help },
  ];
  return (
    <PanelTabs
      label="오른쪽 패널"
      active={tabs.some((tab) => tab.id === props.tab) ? props.tab : 'props'}
      onChange={props.onTab}
      className="ps-panel-body"
      tabListClassName="ps-tabs"
      tabClassName="ps-tab"
      panelClassName="ps-tabpanel"
      tabs={tabs}
    />
  );
}

/* ------------------------------------------------------------------ */
/* 아래 패널: 문제, 변경 보고서, 기록                                      */
/* ------------------------------------------------------------------ */

interface BottomPanelProps {
  readonly problems: readonly RoadmapProblem[];
  readonly loaded: boolean;
  readonly tab: string;
  readonly onTab: (tab: string) => void;
  readonly onPick: (problem: RoadmapProblem) => void;
  /** S-7의 빠른 고침: 커버리지 표 열기 */
  readonly onCoverage?: () => void;
  /** 규칙 설명(정책안 20.4) */
  readonly onRuleHelp?: (rule: string) => void;
}

export function BottomPanel({ problems, loaded, tab, onTab, onPick, onCoverage, onRuleHelp }: BottomPanelProps) {
  const list = !loaded ? (
    <Empty>로드맵을 불러오면 검사 결과가 여기에 보입니다.</Empty>
  ) : problems.length === 0 ? (
    <Empty>문제가 없습니다. 로드맵 편집기 검사(정책안 12.4·12.5의 N·E·G·H·S·M·K·Q 규칙)와 같은 기준입니다.</Empty>
  ) : (
    <ul className="ps-problems">
      {problems.map((problem, index) => (
        <li key={index} className="ps-problem">
          {problem.level === 'error' ? (
            <CircleAlert className="size-4 shrink-0 text-red-400" aria-label="오류" />
          ) : problem.level === 'warning' ? (
            <TriangleAlert className="size-4 shrink-0 text-amber-300" aria-label="경고" />
          ) : (
            <Info className="size-4 shrink-0 text-sky-300" aria-label="알림" />
          )}
          <span className="flex-1">{problem.message}</span>
          {onRuleHelp && /^\[([NEGHSMKQ]-\d+)\]/.test(problem.message) ? (
            <button type="button" className="ps-link" onClick={() => onRuleHelp(/^\[([NEGHSMKQ]-\d+)\]/.exec(problem.message)![1]!)}>
              규칙 설명<span className="sr-only">: {/^\[([NEGHSMKQ]-\d+)\]/.exec(problem.message)![1]}</span>
            </button>
          ) : null}
          {onCoverage && problem.rule === 'S-7' ? (
            <button type="button" className="ps-link" onClick={onCoverage}>
              커버리지 표
            </button>
          ) : null}
          {problem.target || problem.term ? (
            <button type="button" className="ps-link" onClick={() => onPick(problem)}>
              보기
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
  return (
    <PanelTabs
      label="아래 패널"
      active={tab}
      onChange={onTab}
      className="ps-panel-body"
      tabListClassName="ps-tabs"
      tabClassName="ps-tab"
      panelClassName="ps-tabpanel"
      tabs={[
        { id: 'problems', label: `문제 ${problems.length}`, content: list },
        { id: 'report', label: '변경 보고서', content: <Empty>편집 묶음이 없어 보고서가 비어 있습니다. 반영 zip을 만들 때 바뀐 노드·엣지와 검사 결과가 여기에 정리됩니다(3·5단계).</Empty> },
        { id: 'history', label: '기록', content: <Empty>되돌리기 기록이 없습니다. 고친 일이 생기면 한 줄씩 쌓이고, 누르면 그때로 돌아갑니다(5단계).</Empty> },
      ]}
    />
  );
}
