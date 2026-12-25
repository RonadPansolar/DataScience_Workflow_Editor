/**
 * 엣지가 실제로 지나는 자리(로드맵 편집기 정책안 5.2)
 *
 * 화면 데이터의 엣지와 두 노드의 자리에서 경로의 점과 라벨 자리를 계산합니다. 그리는 부품(edges.tsx)과 모양 고치기(edge-editor.tsx),
 * 편집기의 속성 패널이 같은 계산을 써서 손잡이와 선이 어긋나지 않습니다. 고치지 않은 선은 React Flow의 smoothstep과 같은 길입니다.
 */
import { getSmoothStepPath, Position } from '@xyflow/react';
import { LAYOUT, type ViewEdge, type ViewNode } from '@dsl/schema';
import { bendsProblem, type EdgeSide } from '@dsl/schema/edge-shape';
import { bendPoints, handleAnchor, pathPoints, pointAt, shifted, sideOfHandle, type EdgeBox, type EdgeGeometry, type EdgePoint } from '@dsl/validate/edge-shape';

const POSITION: Readonly<Record<EdgeSide, Position>> = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

/** 위로 도는 갈래의 꺾임 점: 출발 → 출발 상자 왼쪽 틈 → 길 높이 → 도착 위 → 도착 */
export function overRoutePoints(
  source: { x: number; y: number },
  target: { x: number; y: number },
  boxLeft: number,
  lane: number,
): [number, number][] {
  // 상자 사이 틈(phaseGap)의 가운데보다 조금 상자 쪽. 앞 상자에서 이 상자로 들어오는 갈래(오른쪽 30px)와 겹치지 않습니다.
  const gutterX = Math.min(source.x, boxLeft) - LAYOUT.phaseGap / 2 + 5;
  const laneY = target.y - lane;
  return [
    [source.x, source.y],
    [gutterX, source.y],
    [gutterX, laneY],
    [target.x, laneY],
    [target.x, target.y],
  ];
}

export type RoutedEdge = Pick<ViewEdge, 'sourceHandle' | 'targetHandle' | 'offset' | 'route' | 'shape'>;

/** origin은 출발 노드의 단계 상자(출발이 단계면 그 상자) 왼쪽 위입니다. */
export function edgeGeometry(edge: RoutedEdge, from: EdgeBox, to: EdgeBox, origin: EdgePoint): EdgeGeometry {
  const fromSide = sideOfHandle(edge.sourceHandle);
  const toSide = sideOfHandle(edge.targetHandle);
  const shape = edge.shape ?? {};
  const start = shifted(handleAnchor(from, edge.sourceHandle), from, fromSide, shape.fromShift);
  const end = shifted(handleAnchor(to, edge.targetHandle), to, toSide, shape.toShift);
  let points: EdgePoint[];
  let label: EdgePoint;
  if (shape.bends?.length && !bendsProblem({ fromSide, toSide, bends: shape.bends })) {
    points = bendPoints(start, fromSide, end, toSide, shape.bends, origin);
    label = pointAt(points, 50);
  } else if (edge.route === 'over') {
    points = overRoutePoints(start, end, origin.x, edge.offset ?? 20).map(([x, y]) => ({ x, y }));
    label = { x: (points[1]!.x + points[3]!.x) / 2, y: points[3]!.y };
  } else {
    const [path, x, y] = getSmoothStepPath({
      sourceX: start.x,
      sourceY: start.y,
      sourcePosition: POSITION[fromSide],
      targetX: end.x,
      targetY: end.y,
      targetPosition: POSITION[toSide],
      borderRadius: 0,
      offset: edge.offset ?? 20,
    });
    points = pathPoints(path);
    label = { x, y };
  }
  if (shape.labelAt !== undefined) label = pointAt(points, shape.labelAt);
  return { from, to, origin, fromSide, toSide, start, end, points, label };
}

/** 화면 노드와 캔버스 절대 자리로 상자를 만듭니다. */
export function edgeBox(node: ViewNode, at: { readonly x: number; readonly y: number }, size: { readonly width?: number | undefined; readonly height?: number | undefined } = {}): EdgeBox {
  return {
    type: node.type,
    x: at.x,
    y: at.y,
    width: size.width ?? node.width,
    height: size.height ?? node.height,
    ...(node.type === 'phase' ? { slots: node.feedbackInHandles } : {}),
  };
}
