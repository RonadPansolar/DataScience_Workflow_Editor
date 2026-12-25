import { PHASES, type RoadmapView as SiteView, type ViewEdge as SiteEdge } from '@dsl/schema';
import type { EdgeShape } from '@dsl/schema/edge-shape';
import { edgeBox, edgeGeometry } from '@dsl/roadmap-ui';
import { edgeOffset, viewShape } from '@dsl/validate/edge-route';
import { sideOfHandle, type EdgeGeometry } from '@dsl/validate/edge-shape';

// 엣지가 캔버스에서 실제로 지나는 자리(정책안 5.2, 16.9). 사이트 화면 데이터와 공용 부품의 계산을 그대로 써서
// 캔버스의 손잡이, 속성 패널의 숫자, 라벨 바로 고치기 자리가 그려진 선과 어긋나지 않습니다.

/** 화면 데이터의 엣지 하나가 지나는 자리. 노드가 없으면 null */
export function geometryOf(view: SiteView, edge: SiteEdge): EdgeGeometry | null {
  const nodes = new Map(view.nodes.map((node) => [node.id, node]));
  const from = nodes.get(edge.source);
  const to = nodes.get(edge.target);
  if (!from || !to) return null;
  const parentOf = (node: typeof from) => ('parent' in node ? nodes.get(node.parent) : undefined);
  const at = (node: typeof from) => {
    const parent = parentOf(node);
    return { x: node.x + (parent?.x ?? 0), y: node.y + (parent?.y ?? 0) };
  };
  return edgeGeometry(edge, edgeBox(from, at(from)), edgeBox(to, at(to)), at(parentOf(from) ?? from));
}

/** 끄는 동안의 모양을 얹은 엣지. 놓은 뒤에는 라이브러리의 routeEdges가 같은 값을 냅니다. */
export function withDraftShape(view: SiteView, edge: SiteEdge, shape: EdgeShape): SiteEdge {
  const extra = viewShape(shape);
  const { shape: _old, route, ...rest } = edge;
  if (!shape.fromSide || !shape.toSide) return { ...rest, ...(route ? { route } : {}), ...(extra ? { shape: extra } : {}) };
  const column = (id: string) => {
    const node = view.nodes.find((item) => item.id === id);
    return node ? PHASES.indexOf(node.type === 'deliverable' ? 'de' : node.phase) : 0;
  };
  const sourceHandle = `${shape.fromSide}-out`;
  const targetHandle = `${shape.toSide}-in`;
  return {
    ...rest,
    sourceHandle,
    targetHandle,
    offset: edgeOffset(edge.type, sideOfHandle(sourceHandle), sideOfHandle(targetHandle), column(edge.target) - column(edge.source)),
    ...(extra ? { shape: extra } : {}),
  };
}
