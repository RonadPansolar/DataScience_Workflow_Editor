import { useId, useState } from 'react';
import { droppedKindLabel } from '@dsl/validate/roadmap-edit-check';
import { routeMyEdges, type RouteNode } from '@dsl/validate/edge-route';
import type { EdgeBox, EdgePoint } from '@dsl/validate/edge-shape';
import { edgeGeometry } from '@dsl/roadmap-ui';
import { layoutRoadmapEdit } from '@dsl/validate/roadmap-edit';
import type { RoadmapEditOverlay } from '@dsl/schema/roadmap-edit-format';
import type { RoadmapView as SiteView } from '@dsl/schema';
import { FileDrop } from '../../components/FileDrop.tsx';
import { FormDialog } from '../../components/FormDialog.tsx';
import { ROADMAP_EDITOR_VERSION } from '../../core/roadmap/prepare.ts';
import type { RoadmapFile } from '../../core/roadmap/schema.ts';
import type { RoadmapView } from '../../core/roadmap/view.ts';
import { edgeEndpoints, proposeEdgeId, readWorkerEdit, WORKER_EDIT_MAX_BYTES, type EdgeProposal, type MoveProposal, type NodeProposal, type WorkerImport } from '../../core/roadmap/worker-import.ts';
import { tidyInput } from '../shared/tidy-input.ts';

// 작업자 편집 가져오기의 제안 목록(로드맵 편집기 정책안 24.6). 오른쪽 패널의 "작업자 제안" 탭에 보이고,
// 캔버스는 비교 보기로 바뀌어 아직 받아들이지 않은 노드·연결선·자리를 흐린 제안으로 깝니다(FlowCanvas의 compare.proposals).

export interface WorkerImportState {
  readonly value: WorkerImport;
  /** 버린 제안 */
  readonly rejected: ReadonlySet<string>;
  /** 관리자가 고친 정본 id(제안 key → id) */
  readonly ids: ReadonlyMap<string, string>;
}

const NODE_ID = /^(dec|deliv)-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EDGE_ID = /^[sbpdf]-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TYPE_LABEL = { sequence: '진행(sequence)', branch: '판단 갈래(branch)', feedback: '되돌아가기(feedback)' } as const;

/** 받아들였는지는 초안에서 셉니다(되돌리기로 초안이 돌아가면 다시 제안이 됨). */
export function acceptedNodes(state: WorkerImportState, file: RoadmapFile | null): Map<string, string> {
  const accepted = new Map<string, string>();
  for (const proposal of state.value.nodes) {
    const id = state.ids.get(proposal.key) ?? proposal.proposedId;
    const node = file?.nodes.find((n) => n.id === id);
    if (node && node.type === proposal.node.type && 'title' in node && node.title === proposal.node.title) accepted.set(proposal.key, id);
  }
  return accepted;
}

export function edgeIdOf(state: WorkerImportState, file: RoadmapFile | null, proposal: EdgeProposal, accepted: ReadonlyMap<string, string>): string | null {
  return state.ids.get(proposal.key) ?? (file ? proposeEdgeId(file, proposal.edge, accepted) : null);
}

export function edgeAccepted(state: WorkerImportState, file: RoadmapFile | null, proposal: EdgeProposal, accepted: ReadonlyMap<string, string>): boolean {
  const ends = edgeEndpoints(proposal.edge, accepted);
  if ('waitingFor' in ends || !file) return false;
  return file.edges.some((e) => e.type === proposal.edge.type && e.from === ends.from && e.to === ends.to);
}

export function moveAccepted(file: RoadmapFile | null, proposal: MoveProposal): boolean {
  const node = file?.nodes.find((n) => n.id === proposal.id);
  return Boolean(node && node.x === Math.round(proposal.x / 20) * 20 && node.y === Math.round(proposal.y / 20) * 20);
}

