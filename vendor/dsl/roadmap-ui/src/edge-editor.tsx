'use client';
/**
 * 캔버스 위에서 화살표 모양 고치기(로드맵 편집기 정책안 16.9)
 *
 * 고른 엣지 하나에 손잡이를 얹습니다: 양 끝(면과 붙는 자리), 가운데 구간(꺾이는 자리와 길이), 라벨.
 * <ReactFlow>의 자식으로 넣고, 끄는 동안의 모양은 onPreview로, 놓은 모양은 onCommit으로 한 번 알립니다(되돌리기 한 번).
 * 손잡이는 포인터로만 쓰고 화면 낭독기에는 숨깁니다. 끌지 않는 길(단추·숫자)은 쓰는 쪽의 패널이 맡습니다(16.1, WCAG 2.5.7).
 */
import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';
import { ViewportPortal, useReactFlow, useViewport } from '@xyflow/react';
import type { ViewEdge } from '@dsl/schema';
import { isSideHorizontal, type EdgeShape } from '@dsl/schema/edge-shape';
import {
  bendPoints,
  fullShape,
  moveEnd,
  nearestSide,
  percentNear,
  pullStraight,
  setBend,
  setLabelAt,
  simplifyPoints,
  type EdgeGeometry,
  type EdgePoint,
} from '@dsl/validate/edge-shape';
import { useEdgeGeometry } from './edges.tsx';

type Grip = { readonly kind: 'from' | 'to' | 'label' | 'pull' } | { readonly kind: 'bend'; readonly index: number };

/** 손잡이를 p까지 끌었을 때의 모양. g와 shape는 끌기 시작한 때의 것입니다. */
export function dragShape(grip: Grip, shape: EdgeShape, g: EdgeGeometry, p: EdgePoint): EdgeShape {
  switch (grip.kind) {
    case 'from':
    case 'to': {
      const { side, shift } = nearestSide(grip.kind === 'from' ? g.from : g.to, p);
      return moveEnd(shape, g, grip.kind, side, shift);
    }
    case 'label':
      return setLabelAt(shape, percentNear(g.points, p));
    case 'pull':
      return pullStraight(shape, g, isSideHorizontal(g.fromSide) ? p.y - g.origin.y : p.x - g.origin.x);
    case 'bend': {
      const full = fullShape(shape, g);
      const horizontal = ((grip.index + 1) % 2 === 0) === isSideHorizontal(full.fromSide);
      return setBend(full, g, grip.index, horizontal ? p.y - g.origin.y : p.x - g.origin.x);
    }
  }
}

interface Spot {
  readonly name: string;
  readonly grip: Grip;
  readonly at: EdgePoint;
  readonly cursor: string;
}

const far = (a: EdgePoint, b: EdgePoint, distance: number) => Math.hypot(a.x - b.x, a.y - b.y) >= distance;

/** 손잡이를 둘 자리. 라벨이나 끝점과 겹치면 구간의 1/4, 3/4 자리로 비킵니다. */
export function gripSpots(shape: EdgeShape, g: EdgeGeometry, hasLabel: boolean, room: number): Spot[] {
  const spots: Spot[] = [];
  const busy = [g.start, g.end, ...(hasLabel ? [g.label] : [])];
  const on = (a: EdgePoint, b: EdgePoint) => {
    const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    return at([0.5, 0.25, 0.75].find((t) => busy.every((p) => far(at(t), p, room))) ?? 0.5);
  };
  const line = simplifyPoints(g.points);
  if (line.length === 2) {
    if (far(line[0]!, line[1]!, room)) spots.push({ name: 'pull', grip: { kind: 'pull' }, at: on(line[0]!, line[1]!), cursor: isSideHorizontal(g.fromSide) ? 'ns-resize' : 'ew-resize' });
  } else {
    const full = fullShape(shape, g);
    const points = bendPoints(g.start, full.fromSide, g.end, full.toSide, full.bends, g.origin);
    full.bends.forEach((_, index) => {
      const a = points[index + 1]!;
      const b = points[index + 2]!;
      if (!far(a, b, 6)) return;
      spots.push({ name: `bend-${index}`, grip: { kind: 'bend', index }, at: on(a, b), cursor: a.x === b.x ? 'ew-resize' : 'ns-resize' });
    });
  }
  if (hasLabel) spots.push({ name: 'label', grip: { kind: 'label' }, at: g.label, cursor: 'grab' });
  spots.push({ name: 'from', grip: { kind: 'from' }, at: g.start, cursor: 'grab' }, { name: 'to', grip: { kind: 'to' }, at: g.end, cursor: 'grab' });
  return spots;
}

