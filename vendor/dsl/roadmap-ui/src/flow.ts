/**
 * 화면 데이터(.generated/roadmap-view.json)를 React Flow 노드·엣지로 바꾸는 부분 (components/roadmap/roadmap-app.tsx에서 옮김)
 *
 * 정본 노드·엣지의 모양만 정합니다. 작업자 편집(옮기기·숨기기·내 연결선)을 얹는 일은 쓰는 쪽이 합니다.
 */
import { MarkerType, type BuiltInEdge } from '@xyflow/react';
import type { RoadmapView, ViewEdge, ViewNode } from '@dsl/schema';
import type { RoadmapFlowNode } from './nodes.tsx';
import type { RoutedEdgeData } from './edges.tsx';

/** 단계 색(미니맵 등 CSS 변수를 쓸 수 없는 곳) */
export const PHASE_HEX: Record<string, string> = {
  bu: '#0ea5e9',
  du: '#14b8a6',
  dp: '#f59e0b',
  mo: '#8b5cf6',
  ev: '#f43f5e',
  de: '#10b981',
};

export interface FlowNodeOptions {
  /** 그릴 자리(부모 단계 상자 기준). 없으면 화면 데이터의 자리 */
  readonly position?: { x: number; y: number };
  readonly draggable: boolean;
  readonly highlighted: boolean;
  /** 작업자가 만든 노드(작업자 모드, 정책안 24.3). 판단·최종 산출물에만 씁니다. */
  readonly mine?: boolean;
  /** 단계 상자 높이를 바꿔 그릴 때(작업자 노드가 상자 밖으로 나갈 때) */
  readonly height?: number;
}

/** 정본 노드 하나를 React Flow 노드로 바꿉니다. */
export function toFlowNode(n: ViewNode, options: FlowNodeOptions): RoadmapFlowNode {
  const parent = n.type === 'task' || n.type === 'decision' ? n.parent : undefined;
  return {
    id: n.id,
    type: n.type,
    position: options.position ?? { x: n.x, y: n.y },
    data: options.mine ? { node: n, highlighted: options.highlighted, mine: true } : { node: n, highlighted: options.highlighted },
    parentId: parent,
    extent: parent ? 'parent' : undefined,
    width: n.width,
    height: options.height ?? n.height,
    draggable: options.draggable,
    connectable: false,
    dragHandle: n.type === 'phase' ? '.phase-drag' : undefined,
    zIndex: n.type === 'phase' ? 0 : 1,
    ariaLabel: n.type === 'task' ? `${n.order}. ${n.title}` : options.mine ? `${n.type === 'decision' ? '내 판단' : '내 산출물'}: ${n.title}` : n.title,
  } as RoadmapFlowNode;
}

/** 엣지 하나를 React Flow 엣지로 바꿉니다. 모양을 고치지 않은 단계 사이와 단계 안 작업 사이 진행은 곧은 선, 나머지는 꺾은 선입니다. */
export function toFlowEdge(e: ViewEdge, byId: ReadonlyMap<string, ViewNode>): BuiltInEdge {
  const s = byId.get(e.source);
  const t = byId.get(e.target);
  const straight =
    e.type === 'sequence' &&
    !e.shape &&
    ((s?.type === 'phase' && t?.type === 'phase' && e.sourceHandle === 'right-out' && e.targetHandle === 'left-in') ||
      (s?.type !== 'phase' && t?.type !== 'phase' && t?.type !== 'deliverable' && e.sourceHandle === 'bottom-out' && e.targetHandle === 'top-in'));
  const common = {
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
    label: e.label,
    animated: e.type === 'feedback',
    className: e.type,
    focusable: false,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: e.type === 'feedback' ? '#94a3b8' : '#64748b' },
    labelBgPadding: [4, 2] as [number, number],
    labelBgBorderRadius: 4,
    zIndex: e.type === 'feedback' ? 0 : 2,
  };
  if (straight) return { ...common, type: 'straight' };
  // 앞 단계로 되돌아가는 판단 갈래와 모양을 고친 선: edgeTypes(edges.tsx)를 넣은 화면은 따로 그리고, 넣지 않은 화면은 보통 꺾은 선
  const data: RoutedEdgeData = { ...(e.route === 'over' ? { route: 'over' as const, lane: e.offset ?? 20 } : {}), ...(e.shape ? { shape: e.shape } : {}) };
  return { ...common, ...(Object.keys(data).length ? { data } : {}), type: 'smoothstep', pathOptions: { offset: e.offset ?? 20, borderRadius: 12 } };
}

/** 노드 id → 화면 노드 */
export function nodeIndex(view: RoadmapView): Map<string, ViewNode> {
  return new Map(view.nodes.map((n) => [n.id, n]));
}