export interface ProposalGhosts {
  readonly nodes: readonly { readonly id: string; readonly label: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
  readonly lines: readonly { readonly id: string; readonly label: string; readonly points: readonly EdgePoint[]; readonly at: EdgePoint }[];
}

/** 아직 남은 제안을 캔버스 좌표(절대)의 흐린 그림으로 */
export function proposalGhosts(state: WorkerImportState, file: RoadmapFile | null, siteView: SiteView | null, view: RoadmapView | null): ProposalGhosts | null {
  if (!siteView || !view) return null;
  const accepted = acceptedNodes(state, file);
  const pendingNodes = state.value.nodes.filter((p) => !state.rejected.has(p.key) && !accepted.has(p.key));
  const overlay: RoadmapEditOverlay = { positions: {}, hidden: { nodes: [], edges: [] }, nodes: pendingNodes.map((p) => p.node), edges: [] };
  const rects = siteView.nodes.map((n) => ({
    id: n.id,
    type: n.type,
    parent: n.type === 'task' || n.type === 'decision' ? n.parent : undefined,
    phase: n.type === 'phase' ? n.phase : undefined,
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height,
  }));
  const layout = layoutRoadmapEdit(rects, overlay);
  const abs = new Map(view.nodes.map((n) => [n.id, { x: n.x, y: n.y, width: n.width, height: n.height }]));
  const ghosts: { id: string; label: string; x: number; y: number; width: number; height: number }[] = [];
  for (const p of pendingNodes) {
    const at = layout.positions.get(p.node.id);
    if (!at) continue;
    const parent = p.node.type === 'decision' ? abs.get(p.node.parent) : undefined;
    const rect = { x: at.x + (parent?.x ?? 0), y: at.y + (parent?.y ?? 0), width: p.node.type === 'decision' ? 220 : 120, height: 80 };
    abs.set(p.node.id, rect);
    ghosts.push({ id: p.key, label: `제안: ${p.node.title}`, ...rect });
  }
  for (const m of state.value.moves) {
    if (state.rejected.has(m.key) || moveAccepted(file, m)) continue;
    const node = view.nodes.find((n) => n.id === m.id);
    if (!node) continue;
    const parent = node.parent ? abs.get(node.parent) : undefined;
    ghosts.push({ id: m.key, label: `옮김 제안: ${node.title}`, x: m.x + (parent?.x ?? 0), y: m.y + (parent?.y ?? 0), width: node.width, height: node.height });
  }
  // 연결선은 작업자가 사이트에서 본 그림 그대로(5.2의 자동 방향과 고친 모양) 그립니다.
  const placed: RouteNode[] = [
    ...rects,
    ...pendingNodes.flatMap((p) => {
      const at = layout.positions.get(p.node.id);
      return at ? [{ id: p.node.id, type: p.node.type, parent: p.node.type === 'decision' ? p.node.parent : undefined, phase: undefined, x: at.x, y: at.y, width: p.node.type === 'decision' ? 220 : 120, height: 80 }] : [];
    }),
  ];
  const nodeOf = new Map(placed.map((n) => [n.id, n]));
  const boxOf = (id: string): EdgeBox | null => {
    const node = nodeOf.get(id);
    const at = abs.get(id);
    return node && at ? { type: node.type, ...at } : null;
  };
  const lines: { id: string; label: string; points: readonly EdgePoint[]; at: EdgePoint }[] = [];
  const pendingEdges = state.value.edges
    .filter((e) => !state.rejected.has(e.key) && !edgeAccepted(state, file, e, accepted))
    .map((e) => ({ ...e.edge, id: e.key, from: accepted.get(e.edge.from) ?? e.edge.from, to: accepted.get(e.edge.to) ?? e.edge.to }));
  for (const edge of routeMyEdges(placed, pendingEdges)) {
    const from = boxOf(edge.source);
    const to = boxOf(edge.target);
    if (!from || !to) continue;
    const { points, label } = edgeGeometry(edge, from, to, boxOf(nodeOf.get(edge.source)?.parent ?? edge.source) ?? from);
    lines.push({ id: edge.id, label: edge.label ?? '', points, at: label });
  }
  return { nodes: ghosts, lines };
}

/**
 * 작업자 편집 가져오기 창. 라이브러리 사이트의 "파일 가져오기" 창과 같은 차례입니다: 끌어 놓거나 단추로 고르기 → 무엇이 들었는지 보기 → 확인.
 * 확인하기 전에는 아무것도 바뀌지 않습니다.
 */
export function WorkerFileDialog({
  file,
  orderOf,
  current,
  onConfirm,
  onCancel,
}: {
  file: RoadmapFile;
  orderOf: (id: string) => number | null;
  /** 지금 깔려 있는 제안의 파일 이름 */
  current: string | null;
  onConfirm: (value: WorkerImport) => void;
  onCancel: () => void;
}) {
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [ready, setReady] = useState<WorkerImport | null>(null);
  const read = async (picked: File) => {
    setErrors([]);
    setReady(null);
    if (picked.size > WORKER_EDIT_MAX_BYTES) return setErrors(['파일이 1MB를 넘습니다. 작업자 편집 파일이 맞는지 확인하세요.']);
    let text: string;
    try {
      text = await picked.text();
    } catch {
      return setErrors(['파일을 읽지 못했습니다. 다시 고르세요.']);
    }
    const result = readWorkerEdit(text, picked.name, file, orderOf);
    if (result.ok) setReady(result.value);
    else setErrors(result.errors);
  };
  const counts = ready
    ? ([
        ['내 노드', ready.nodes.length],
        ['내 연결선', ready.edges.length],
        ['옮긴 자리', ready.moves.length],
        ['숨김(참고)', ready.hidden.nodes.length + ready.hidden.edges.length],
      ] as const)
    : [];
  return (
    <FormDialog
      open
      wide
      title="작업자 편집 가져오기"
      confirmLabel="제안으로 보기"
      disabledReason={ready ? null : '먼저 파일을 고르세요.'}
      testId="worker-file-dialog"
      onConfirm={() => ready && onConfirm(ready)}
      onCancel={onCancel}
    >
      <p>
        라이브러리 사이트의 로드맵 화면에서 "파일로 내보내기"로 받은 작업자 편집 파일(<code>*.dsl-roadmap-edit.json</code>)을 엽니다. 비교 보기에 제안으로 깔리고, 항목마다 받아들이기 전에는 로드맵이 바뀌지 않습니다.
      </p>
      <FileDrop
        testId="worker-drop"
        label={ready ? '다른 파일 고르기' : '파일 고르기'}
        hint="파일은 이 브라우저 안에서만 읽습니다."
        accept=".json,application/json"
        onFile={(picked) => void read(picked)}
      />
      {errors.length ? (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100">
          <p className="font-semibold">{errors[0]}</p>
          {errors.length > 1 ? (
            <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs">
              {errors.slice(1, 21).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {ready ? (
        <div role="status" className="space-y-2">
          <p>
            <strong className="break-all">{ready.fileName}</strong>: 정본 v{ready.file.basedOn.roadmapVersion} 기준
            {ready.versionDiffers ? `이라 지금 초안(v${file.version})에 다시 얹었습니다` : '입니다'}. 로드맵 편집기 {ready.file.editor}
            {ready.newerEditor ? `(이 편집기 ${ROADMAP_EDITOR_VERSION}보다 새 판이라 모르는 내용은 빠졌을 수 있습니다)` : ''}.
          </p>
          <p>{counts.map(([name, count]) => `${name} ${count}`).join(' · ')}</p>
          {ready.dropped.length ? (
            <details>
              <summary>뺀 항목 {ready.dropped.length}개(정본에 없는 대상, 바뀐 부모, 규칙 위반)</summary>
              <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs">
                {ready.dropped.map((d) => (
                  <li key={`${d.kind}:${d.id}`}>
                    {droppedKindLabel(d.kind)} <code>{d.id}</code> — {d.reason}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {current ? <p className="muted text-xs">지금 보이는 제안({current})은 이 파일의 제안으로 바뀝니다. 이미 받아들인 것은 초안에 남습니다.</p> : null}
        </div>
      ) : null}
    </FormDialog>
  );
}

export interface WorkerImportPanelProps {
  readonly state: WorkerImportState;
  readonly file: RoadmapFile | null;
  readonly view: RoadmapView | null;
  /** 받아들일 수 없는 까닭(편집 묶음 없음 등). 없으면 null */
  readonly blockedReason: string | null;
  readonly onAcceptNode: (proposal: NodeProposal, id: string) => void;
  readonly onAcceptEdge: (proposal: EdgeProposal, id: string, accepted: ReadonlyMap<string, string>) => void;
  readonly onAcceptMove: (proposal: MoveProposal) => void;
  readonly onReject: (key: string) => void;
  readonly onRestore: (key: string) => void;
  readonly onId: (key: string, id: string) => void;
  readonly onPick: (id: string) => void;
  readonly onClose: () => void;
}

function Status({ state }: { state: 'pending' | 'accepted' | 'rejected' | 'waiting' }) {
  const text = { pending: '제안', accepted: '✓ 받아들임', rejected: '버림', waiting: '노드를 먼저' }[state];
  return <span className={`rm-proposal-status rm-proposal-${state}`}>{text}</span>;
}

export function WorkerImportPanel(props: WorkerImportPanelProps) {
  const { state, file, view } = props;
  const { value } = state;
  const accepted = acceptedNodes(state, file);
  const titleOf = (id: string) => {
    const mine = value.nodes.find((p) => p.key === id);
    if (mine) return `내 ${mine.node.type === 'decision' ? '판단' : '산출물'} "${mine.node.title}"`;
    return view?.nodes.find((n) => n.id === (accepted.get(id) ?? id))?.title ?? id;
  };
  const headingId = useId();
  const disabled = props.blockedReason !== null;

  return (
    <section aria-labelledby={headingId} className="rm-worker">
      <h3 id={headingId} className="ps-props-title">
        작업자 편집: {value.fileName}
      </h3>
      <p className="ps-note">
        정본 v{value.file.basedOn.roadmapVersion} 기준 파일{value.versionDiffers ? `이라 지금 초안(v${file?.version ?? '?'})에 다시 얹었습니다` : '입니다'}. 로드맵 편집기 {value.file.editor}
        {value.newerEditor ? ` — ▲ 이 편집기(${ROADMAP_EDITOR_VERSION})보다 새 판이 만든 파일입니다. 모르는 내용은 빠졌을 수 있습니다.` : ''}
      </p>
      <p className="ps-note">
        항목마다 받아들이거나 버립니다. 받아들인 노드·연결선은 정본 id 형식으로 편집 묶음에 들어가고 검사와 판 규칙을 거칩니다. 되돌리기(Ctrl/⌘+Z)로 되돌리면 다시 제안이 됩니다.
      </p>
      {disabled ? (
        <p className="ps-readonly" role="note">
          {props.blockedReason}
        </p>
      ) : null}
      {value.dropped.length ? (
        <details className="rm-worker-dropped" open>
          <summary>뺀 항목 {value.dropped.length}개(정본에 없는 대상, 바뀐 부모, 규칙 위반)</summary>
          <ul>
            {value.dropped.map((d) => (
              <li key={`${d.kind}:${d.id}`}>
                {droppedKindLabel(d.kind)} <code>{d.id}</code> — {d.reason}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <h4 className="ps-subhead">노드 제안 {value.nodes.length}</h4>
      {value.nodes.length === 0 ? <p className="ps-empty">없습니다.</p> : null}
      <ul className="rm-worker-list">
        {value.nodes.map((p) => {
          const id = state.ids.get(p.key) ?? p.proposedId;
          const parentId = p.node.type === 'decision' ? p.node.parent : null;
          const status = accepted.has(p.key) ? 'accepted' : state.rejected.has(p.key) ? 'rejected' : 'pending';
          const bad = !NODE_ID.test(id) || !id.startsWith(p.node.type === 'decision' ? 'dec-' : 'deliv-');
          return (
            <li key={p.key} className="rm-worker-item">
              <div className="rm-worker-line">
                <Status state={status} />
                <span>
                  {p.node.type === 'decision' ? '판단' : '최종 산출물'} <strong>{p.node.title}</strong>
                  {parentId ? ` · ${view?.nodes.find((n) => n.id === parentId)?.title ?? parentId} 단계` : ''} · <code>{p.key}</code>
                </span>
              </div>
              {status === 'accepted' ? (
                <button type="button" className="ps-button" onClick={() => props.onPick(id)}>
                  <code>{id}</code> 보기
                </button>
              ) : (
                <div className="rm-worker-actions">
                  <label className="rm-worker-id">
                    정본 id
                    <input className="ps-input" value={id} onChange={(e) => props.onId(p.key, tidyInput(e.target, (text) => text.trim()))} aria-invalid={bad} disabled={status === 'rejected'} />
                  </label>
                  {status === 'rejected' ? (
                    <button type="button" className="ps-button" onClick={() => props.onRestore(p.key)}>
                      다시 제안으로
                    </button>
                  ) : (
                    <>
                      <button type="button" className="ps-button" aria-disabled={disabled || bad} onClick={() => !disabled && !bad && props.onAcceptNode(p, id)}>
                        받아들이기
                      </button>
                      <button type="button" className="ps-button" onClick={() => props.onReject(p.key)}>
                        버리기
                      </button>
                    </>
                  )}
                  {bad && status !== 'rejected' ? <span className="ps-note">id는 {p.node.type === 'decision' ? 'dec-' : 'deliv-'}로 시작하는 영문 소문자·숫자·하이픈입니다.</span> : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <h4 className="ps-subhead">연결선 제안 {value.edges.length}</h4>
      {value.edges.length === 0 ? <p className="ps-empty">없습니다.</p> : null}
      <ul className="rm-worker-list">
        {value.edges.map((p) => {
          const ends = edgeEndpoints(p.edge, accepted);
          const waiting = 'waitingFor' in ends;
          const done = edgeAccepted(state, file, p, accepted);
          const status = done ? 'accepted' : state.rejected.has(p.key) ? 'rejected' : waiting ? 'waiting' : 'pending';
          const id = edgeIdOf(state, file, p, accepted) ?? '';
          const bad = !waiting && !EDGE_ID.test(id);
          return (
            <li key={p.key} className="rm-worker-item">
              <div className="rm-worker-line">
                <Status state={status} />
                <span>
                  {TYPE_LABEL[p.edge.type]} {titleOf(p.edge.from)} → {titleOf(p.edge.to)}
                  {p.edge.label ? ` · "${p.edge.label}"` : ''} · <code>{p.key}</code>
                </span>
              </div>
              {status === 'accepted' ? null : status === 'rejected' ? (
                <button type="button" className="ps-button" onClick={() => props.onRestore(p.key)}>
                  다시 제안으로
                </button>
              ) : waiting ? (
                <p className="ps-note">먼저 {ends.waitingFor.map(titleOf).join(', ')} 노드 제안을 받아들입니다.</p>
              ) : (
                <div className="rm-worker-actions">
                  <label className="rm-worker-id">
                    정본 id
                    <input className="ps-input" value={id} onChange={(e) => props.onId(p.key, tidyInput(e.target, (text) => text.trim()))} aria-invalid={bad} />
                  </label>
                  <button type="button" className="ps-button" aria-disabled={disabled || bad} onClick={() => !disabled && !bad && props.onAcceptEdge(p, id, accepted)}>
                    받아들이기
                  </button>
                  <button type="button" className="ps-button" onClick={() => props.onReject(p.key)}>
                    버리기
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <h4 className="ps-subhead">자리 제안 {value.moves.length}</h4>
      {value.moves.length === 0 ? <p className="ps-empty">없습니다.</p> : null}
      <ul className="rm-worker-list">
        {value.moves.map((p) => {
          const status = moveAccepted(file, p) ? 'accepted' : state.rejected.has(p.key) ? 'rejected' : 'pending';
          return (
            <li key={p.key} className="rm-worker-item">
              <div className="rm-worker-line">
                <Status state={status} />
                <span>
                  {titleOf(p.id)}을(를) x {Math.round(p.x / 20) * 20}, y {Math.round(p.y / 20) * 20}로 옮기기
                </span>
              </div>
              {status === 'pending' ? (
                <div className="rm-worker-actions">
                  <button type="button" className="ps-button" aria-disabled={disabled} onClick={() => !disabled && props.onAcceptMove(p)}>
                    받아들이기
                  </button>
                  <button type="button" className="ps-button" onClick={() => props.onReject(p.key)}>
                    버리기
                  </button>
                </div>
              ) : status === 'rejected' ? (
                <button type="button" className="ps-button" onClick={() => props.onRestore(p.key)}>
                  다시 제안으로
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>

      <h4 className="ps-subhead">숨김(참고)</h4>
      <p className="ps-note">작업자 개인의 보기 설정이라 반영하지 않습니다(24.6의 3).</p>
      {value.hidden.nodes.length + value.hidden.edges.length === 0 ? (
        <p className="ps-empty">없습니다.</p>
      ) : (
        <ul className="rm-worker-list">
          {value.hidden.nodes.map((id) => (
            <li key={`n:${id}`}>숨긴 노드: {titleOf(id)}</li>
          ))}
          {value.hidden.edges.map((id) => (
            <li key={`e:${id}`}>
              숨긴 엣지: <code>{id}</code>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3">
        <button type="button" className="ps-button" onClick={props.onClose}>
          작업자 제안 닫기
        </button>
      </div>
    </section>
  );
}
