/**
 * 작업자 편집의 검사, 판이 다를 때 다시 얹기, 작업자 편집 파일 만들기(로드맵 편집기 정책안 24.3~24.6)
 *
 * 라이브러리 사이트는 편집을 시작할 때(창을 열 때, 내 편집이 있을 때) 이 모듈을 늦게 불러오고(24.9의 8),
 * 편집기 웹앱의 "작업자 편집 가져오기"도 같은 코드로 다시 얹습니다(24.6). Zod를 쓰지 않습니다.
 */
import {
  MY_PREFIX,
  ROADMAP_EDIT_FILE_SUFFIX,
  ROADMAP_EDIT_KIND,
  ROADMAP_EDIT_SCHEMA_VERSION,
  isMyId,
  type RoadmapEditFile,
  type RoadmapEditNode,
  type RoadmapEditOverlay,
  type RoadmapEditPosition,
} from '@dsl/schema/roadmap-edit-format';
import { bendsProblem } from '@dsl/schema/edge-shape';
import { edgeEndpointsAllowed, feedbackGoesBack, type EdgeGraphNode } from './edges.ts';
import type { RoadmapEditBase } from './roadmap-edit.ts';

function parentOf(node: EdgeGraphNode): string {
  return node.type === 'task' || node.type === 'decision' ? node.parent : '';
}

/** 정본에 작업자 노드를 더한 노드 목록(숨김과 상관없이) */
function combinedNodes(base: RoadmapEditBase, edit: RoadmapEditOverlay): Map<string, EdgeGraphNode> {
  const nodes = new Map<string, EdgeGraphNode>(base.nodes.map((n) => [n.id, n]));
  for (const n of edit.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n.type === 'decision' ? { id: n.id, type: 'decision', parent: n.parent } : { id: n.id, type: 'deliverable' });
  return nodes;
}

/* ------------------------------------------------------------------ */
/* 검사(24.3: 같은 규칙 코드, H 규칙은 끔)                                */
/* ------------------------------------------------------------------ */

export interface RoadmapEditIssue {
  /** 정책안 12.4의 규칙 번호 */
  readonly rule: string;
  readonly level: 'error' | 'warning';
  readonly target: string;
  readonly message: string;
}

/**
 * 작업자 편집의 검사. 작업자가 만든 노드·엣지만 봅니다(정본은 저장소 검사를 통과한 것).
 * 오류는 조작을 그 자리에서 막는 데 쓰고(19.4), 남아 있는 것(옛 연결선 등)은 문제 목록에 경고로만 보입니다(24.3).
 */
