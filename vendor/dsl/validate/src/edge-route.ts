/**
 * 엣지의 자동 방향(로드맵 편집기 정책안 5.2 "손잡이"의 기본값)
 *
 * 정본 엣지(routeEdges)와 작업자의 내 연결선이 같은 규칙을 씁니다. 출발과 도착의 자리를 보고 고르므로
 * 바로 아래로 가는 진행은 아래 → 위, 뒤 단계로 가는 갈래는 오른쪽 → 왼쪽, 위로 되돌아가는 갈래는 왼쪽 → 왼쪽이 됩니다.
 * Zod를 쓰지 않으므로 사이트의 첫 화면 묶음에 들어가도 가볍습니다.
 */
import { PHASES, type Phase } from '@dsl/schema/phases';
import type { ViewEdge } from '@dsl/schema';
import { cleanEdgeShape, type EdgeShape, type EdgeSide } from '@dsl/schema/edge-shape';
import type { EdgeType } from './edges.ts';

/** 위로 도는 갈래가 지나는 길의 높이(단계 상자 위 끝에서). 되돌아가기 점선(30px 단위)보다 아래 */
export const OVER_LANE = 20;

export interface RouteNode {
  readonly id: string;
  readonly type: 'phase' | 'task' | 'decision' | 'deliverable';
  readonly parent?: string | undefined;
  readonly phase?: Phase | string | undefined;
  /** 작업·판단은 부모 단계 상자 기준, 나머지는 캔버스 기준 */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 자동 방향을 고를 때 보는 것 */
export interface SideInput {
  readonly type: EdgeType;
  readonly label?: string | undefined;
  readonly from: RouteNode['type'] | undefined;
  readonly to: RouteNode['type'] | undefined;
  /** 도착 단계의 차례 − 출발 단계의 차례 */
  readonly columns: number;
  /** 같은 단계에서 도착이 출발 바로 아래에 있는지(사이에 다른 노드가 없음). 자리를 모르면 null */
  readonly below: boolean | null;
}

/** 자동 방향: [나오는 면, 들어가는 면] */
export function defaultEdgeSides(e: SideInput): [EdgeSide, EdgeSide] {
  if (e.type === 'feedback') return e.from === 'task' && e.to === 'task' ? ['right', 'right'] : ['top', 'top'];
  if (e.from === 'phase' && e.to === 'phase') return ['right', 'left'];
  if (e.to === 'deliverable') return ['bottom', 'top'];
  if (e.type === 'branch') {
    if (e.columns > 0) return ['right', 'left'];
    if (e.columns < 0) return e.to === 'phase' ? ['left', 'left'] : ['left', 'right'];
    if (e.below) return ['bottom', 'top'];
    return e.label?.startsWith('예') ? ['right', 'right'] : ['left', 'left'];
  }
  // 같은 단계 안에서 건너뛰는 진행은 가운데 카드를 가로지르지 않게 오른쪽으로 돌아갑니다.
  return e.below === false ? ['right', 'right'] : ['bottom', 'top'];
}

/** smoothstep이 손잡이에서 처음 꺾이기까지의 거리. 단계 상자 안쪽 여백(20px)으로 도는 선은 10 */
export function edgeOffset(type: EdgeType, fromSide: EdgeSide, toSide: EdgeSide, columns: number): number | undefined {
  if (type === 'feedback' && columns !== 0) return 30 * Math.abs(columns);
  if (columns === 0 && fromSide === toSide && (fromSide === 'left' || fromSide === 'right')) return 10;
  if (type === 'branch') return fromSide === 'left' ? 10 : 30;
  if (type === 'feedback') return 30;
  return undefined;
}

/** 같은 단계에서 b가 a 바로 아래인지. 단계가 다르거나 자리를 모르면 null */
export function isDirectlyBelow(a: RouteNode | undefined, b: RouteNode | undefined, siblings: Iterable<RouteNode>): boolean | null {
  if (!a || !b || !a.parent || a.parent !== b.parent) return null;
  if (b.y < a.y + a.height) return false;
  for (const c of siblings) {
    if (c.parent !== a.parent || c.id === a.id || c.id === b.id) continue;
    if (c.y >= a.y + a.height && c.y + c.height <= b.y) return false;
  }
  return true;
}

/** 단계의 차례(0~5). 최종 산출물은 배포 단계 */
function columnOf(node: RouteNode | undefined, byId: ReadonlyMap<string, RouteNode>): number {
  if (!node) return 0;
  if (node.type === 'deliverable') return PHASES.indexOf('de');
  const phase = node.type === 'phase' ? node.phase : byId.get(node.parent ?? '')?.phase;
  return Math.max(0, PHASES.indexOf(phase as Phase));
}

/** 모양 필드에서 화면 데이터에 싣는 부분(면은 손잡이 이름으로 갑니다) */
export function viewShape(shape: EdgeShape): ViewEdge['shape'] | undefined {
  const { fromShift, toShift, bends, labelAt } = cleanEdgeShape(shape);
  const result = { ...(fromShift ? { fromShift } : {}), ...(toShift ? { toShift } : {}), ...(bends ? { bends } : {}), ...(labelAt !== undefined ? { labelAt } : {}) };
  return Object.keys(result).length ? result : undefined;
}

export interface MyEdge extends EdgeShape {
  readonly id: string;
  readonly type: EdgeType;
  readonly from: string;
  readonly to: string;
  readonly label?: string | undefined;
}

/**
 * 작업자의 내 연결선을 화면 데이터로 바꿉니다. nodes는 지금 그려진 자리(옮긴 자리와 내 노드를 넣고 숨긴 노드를 뺌)입니다.
 * 정본과 같은 자동 방향을 쓰고, 단계 상자 위쪽으로 들어가는 선은 정본 선들이 쓰는 자리의 오른쪽에 둡니다.
 */
export function routeMyEdges(nodes: readonly RouteNode[], edges: readonly MyEdge[]): ViewEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const topIn = new Map<string, number>();
  /** 단계 상자 위쪽(폭 260의 가운데에서 +100, +80 …)으로 들어가는 자리 */
  const topShift = (target: string) => {
    const k = topIn.get(target) ?? 0;
    topIn.set(target, k + 1);
    return 100 - (k % 5) * 20;
  };
  return edges.map((e): ViewEdge => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    const columns = columnOf(b, byId) - columnOf(a, byId);
    const common = { id: e.id, type: e.type, source: e.from, target: e.to, ...(e.label ? { label: e.label } : {}) };
    const auto = !e.fromSide && !e.toSide;
    if (auto && b?.type === 'phase' && columns < 0 && (e.type === 'branch' || e.type === 'feedback')) {
      const shape = { toShift: topShift(e.to), ...viewShape(e) };
      if (e.type === 'branch') return { ...common, sourceHandle: 'left-out', targetHandle: 'top-in', offset: OVER_LANE, route: 'over', shape };
      return { ...common, sourceHandle: 'top-out', targetHandle: 'top-in', offset: 30 * Math.abs(columns) + 10, shape };
    }
    const [ds, dt] = defaultEdgeSides({ type: e.type, label: e.label, from: a?.type, to: b?.type, columns, below: isDirectlyBelow(a, b, nodes) });
    const fromSide = e.fromSide ?? ds;
    const toSide = e.toSide ?? dt;
    const offset = edgeOffset(e.type, fromSide, toSide, columns);
    const shape = viewShape(e);
    return { ...common, sourceHandle: `${fromSide}-out`, targetHandle: `${toSide}-in`, ...(offset === undefined ? {} : { offset }), ...(shape ? { shape } : {}) };
  });
}
