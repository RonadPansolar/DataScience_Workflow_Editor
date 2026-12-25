import { bendsProblem } from '@dsl/schema/edge-shape';
import { defaultEdgeSides, edgeOffset, isDirectlyBelow, type RouteNode } from '@dsl/validate/edge-route';
import { bendPoints, pointAt } from '@dsl/validate/edge-shape';
import { LAYOUT, PHASE_INFO, PHASES, type Phase, type RoadmapFile, type RoadmapFileEdge, type Side } from './schema.ts';

// 로드맵 JSON과 작업 단계 페이지 속성으로 캔버스에 그릴 노드·엣지를 만듭니다.
// 배치는 라이브러리 scripts/build-index.ts의 기본 배치와 같은 규칙입니다.

export interface PageInfo {
  readonly path: string;
  readonly title: string;
  readonly description: string | null;
  readonly order: number | null;
  readonly status: string | null;
  readonly level: string | null;
  readonly outputs: readonly string[];
  readonly crispTask: string | null;
}

export type NodeKind = 'phase' | 'task' | 'decision' | 'deliverable';

export interface ViewNode {
  readonly id: string;
  readonly type: NodeKind;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly title: string;
  readonly description: string;
  readonly phase: Phase | null;
  readonly color: string;
  readonly parent: string | null;
  /** 단계: 1~6, 작업: 단계 안 순서 */
  readonly order: number | null;
  readonly status: string | null;
  readonly level: string | null;
  readonly optional: boolean;
  readonly outputs: readonly string[];
  readonly crispTask: string | null;
  readonly page: PageInfo | null;
  /** JSON에 좌표를 적었는지 */
  readonly placed: boolean;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface ViewEdge {
  readonly id: string;
  readonly type: RoadmapFileEdge['type'];
  readonly from: string;
  readonly to: string;
  readonly label: string | null;
  readonly fromSide: Side;
  readonly toSide: Side;
  readonly points: readonly Point[];
  readonly labelPoint: Point;
}

export interface RoadmapView {
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly nodes: readonly ViewNode[];
  readonly edges: readonly ViewEdge[];
  readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function phaseOf(roadmap: RoadmapFile, id: string): Phase | null {
  const node = roadmap.nodes.find((candidate) => candidate.id === id);
  if (!node) return null;
  if (node.type === 'phase') return node.phase;
  if (node.type === 'deliverable') return 'de';
  return phaseOf(roadmap, node.parent);
}

/** 라이브러리 build-index.ts의 기본 배치(LAYOUT)로 노드 자리를 셉니다. 작업·판단은 단계 상자 안 상대 좌표입니다. */
export function layoutRoadmap(roadmap: RoadmapFile, orderOf: (id: string) => number | null): Map<string, Rect> {
  const L = LAYOUT;
  const pos = new Map<string, Rect>();
  roadmap.nodes
    .filter((node) => node.type === 'phase')
    .forEach((node, i) => {
      if (node.type !== 'phase') return;
      pos.set(node.id, {
        x: node.x ?? i * (L.phaseWidth + L.phaseGap),
        y: node.y ?? 0,
        width: node.width ?? L.phaseWidth,
        height: node.height ?? L.phaseHeight,
      });
    });
  const maxOrder: Record<string, number> = {};
  for (const node of roadmap.nodes) {
    if (node.type !== 'task') continue;
    const order = orderOf(node.id) ?? 1;
    maxOrder[node.parent] = Math.max(maxOrder[node.parent] ?? 0, order);
    pos.set(node.id, { x: node.x ?? L.taskInsetX, y: node.y ?? L.taskTop + (order - 1) * L.taskStep, width: L.taskWidth, height: L.taskHeight });
  }
  const decisionsSeen: Record<string, number> = {};
  for (const node of roadmap.nodes) {
    if (node.type !== 'decision') continue;
    const slot = (maxOrder[node.parent] ?? 0) + (decisionsSeen[node.parent] ?? 0);
    decisionsSeen[node.parent] = (decisionsSeen[node.parent] ?? 0) + 1;
    pos.set(node.id, { x: node.x ?? L.taskInsetX, y: node.y ?? L.taskTop + slot * L.taskStep, width: L.taskWidth, height: L.taskHeight });
  }
  // 단계 상자 높이는 모두 같게, 가장 긴 단계에 맞춥니다.
  const bottomPad = L.phaseHeight - (L.taskTop + 4 * L.taskStep + L.taskHeight);
  let uniformHeight: number = L.phaseHeight;
  for (const node of roadmap.nodes) {
    if (node.type !== 'phase') continue;
    const kids = roadmap.nodes.filter((child) => (child.type === 'task' || child.type === 'decision') && child.parent === node.id);
    const bottoms = kids.map((child) => {
      const rect = pos.get(child.id);
      return rect ? rect.y + rect.height : 0;
    });
    uniformHeight = Math.max(uniformHeight, Math.max(0, ...bottoms) + bottomPad);
  }
  for (const node of roadmap.nodes) {
    if (node.type !== 'phase') continue;
    const rect = pos.get(node.id)!;
    rect.height = Math.max(node.height ?? 0, uniformHeight);
  }
  const deploy = roadmap.nodes.find((node) => node.type === 'phase' && node.phase === 'de');
  const deployRect = deploy ? pos.get(deploy.id) : undefined;
  let k = 0;
  for (const node of roadmap.nodes) {
    if (node.type !== 'deliverable') continue;
    pos.set(node.id, {
      x: node.x ?? (deployRect?.x ?? 0) + k * (L.deliverableWidth + L.deliverableGap),
      y: node.y ?? (deployRect?.y ?? 0) + (deployRect?.height ?? 0) + L.deliverableTop,
      width: L.deliverableWidth,
      height: L.deliverableHeight,
    });
    k++;
  }
  return pos;
}

function anchor(rect: Rect, side: Side, type: NodeKind, slot?: { index: number; count: number }): Point {
  const header = type === 'phase' ? 24 : rect.height / 2;
  switch (side) {
    case 'top':
      if (slot) return { x: rect.x + (rect.width * (slot.index + 1)) / (slot.count + 1), y: rect.y };
      return { x: rect.x + rect.width / 2, y: rect.y };
    case 'bottom':
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
    case 'left':
      return { x: rect.x, y: rect.y + header };
    case 'right':
      return { x: rect.x + rect.width, y: rect.y + header };
  }
}

/** 직각으로 꺾이는 선의 꼭짓점들(React Flow의 smoothstep과 비슷한 모양) */
export function routeOrthogonal(start: Point, startSide: Side, end: Point, endSide: Side, offset: number): Point[] {
  const sameX = Math.abs(start.x - end.x) < 0.5;
  const sameY = Math.abs(start.y - end.y) < 0.5;
  if (startSide === 'bottom' && endSide === 'top') {
    if (sameX && end.y > start.y) return [start, end];
    if (end.y > start.y) {
      const midY = (start.y + end.y) / 2;
      return [start, { x: start.x, y: midY }, { x: end.x, y: midY }, end];
    }
    const outY = start.y + offset;
    const inY = end.y - offset;
    const midX = (start.x + end.x) / 2;
    return [start, { x: start.x, y: outY }, { x: midX, y: outY }, { x: midX, y: inY }, { x: end.x, y: inY }, end];
  }
  if (startSide === 'right' && endSide === 'left') {
    if (sameY && end.x > start.x) return [start, end];
    if (end.x > start.x) {
      const midX = (start.x + end.x) / 2;
      return [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end];
    }
    const midY = (start.y + end.y) / 2;
    return [start, { x: start.x + offset, y: start.y }, { x: start.x + offset, y: midY }, { x: end.x - offset, y: midY }, { x: end.x - offset, y: end.y }, end];
  }
  if (startSide === 'top' && endSide === 'top') {
    const top = Math.min(start.y, end.y) - offset;
    return [start, { x: start.x, y: top }, { x: end.x, y: top }, end];
  }
  if (startSide === 'bottom' && endSide === 'bottom') {
    const bottom = Math.max(start.y, end.y) + offset;
    return [start, { x: start.x, y: bottom }, { x: end.x, y: bottom }, end];
  }
  if (startSide === 'left' && endSide === 'left') {
    const left = Math.min(start.x, end.x) - offset;
    return [start, { x: left, y: start.y }, { x: left, y: end.y }, end];
  }
  if (startSide === 'right' && endSide === 'right') {
    const right = Math.max(start.x, end.x) + offset;
    return [start, { x: right, y: start.y }, { x: right, y: end.y }, end];
  }
  // 그 밖의 조합: 나가는 쪽으로 조금 나간 뒤 가운데에서 꺾습니다.
  const out = (p: Point, side: Side): Point => {
    switch (side) {
      case 'top':
        return { x: p.x, y: p.y - offset };
      case 'bottom':
        return { x: p.x, y: p.y + offset };
      case 'left':
        return { x: p.x - offset, y: p.y };
      case 'right':
        return { x: p.x + offset, y: p.y };
    }
  };
  const a = out(start, startSide);
  const b = out(end, endSide);
  return [start, a, { x: b.x, y: a.y }, b, end];
}

function labelPointOf(points: readonly Point[]): Point {
  if (points.length === 1) return points[0]!;
  const i = Math.floor((points.length - 1) / 2);
  const a = points[i]!;
  const b = points[i + 1]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** 꼭짓점을 둥글게 이은 SVG 경로 */
export function roundedPath(points: readonly Point[], radius = 10): string {
  if (points.length === 0) return '';
  const first = points[0]!;
  let d = `M ${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const cur = points[i]!;
    const next = points[i + 1]!;
    const d1 = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const d2 = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.min(radius, d1 / 2, d2 / 2);
    if (r < 0.5) {
      d += ` L ${cur.x} ${cur.y}`;
      continue;
    }
    const a = { x: cur.x + ((prev.x - cur.x) / d1) * r, y: cur.y + ((prev.y - cur.y) / d1) * r };
    const b = { x: cur.x + ((next.x - cur.x) / d2) * r, y: cur.y + ((next.y - cur.y) / d2) * r };
    d += ` L ${a.x} ${a.y} Q ${cur.x} ${cur.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1]!;
  if (points.length > 1) d += ` L ${last.x} ${last.y}`;
  return d;
}

/** 로드맵 파일과 페이지 속성으로 캔버스 모델을 만듭니다. */
export function buildRoadmapView(roadmap: RoadmapFile, pageOf: (id: string) => PageInfo | null): RoadmapView {
  const rel = layoutRoadmap(roadmap, (id) => pageOf(id)?.order ?? null);
  const abs = new Map<string, Rect>();
  for (const node of roadmap.nodes) {
    const rect = rel.get(node.id);
    if (!rect) continue;
    if ((node.type === 'task' || node.type === 'decision') && rel.has(node.parent)) {
      const parent = rel.get(node.parent)!;
      abs.set(node.id, { ...rect, x: parent.x + rect.x, y: parent.y + rect.y });
    } else {
      abs.set(node.id, { ...rect });
    }
  }

  const nodes: ViewNode[] = [];
  const ordered = [
    ...roadmap.nodes.filter((node) => node.type === 'phase'),
    ...roadmap.nodes.filter((node) => node.type === 'task' || node.type === 'decision'),
    ...roadmap.nodes.filter((node) => node.type === 'deliverable'),
  ];
  for (const node of ordered) {
    const rect = abs.get(node.id);
    if (!rect) continue;
    const phase = phaseOf(roadmap, node.id);
    const color = phase ? PHASE_INFO[phase].color : '#64748b';
    const placed = node.x !== undefined || node.y !== undefined;
    const base = { id: node.id, ...rect, phase, color, placed };
    if (node.type === 'phase') {
      const page = pageOf(node.id);
      nodes.push({
        ...base,
        type: 'phase',
        title: node.title,
        description: node.description ?? page?.description ?? '',
        parent: null,
        order: PHASES.indexOf(node.phase) + 1,
        status: page?.status ?? null,
        level: null,
        optional: false,
        outputs: [],
        crispTask: PHASE_INFO[node.phase].en,
        page,
      });
    } else if (node.type === 'task') {
      const page = pageOf(node.id);
      nodes.push({
        ...base,
        type: 'task',
        title: page?.title ?? node.id,
        description: page?.description ?? '',
        parent: node.parent,
        order: page?.order ?? null,
        status: page?.status ?? null,
        level: page?.level ?? null,
        optional: node.optional ?? false,
        outputs: page?.outputs ?? [],
        crispTask: page?.crispTask ?? null,
        page,
      });
    } else {
      nodes.push({
        ...base,
        type: node.type,
        title: node.title,
        description: node.description,
        parent: node.type === 'decision' ? node.parent : null,
        order: null,
        status: null,
        level: null,
        optional: false,
        outputs: [],
        crispTask: null,
        page: null,
      });
    }
  }

  const typeOf = new Map(roadmap.nodes.map((node) => [node.id, node.type] as const));
  const column = (id: string) => {
    const phase = phaseOf(roadmap, id);
    return phase ? PHASES.indexOf(phase) : 0;
  };
  // 되돌아가는 엣지는 단계 상자 위쪽에 자리를 나눠 받습니다(먼 곳에서 오는 선이 왼쪽).
  const feedbackSlots = new Map<string, { index: number; count: number }>();
  const byTarget = new Map<string, RoadmapFileEdge[]>();
  for (const edge of roadmap.edges) {
    if (edge.type !== 'feedback') continue;
    const list = byTarget.get(edge.to) ?? [];
    list.push(edge);
    byTarget.set(edge.to, list);
  }
  for (const [target, list] of byTarget) {
    const sorted = [...list].sort((a, b) => Math.abs(column(b.from) - column(target)) - Math.abs(column(a.from) - column(target)));
    sorted.forEach((edge, index) => feedbackSlots.set(edge.id, { index, count: sorted.length }));
  }

  const placed = new Map<string, RouteNode>();
  for (const node of roadmap.nodes) {
    const rect = rel.get(node.id);
    if (rect) placed.set(node.id, { id: node.id, type: node.type, parent: node.type === 'task' || node.type === 'decision' ? node.parent : undefined, ...rect });
  }
  const edges: ViewEdge[] = [];
  for (const edge of roadmap.edges) {
    const a = abs.get(edge.from);
    const b = abs.get(edge.to);
    const fromType = typeOf.get(edge.from);
    const toType = typeOf.get(edge.to);
    if (!a || !b || !fromType || !toType) continue;
    const columns = column(edge.to) - column(edge.from);
    const [ds, dt] = defaultEdgeSides({ type: edge.type, label: edge.label, from: fromType, to: toType, columns, below: isDirectlyBelow(placed.get(edge.from), placed.get(edge.to), placed.values()) });
    const fromSide = edge.fromSide ?? ds;
    const toSide = edge.toSide ?? dt;
    const offset = edgeOffset(edge.type, fromSide, toSide, columns) ?? 20;
    const start = anchor(a, fromSide, fromType);
    const end = anchor(b, toSide, toType, edge.type === 'feedback' ? feedbackSlots.get(edge.id) : undefined);
    // 고친 모양(5.2)은 적은 자리대로, 나머지는 사이트의 꺾은 선과 비슷하게. 캔버스는 사이트 부품으로 그립니다(FlowCanvas).
    const source = roadmap.nodes.find((node) => node.id === edge.from);
    const origin = abs.get(source && 'parent' in source ? source.parent : edge.from) ?? a;
    const bent = edge.bends?.length && !bendsProblem(edge) ? bendPoints(start, fromSide, end, toSide, edge.bends, origin) : null;
    const points = bent ?? routeOrthogonal(start, fromSide, end, toSide, offset);
    edges.push({ id: edge.id, type: edge.type, from: edge.from, to: edge.to, label: edge.label ?? null, fromSide, toSide, points, labelPoint: edge.labelAt === undefined ? labelPointOf(points) : pointAt(points, edge.labelAt) });
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.width);
    maxY = Math.max(maxY, node.y + node.height);
  }
  for (const edge of edges) {
    for (const point of edge.points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }
  return {
    id: roadmap.id,
    title: roadmap.title,
    version: roadmap.version,
    nodes,
    edges,
    bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  };
}

/** 흐름 보기: 진행(sequence)·갈래(branch) 엣지를 따라 앞뒤로 닿는 노드와 엣지 */
export function flowFrom(view: RoadmapView, startId: string, direction: 'both' | 'forward' | 'backward'): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>([startId]);
  const edges = new Set<string>();
  // 단계에 들어오면 그 단계의 첫 작업으로 이어집니다(라이브러리 도달 검사와 같은 규칙).
  const firstTask = new Map<string, string>();
  const parentOfFirst = new Map<string, string>();
  for (const node of [...view.nodes].sort((a, b) => a.y - b.y)) {
    if (node.type === 'task' && node.parent && !firstTask.has(node.parent)) {
      firstTask.set(node.parent, node.id);
      parentOfFirst.set(node.id, node.parent);
    }
  }
  const walk = (forward: boolean) => {
    const queue = [startId];
    const seen = new Set<string>([startId]);
    const visit = (next: string) => {
      nodes.add(next);
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    };
    while (queue.length) {
      const id = queue.shift()!;
      const implicit = forward ? firstTask.get(id) : parentOfFirst.get(id);
      if (implicit) visit(implicit);
      for (const edge of view.edges) {
        if (edge.type === 'feedback') continue;
        const next = forward ? (edge.from === id ? edge.to : null) : edge.to === id ? edge.from : null;
        if (!next) continue;
        edges.add(edge.id);
        visit(next);
      }
    }
  };
  if (direction !== 'backward') walk(true);
  if (direction !== 'forward') walk(false);
  return { nodes, edges };
}