export function checkRoadmapEdit(base: RoadmapEditBase, edit: RoadmapEditOverlay): RoadmapEditIssue[] {
  const issues: RoadmapEditIssue[] = [];
  const add = (rule: string, level: RoadmapEditIssue['level'], target: string, message: string) => issues.push({ rule, level, target, message });
  const baseIds = new Set([...base.nodes.map((n) => n.id), ...base.edges.map((e) => e.id)]);
  const seenIds = new Set<string>();
  for (const item of [...edit.nodes, ...edit.edges]) {
    if (!isMyId(item.id)) add('N-12', 'error', item.id, `작업자가 만든 노드·엣지의 id는 ${MY_PREFIX}로 시작합니다`);
    if (baseIds.has(item.id) || seenIds.has(item.id)) add('N-2', 'error', item.id, `id "${item.id}"가 이미 있습니다`);
    seenIds.add(item.id);
  }
  const nodes = combinedNodes(base, edit);
  for (const node of edit.nodes) {
    if (node.type !== 'decision') continue;
    if (nodes.get(node.parent)?.type !== 'phase') add('N-6', 'error', node.id, `판단 노드 "${node.id}"의 parent "${node.parent}"가 단계 노드가 아닙니다`);
    const labels = edit.edges.filter((e) => e.from === node.id && e.type === 'branch' && e.label).map((e) => e.label!.trim());
    if (labels.length < 2) add('N-9', 'warning', node.id, `판단 노드 "${node.id}"에서 라벨 붙은 갈래가 ${labels.length}개입니다. 갈래를 둘 이상 잇습니다`);
    const dup = labels.filter((label, i) => labels.indexOf(label) !== i);
    if (dup.length) add('N-9', 'warning', node.id, `판단 노드 "${node.id}"의 갈래 라벨 "${dup[0]}"이 겹칩니다`);
  }
  const keys = new Set(base.edges.map((e) => `${e.type}|${e.from}|${e.to}`));
  for (const edge of edit.edges) {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (!from) add('E-1', 'error', edge.id, `엣지 "${edge.id}"의 from "${edge.from}" 노드가 없습니다`);
    if (!to) add('E-1', 'error', edge.id, `엣지 "${edge.id}"의 to "${edge.to}" 노드가 없습니다`);
    if (edge.from === edge.to) add('E-3', 'error', edge.id, '출발과 도착이 같은 엣지입니다');
    const key = `${edge.type}|${edge.from}|${edge.to}`;
    if (keys.has(key)) add('E-3', 'error', edge.id, `종류·출발·도착이 같은 엣지가 이미 있습니다(${edge.from} → ${edge.to})`);
    keys.add(key);
    const shape = bendsProblem(edge);
    if (shape) add('E-10', 'error', edge.id, shape);
    if (!from || !to || edge.from === edge.to) continue;
    if (!edgeEndpointsAllowed(edge.type, from, to, nodes)) add('E-2', 'error', edge.id, `${edge.type} 엣지는 ${from.type}에서 ${to.type}으로 이을 수 없습니다(5.1)`);
    if (edge.type === 'feedback' && feedbackGoesBack(from, to, base.orderOf) === false) add('E-4', 'error', edge.id, 'feedback의 도착이 출발보다 앞이 아닙니다');
    if (edge.type === 'sequence' && from.type === 'task' && to.type === 'task' && from.parent === to.parent) {
      const a = base.orderOf(from.id);
      const b = base.orderOf(to.id);
      if (a !== null && b !== null && b < a) add('E-4', 'error', edge.id, 'sequence가 앞 작업으로 돌아갑니다. 되돌아가기는 feedback으로 잇습니다');
    }
    if (edge.type === 'branch' && !edge.label?.trim()) add('E-5', 'error', edge.id, 'branch 엣지에 라벨이 없습니다');
    if (edge.type === 'feedback' && !edge.label?.trim()) add('E-8', 'warning', edge.id, 'feedback에 되돌아가는 이유를 라벨로 적는 것을 권합니다');
    if (edge.type === 'sequence' && edge.label) add('E-8', 'warning', edge.id, 'sequence 엣지에는 라벨을 쓰지 않습니다');
    if (edge.label && [...edge.label].length > 15) add('E-8', 'warning', edge.id, '라벨이 15자를 넘습니다. 선 위에 보이므로 짧게 씁니다');
  }
  return issues;
}

const issueKey = (issue: RoadmapEditIssue) => `${issue.rule}|${issue.target}|${issue.message}`;

/** 조작 뒤에 새로 생긴 오류(그 자리에서 막을 것, 19.4). 조작 전부터 있던 문제(옛 연결선의 경고 등)는 세지 않습니다. */
export function newEditErrors(base: RoadmapEditBase, before: RoadmapEditOverlay, after: RoadmapEditOverlay): RoadmapEditIssue[] {
  const old = new Set(checkRoadmapEdit(base, before).map(issueKey));
  return checkRoadmapEdit(base, after).filter((issue) => issue.level === 'error' && !old.has(issueKey(issue)));
}

/* ------------------------------------------------------------------ */
/* 판이 다를 때 다시 얹기(24.5)                                          */
/* ------------------------------------------------------------------ */

export interface DroppedEditItem {
  readonly kind: 'position' | 'hidden-node' | 'hidden-edge' | 'node' | 'edge';
  readonly id: string;
  readonly reason: string;
}

const KIND_LABEL: Readonly<Record<DroppedEditItem['kind'], string>> = {
  position: '옮긴 자리',
  'hidden-node': '숨긴 노드',
  'hidden-edge': '숨긴 엣지',
  node: '내 노드',
  edge: '내 연결선',
};
export const droppedKindLabel = (kind: DroppedEditItem['kind']): string => KIND_LABEL[kind];

/**
 * 겹침을 정본에 다시 얹습니다. 사라진 노드·엣지를 가리키는 항목, 부모가 바뀐 노드의 좌표, 규칙(5.1 등)에 어긋나는
 * 항목은 빼고 뺀 항목을 목록으로 돌려줍니다. 판이 같아도 들어온 파일은 이것을 거칩니다.
 */
