/**
 * 엣지 종류별로 이을 수 있는 출발 → 도착(로드맵 편집기 정책안 5.1 표, E-2~E-4)
 *
 * 편집기 웹앱(관리자 모드)의 잇기 도구·검사와 라이브러리 사이트(작업자 모드)의 "내 연결선"이 같은 규칙을 씁니다(24.2, 24.3).
 * 편집기 src/core/roadmap/rules.ts에 있던 함수를 그대로 옮겼습니다(구축 5-4). 로드맵 파일의 노드(RoadmapFileNode)와
 * 화면 데이터의 노드(ViewNode)가 모두 맞는 작은 모양(EdgeGraph)을 받습니다.
 * Zod를 쓰지 않으므로 사이트의 첫 화면 묶음에 들어가도 가볍습니다.
 */
import { PHASES, type Phase } from '@dsl/schema/phases';

export type EdgeType = 'sequence' | 'feedback' | 'branch';

export type EdgeGraphNode =
  | { readonly id: string; readonly type: 'phase'; readonly phase: Phase }
  | { readonly id: string; readonly type: 'task' | 'decision'; readonly parent: string }
  | { readonly id: string; readonly type: 'deliverable' };

export interface EdgeGraphEdge {
  readonly type: EdgeType;
  readonly from: string;
  readonly to: string;
}

export interface EdgeGraph {
  readonly nodes: readonly EdgeGraphNode[];
  readonly edges: readonly EdgeGraphEdge[];
}

/** 노드가 속한 단계의 차례(0~5). 최종 산출물은 배포 단계. 모르면 null */
export function phaseIndexOf(id: string, nodes: ReadonlyMap<string, EdgeGraphNode>): number | null {
  const node = nodes.get(id);
  if (!node) return null;
  if (node.type === 'phase') return PHASES.indexOf(node.phase);
  if (node.type === 'deliverable') return PHASES.indexOf('de');
  const parent = nodes.get(node.parent);
  return parent?.type === 'phase' ? PHASES.indexOf(parent.phase) : null;
}

/** 5.1 표: 종류별로 허용하는 출발 → 도착 */
export function edgeEndpointsAllowed(type: EdgeType, from: EdgeGraphNode, to: EdgeGraphNode, nodes: ReadonlyMap<string, EdgeGraphNode>): boolean {
  const sameParent = (from.type === 'task' || from.type === 'decision') && (to.type === 'task' || to.type === 'decision') && from.parent === to.parent;
  switch (type) {
    case 'sequence':
      if (from.type === 'task') return to.type === 'task' ? sameParent : to.type === 'decision' ? sameParent : to.type === 'deliverable' && phaseIndexOf(from.id, nodes) === PHASES.indexOf('de');
      if (from.type === 'phase') return (to.type === 'phase' && PHASES.indexOf(to.phase) === PHASES.indexOf(from.phase) + 1) || (to.type === 'deliverable' && from.phase === 'de');
      return false;
    case 'branch':
      return from.type === 'decision' && (to.type === 'task' || to.type === 'phase' || to.type === 'decision');
    case 'feedback':
      return (from.type === 'phase' && to.type === 'phase') || (from.type === 'task' && to.type === 'task' && sameParent);
  }
}

/**
 * feedback이 뒤로 가는지(E-4): 앞 단계로, 또는 같은 단계의 앞 작업으로 가면 true, 아니면 false.
 * 같은 단계 작업의 순서를 모르면 null
 */
export function feedbackGoesBack(from: EdgeGraphNode, to: EdgeGraphNode, orderOf: (id: string) => number | null): boolean | null {
  if (from.type === 'phase' && to.type === 'phase') return PHASES.indexOf(to.phase) < PHASES.indexOf(from.phase);
  if (from.type === 'task' && to.type === 'task' && from.parent === to.parent) {
    const a = orderOf(from.id);
    const b = orderOf(to.id);
    return a !== null && b !== null ? b < a : null;
  }
  return null;
}

/**
 * 출발·도착 쌍에 만들 수 있는 엣지 종류(5.1 표, E-3 겹침, E-4 feedback 방향). 잇기 도구와 엣지 창이 씁니다(16.3).
 * orderOf는 작업의 순서(페이지 order)입니다.
 */
export function allowedEdgeTypes(graph: EdgeGraph, fromId: string, toId: string, orderOf: (id: string) => number | null): EdgeType[] {
  if (fromId === toId) return [];
  const nodes = new Map<string, EdgeGraphNode>(graph.nodes.map((node) => [node.id, node]));
  const from = nodes.get(fromId);
  const to = nodes.get(toId);
  if (!from || !to) return [];
  const result: EdgeType[] = [];
  for (const type of ['sequence', 'branch', 'feedback'] as const) {
    if (graph.edges.some((edge) => edge.type === type && edge.from === fromId && edge.to === toId)) continue;
    if (!edgeEndpointsAllowed(type, from, to, nodes)) continue;
    if (type === 'feedback') {
      if (from.type === 'phase' && to.type === 'phase' && PHASES.indexOf(to.phase) >= PHASES.indexOf(from.phase)) continue;
      if (from.type === 'task' && to.type === 'task') {
        const a = orderOf(from.id);
        const b = orderOf(to.id);
        if (a !== null && b !== null && b >= a) continue;
      }
    }
    if (type === 'sequence' && from.type === 'task' && to.type === 'task') {
      const a = orderOf(from.id);
      const b = orderOf(to.id);
      if (a !== null && b !== null && b < a) continue;
    }
    result.push(type);
  }
  return result;
}

/** 잇지 못하는 까닭(16.3 "만들 수 없는 쌍"). 이을 수 있으면 null */
export function connectReason(graph: EdgeGraph, fromId: string, toId: string, orderOf: (id: string) => number | null): string | null {
  if (fromId === toId) return '같은 노드끼리는 잇지 않습니다(E-3).';
  if (allowedEdgeTypes(graph, fromId, toId, orderOf).length) return null;
  const exists = graph.edges.some((edge) => edge.from === fromId && edge.to === toId);
  return exists ? `${fromId} → ${toId} 엣지가 이미 있습니다(E-3).` : `${fromId}에서 ${toId}로는 이을 수 있는 엣지 종류가 없습니다(5.1 표, E-2).`;
}

/** 엣지 종류의 화면 이름 */
export const EDGE_TYPE_LABEL: Readonly<Record<EdgeType, string>> = {
  sequence: '진행(sequence)',
  branch: '판단 갈래(branch)',
  feedback: '되돌아가기(feedback)',
};