export interface EdgeShapeHandlesProps {
  /** 지금 그려진 엣지(끄는 동안의 모양까지) */
  readonly edge: ViewEdge;
  /** 저장된 모양 */
  readonly shape: EdgeShape;
  readonly onPreview: (shape: EdgeShape | null) => void;
  readonly onCommit: (shape: EdgeShape) => void;
}

const COLOR = 'var(--edge-handle, #0d9488)';
const HIT = 24;

export function EdgeShapeHandles({ edge, shape, onPreview, onCommit }: EdgeShapeHandlesProps) {
  const geometry = useEdgeGeometry(edge);
  const { zoom } = useViewport();
  const { screenToFlowPosition } = useReactFlow();
  const drag = useRef<{ grip: Grip; shape: EdgeShape; geometry: EdgeGeometry; next: EdgeShape | null; from: EdgePoint } | null>(null);

  // 끄는 도중의 Esc는 취소(16.2). 화면의 다른 Esc 동작(고르기 풀기)보다 먼저 받습니다.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      event.stopPropagation();
      drag.current = null;
      onPreview(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onPreview]);

  if (!geometry) return null;
  const point = (event: PointerEvent) => screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
  const down = (grip: Grip) => (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { grip, shape, geometry, next: null, from: { x: event.clientX, y: event.clientY } };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const now = drag.current;
    if (!now) return;
    // 4px은 움직여야 끌기입니다(16.2).
    if (!now.next && Math.hypot(event.clientX - now.from.x, event.clientY - now.from.y) < 4) return;
    const next = dragShape(now.grip, now.shape, now.geometry, point(event));
    if (JSON.stringify(next) === JSON.stringify(now.next)) return;
    now.next = next;
    onPreview(next);
  };
  const end = (commit: boolean) => () => {
    const now = drag.current;
    drag.current = null;
    if (!now?.next) return;
    onPreview(null);
    if (commit) onCommit(now.next);
  };

  return (
    <ViewportPortal>
      {gripSpots(shape, geometry, Boolean(edge.label), (HIT + 4) / zoom).map((spot) => {
        const isLabel = spot.name === 'label';
        const isEnd = spot.name === 'from' || spot.name === 'to';
        const width = isLabel ? Math.max(HIT, [...(edge.label ?? '')].length * 11 * zoom + 16) : HIT;
        const hit: CSSProperties = {
          position: 'absolute',
          left: 0,
          top: 0,
          width,
          height: HIT,
          display: 'grid',
          placeItems: 'center',
          transform: `translate(${spot.at.x}px, ${spot.at.y}px) scale(${1 / zoom}) translate(-50%, -50%)`,
          transformOrigin: '0 0',
          cursor: spot.cursor,
          pointerEvents: 'all',
          touchAction: 'none',
          // 내 연결선(zIndex 3)과 고른 노드(1000)보다 위
          zIndex: 2000 + (isEnd ? 2 : isLabel ? 0 : 1),
        };
        const mark: CSSProperties = isLabel
          ? { width: '100%', height: 20, border: `1.5px dashed ${COLOR}`, borderRadius: 5 }
          : {
              width: isEnd ? 12 : spot.cursor === 'ew-resize' ? 8 : 18,
              height: isEnd ? 12 : spot.cursor === 'ew-resize' ? 18 : 8,
              borderRadius: isEnd ? 999 : 4,
              background: isEnd ? COLOR : '#ffffff',
              border: `2px solid ${isEnd ? '#ffffff' : COLOR}`,
              boxShadow: '0 1px 3px rgb(0 0 0 / 0.35)',
            };
        return (
          <div
            key={spot.name}
            className="nodrag nopan"
            data-edge-handle={spot.name}
            aria-hidden="true"
            style={hit}
            onPointerDown={down(spot.grip)}
            onPointerMove={move}
            onPointerUp={end(true)}
            onPointerCancel={end(false)}
            onClick={(event) => event.stopPropagation()}
          >
            <div style={mark} />
          </div>
        );
      })}
    </ViewportPortal>
  );
}