export function rebaseRoadmapEdit(edit: RoadmapEditOverlay, base: RoadmapEditBase): { edit: RoadmapEditOverlay; dropped: DroppedEditItem[] } {
  const dropped: DroppedEditItem[] = [];
  const drop = (kind: DroppedEditItem['kind'], id: string, reason: string) => dropped.push({ kind, id, reason });
  const baseNodes = new Map(base.nodes.map((n) => [n.id, n]));
  const baseEdges = new Set(base.edges.map((e) => e.id));

  const positions: Record<string, RoadmapEditPosition> = {};
  for (const [id, p] of Object.entries(edit.positions)) {
    const node = baseNodes.get(id);
    if (!node) drop('position', id, '정본에 없는 노드입니다');
    else if (parentOf(node) !== p.p) drop('position', id, `부모 단계가 바뀌었습니다(${p.p || '없음'} → ${parentOf(node) || '없음'})`);
    else positions[id] = p;
  }
  const hiddenNodes: string[] = [];
  for (const id of new Set(edit.hidden.nodes)) {
    if (baseNodes.has(id)) hiddenNodes.push(id);
    else drop('hidden-node', id, '정본에 없는 노드입니다');
  }
  const hiddenEdges: string[] = [];
  for (const id of new Set(edit.hidden.edges)) {
    if (baseEdges.has(id)) hiddenEdges.push(id);
    else drop('hidden-edge', id, '정본에 없는 엣지입니다');
  }

  const nodes: RoadmapEditNode[] = [];
  const taken = new Set([...baseNodes.keys(), ...baseEdges]);
  for (const node of edit.nodes) {
    if (!isMyId(node.id)) drop('node', node.id, `id가 ${MY_PREFIX}로 시작하지 않습니다`);
    else if (taken.has(node.id)) drop('node', node.id, 'id가 겹칩니다');
    else if (node.type === 'decision' && baseNodes.get(node.parent)?.type !== 'phase') drop('node', node.id, `부모 단계 "${node.parent}"가 정본에 없습니다`);
    else {
      nodes.push(node);
      taken.add(node.id);
    }
  }

  // 엣지는 하나씩 더해 보며 새 오류가 생기면 뺍니다(앞에 둔 엣지와 겹치는 것도 빠짐).
  let kept: RoadmapEditOverlay = { positions, hidden: { nodes: hiddenNodes, edges: hiddenEdges }, nodes, edges: [] };
  for (const edge of edit.edges) {
    if (taken.has(edge.id)) {
      drop('edge', edge.id, 'id가 겹칩니다');
      continue;
    }
    const next: RoadmapEditOverlay = { ...kept, edges: [...kept.edges, edge] };
    const errors = checkRoadmapEdit(base, next).filter((issue) => issue.level === 'error' && issue.target === edge.id);
    if (errors.length) drop('edge', edge.id, errors.map((issue) => `[${issue.rule}] ${issue.message}`).join(' · '));
    else {
      kept = next;
      taken.add(edge.id);
    }
  }
  return { edit: kept, dropped };
}

/** 내보낼 작업자 편집 파일(24.4). 되돌리기 기록 없이 겹침만 씁니다. */
export function toRoadmapEditFile(edit: RoadmapEditOverlay, meta: { readonly roadmap: string; readonly roadmapVersion: number; readonly editor: string }): RoadmapEditFile {
  return {
    kind: ROADMAP_EDIT_KIND,
    schemaVersion: ROADMAP_EDIT_SCHEMA_VERSION,
    editor: meta.editor,
    basedOn: { roadmap: meta.roadmap, roadmapVersion: meta.roadmapVersion },
    positions: edit.positions,
    hidden: { nodes: edit.hidden.nodes, edges: edit.hidden.edges },
    nodes: edit.nodes,
    edges: edit.edges,
  };
}

export function serializeRoadmapEditFile(file: RoadmapEditFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** 파일 이름(24.5): roadmap-edit-<한국 시각 YYYY-MM-DD>.dsl-roadmap-edit.json */
export function roadmapEditFileName(now: Date): string {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `roadmap-edit-${kst.toISOString().slice(0, 10)}${ROADMAP_EDIT_FILE_SUFFIX}`;
}

