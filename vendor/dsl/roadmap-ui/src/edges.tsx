'use client';
/**
 * 로드맵 엣지 부품(로드맵 편집기 정책안 5.2)
 *
 * 꺾은 선은 React Flow의 smoothstep을 그대로 쓰고, 두 가지만 따로 그립니다.
 *  - 앞 단계로 되돌아가는 판단 갈래(화면 데이터의 route: 'over'): 출발 상자 왼쪽 틈으로 올라가 상자들 위로 지나 도착 단계 상자 위쪽으로
 *  - 모양을 고친 선(화면 데이터의 shape): 붙는 자리, 꺾이는 자리, 라벨 자리를 적은 대로
 * 쓰는 쪽은 <ReactFlow edgeTypes={edgeTypes}>로 넣습니다. 넣지 않으면 그 선도 보통 꺾은 선으로 그려집니다.
 */
import { memo } from 'react';
import { BaseEdge, SmoothStepEdge, useInternalNode, type Edge, type EdgeProps, type InternalNode, type SmoothStepPathOptions } from '@xyflow/react';
import type { ViewEdge, ViewNode } from '@dsl/schema';
import type { EdgeGeometry } from '@dsl/validate/edge-shape';
import { edgeBox, edgeGeometry, type RoutedEdge } from './geometry.ts';

/** toFlowEdge가 따로 그릴 엣지에 붙이는 표시 */
export interface RoutedEdgeData extends Record<string, unknown> {
  readonly route?: 'over';
  /** 위로 도는 갈래: 상자 위 끝에서 길까지의 높이 */
  readonly lane?: number;
  readonly shape?: NonNullable<ViewEdge['shape']>;
}

const RADIUS = 12;

/** 가로·세로로만 꺾이는 점들을 모서리를 둥글린 SVG 경로로 잇습니다. */
export function roundedPath(points: readonly (readonly [number, number])[], radius = RADIUS): string {
  if (points.length === 0) return '';
  const [first] = points;
  let d = `M ${first![0]},${first![1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [px, py] = points[i - 1]!;
    const [cx, cy] = points[i]!;
    const [nx, ny] = points[i + 1]!;
    const before = Math.hypot(cx - px, cy - py);
    const after = Math.hypot(nx - cx, ny - cy);
    const r = Math.min(radius, before / 2, after / 2);
    if (r <= 0) {
      d += ` L ${cx},${cy}`;
      continue;
    }
    const ax = cx - ((cx - px) / before) * r;
    const ay = cy - ((cy - py) / before) * r;
    const bx = cx + ((nx - cx) / after) * r;
    const by = cy + ((ny - cy) / after) * r;
    d += ` L ${ax},${ay} Q ${cx},${cy} ${bx},${by}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L ${last[0]},${last[1]}`;
}

const viewNodeOf = (node: InternalNode | undefined): ViewNode | undefined => (node?.data as { node?: ViewNode } | undefined)?.node;

/** 캔버스에 그려진 두 노드의 지금 자리로 엣지가 지나는 자리를 계산합니다(노드를 끄는 동안에도 따라감). ReactFlowProvider 안에서만 씁니다. */
export function useEdgeGeometry(edge: (RoutedEdge & { readonly source: string; readonly target: string }) | null): EdgeGeometry | null {
  const source = useInternalNode(edge?.source ?? '');
  const target = useInternalNode(edge?.target ?? '');
  const box = useInternalNode(source?.parentId ?? edge?.source ?? '');
  const from = viewNodeOf(source);
  const to = viewNodeOf(target);
  if (!edge || !source || !target || !from || !to) return null;
  return edgeGeometry(
    edge,
    edgeBox(from, source.internals.positionAbsolute, { width: source.width, height: source.height }),
    edgeBox(to, target.internals.positionAbsolute, { width: target.width, height: target.height }),
    (box ?? source).internals.positionAbsolute,
  );
}

/** smoothstep 자리에 넣는 엣지: 위로 도는 갈래와 모양을 고친 선만 따로 그리고 나머지는 React Flow의 smoothstep 그대로 */
type StepEdgeProps = EdgeProps<Edge<Record<string, unknown>, 'smoothstep'>> & { readonly pathOptions?: SmoothStepPathOptions };

function RoutedStepEdge(props: StepEdgeProps & { readonly routed: RoutedEdgeData }) {
  const { routed } = props;
  const geometry = useEdgeGeometry({
    source: props.source,
    target: props.target,
    sourceHandle: props.sourceHandleId ?? 'right-out',
    targetHandle: props.targetHandleId ?? 'left-in',
    offset: routed.route === 'over' ? routed.lane : props.pathOptions?.offset,
    route: routed.route,
    shape: routed.shape,
  });
  if (!geometry) return <SmoothStepEdge {...props} />;
  return (
    <BaseEdge
      id={props.id}
      path={roundedPath(geometry.points.map((p) => [p.x, p.y] as const))}
      label={props.label}
      labelX={geometry.label.x}
      labelY={geometry.label.y}
      labelStyle={props.labelStyle}
      labelShowBg={props.labelShowBg}
      labelBgStyle={props.labelBgStyle}
      labelBgPadding={props.labelBgPadding}
      labelBgBorderRadius={props.labelBgBorderRadius}
      markerStart={props.markerStart}
      markerEnd={props.markerEnd}
      style={props.style}
      interactionWidth={props.interactionWidth}
    />
  );
}

export const RoadmapStepEdge = memo(function RoadmapStepEdge(props: StepEdgeProps) {
  const routed = props.data as RoutedEdgeData | undefined;
  return routed?.route === 'over' || routed?.shape ? <RoutedStepEdge {...props} routed={routed} /> : <SmoothStepEdge {...props} />;
});

/** <ReactFlow edgeTypes={edgeTypes}> */
export const edgeTypes = { smoothstep: RoadmapStepEdge } as const;
