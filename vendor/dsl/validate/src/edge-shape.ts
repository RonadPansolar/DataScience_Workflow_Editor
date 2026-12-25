/**
 * 화살표 모양의 경로 계산과 고치기(로드맵 편집기 정책안 5.2 "선 모양", 16.9)
 *
 * 화면(React Flow)을 모르는 순수 함수입니다. 선은 가로·세로로만 가고, 구간은 0(출발에 붙은 구간)부터 셉니다.
 * 가운데 구간 i(1부터)의 자리가 bends[i - 1]입니다. 라이브러리 사이트의 작업자 모드와 편집기 웹앱의 관리자 모드가 함께 씁니다.
 */
import { EDGE_SHAPE_LIMITS, EDGE_STEP, bendsProblem, cleanEdgeShape, isSideHorizontal, type EdgeShape, type EdgeSide } from '@dsl/schema/edge-shape';

export interface EdgePoint {
  readonly x: number;
  readonly y: number;
}

/** 노드의 캔버스 자리와 크기 */
export interface EdgeBox {
  readonly type: 'phase' | 'task' | 'decision' | 'deliverable';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 단계 상자 위쪽의 되돌아가기 손잡이 수(top-in-0 …) */
  readonly slots?: number | undefined;
}

/** 손잡이(6px 점)가 테두리 밖으로 나온 만큼. 선은 손잡이의 바깥 끝에서 시작합니다. */
const HANDLE_OUT = 3;
/** 단계 상자의 왼쪽·오른쪽 손잡이는 제목줄 높이에 있습니다. */
const PHASE_SIDE_TOP = 24;
/** 모서리에 붙지 않게 남기는 거리 */
const CORNER = 10;
/** 나온 뒤, 들어가기 전에 곧게 가는 가장 짧은 거리(단계 상자 안쪽 여백 20px 안에서 돌 수 있게) */
const LEAD = 10;

export const snapStep = (value: number): number => Math.round(value / EDGE_STEP) * EDGE_STEP || 0;
const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), Math.max(min, max));

/** 그 면의 기준 자리(옮기지 않았을 때 붙는 곳) */
export function sideAnchor(box: EdgeBox, side: EdgeSide): EdgePoint {
  const midX = box.x + box.width / 2;
  const midY = box.y + (box.type === 'phase' ? PHASE_SIDE_TOP : box.height / 2);
  if (side === 'top') return { x: midX, y: box.y - HANDLE_OUT };
  if (side === 'bottom') return { x: midX, y: box.y + box.height + HANDLE_OUT };
  if (side === 'left') return { x: box.x - HANDLE_OUT, y: midY };
  return { x: box.x + box.width + HANDLE_OUT, y: midY };
}

/** 손잡이 이름(left-out, top-in, top-in-2)의 면 */
export const sideOfHandle = (handle: string): EdgeSide => handle.split('-')[0] as EdgeSide;

/** 손잡이 이름의 자리. top-in-<k>는 단계 상자 위쪽을 나눠 쓰는 되돌아가기 자리입니다. */
export function handleAnchor(box: EdgeBox, handle: string): EdgePoint {
  const base = sideAnchor(box, sideOfHandle(handle));
  const slot = /^top-in-(\d+)$/.exec(handle);
  return slot ? { x: box.x + ((Number(slot[1]) + 1) / ((box.slots ?? 1) + 1)) * box.width, y: base.y } : base;
}

/** 면을 따라 옮길 수 있는 범위(기준 자리에서) */
export function shiftRange(box: EdgeBox, side: EdgeSide): { min: number; max: number } {
  const at = sideAnchor(box, side);
  const [low, high] = isSideHorizontal(side) ? [box.y - at.y, box.y + box.height - at.y] : [box.x - at.x, box.x + box.width - at.x];
  return { min: Math.ceil((low + CORNER) / EDGE_STEP) * EDGE_STEP || 0, max: Math.floor((high - CORNER) / EDGE_STEP) * EDGE_STEP || 0 };
}

/** 면을 따라 옮긴 자리(면 밖으로 나가지 않음) */
export function shifted(at: EdgePoint, box: EdgeBox, side: EdgeSide, shift = 0): EdgePoint {
  if (!shift) return at;
  if (isSideHorizontal(side)) return { x: at.x, y: clamp(at.y + shift, box.y + CORNER, box.y + box.height - CORNER) };
  return { x: clamp(at.x + shift, box.x + CORNER, box.x + box.width - CORNER), y: at.y };
}

const outward = (side: EdgeSide): 1 | -1 => (side === 'right' || side === 'bottom' ? 1 : -1);
/** 면에서 바깥으로 lead 이상 나간 자리로 맞춥니다. */
function keepOutside(value: number, edge: number, side: EdgeSide, lead: number): number {
  return outward(side) === 1 ? Math.max(value, edge + lead) : Math.min(value, edge - lead);
}
const along = (p: EdgePoint, side: EdgeSide): number => (isSideHorizontal(side) ? p.x : p.y);

/**
 * 적은 꺾임으로 경로의 점을 만듭니다. 점의 수는 늘 bends.length + 3이라 구간 번호가 bends와 맞습니다(겹친 점을 지우지 않음).
 * 노드를 옮겨 꺾임이 노드 안으로 들어가면 바로 바깥에서 꺾습니다.
 */
export function bendPoints(start: EdgePoint, fromSide: EdgeSide, end: EdgePoint, toSide: EdgeSide, bends: readonly number[], origin: EdgePoint): EdgePoint[] {
  const firstH = isSideHorizontal(fromSide);
  const horizontal = (segment: number) => (segment % 2 === 0) === firstH;
  const at: number[] = [firstH ? start.y : start.x, ...bends.map((b, i) => b + (horizontal(i + 1) ? origin.y : origin.x)), isSideHorizontal(toSide) ? end.y : end.x];
  const last = at.length - 2;
  if (bends.length > 1 || last === 1) at[last] = keepOutside(at[last]!, along(end, toSide), toSide, LEAD);
  if (bends.length) at[1] = keepOutside(at[1]!, along(start, fromSide), fromSide, LEAD);
  const points: EdgePoint[] = [start];
  for (let i = 0; i < at.length - 1; i++) points.push(horizontal(i) ? { x: at[i + 1]!, y: at[i]! } : { x: at[i]!, y: at[i + 1]! });
  points.push(end);
  return points;
}

const EPS = 0.01;
const same = (a: number, b: number) => Math.abs(a - b) < EPS;

/** 겹친 점과 한 줄에 놓인 점을 지웁니다. */
export function simplifyPoints(points: readonly EdgePoint[]): EdgePoint[] {
  const out: EdgePoint[] = [];
  for (const p of points) {
    const a = out.at(-1);
    if (a && same(a.x, p.x) && same(a.y, p.y)) continue;
    const b = out.at(-2);
    if (a && b && ((same(a.x, b.x) && same(a.x, p.x)) || (same(a.y, b.y) && same(a.y, p.y)))) out.pop();
    out.push(p);
  }
  return out;
}

/** SVG 경로 글(M·L·Q의 절대 좌표만)에서 점을 읽습니다. React Flow의 꺾은 선을 모양 고치기의 시작점으로 쓸 때 씁니다. */
export function pathPoints(d: string): EdgePoint[] {
  const numbers = (d.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []).map(Number);
  const points: EdgePoint[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i]!, y: numbers[i + 1]! });
  return simplifyPoints(points);
}

export function pathLength(points: readonly EdgePoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  return total;
}

/** 출발에서 percent%만큼 간 자리 */
export function pointAt(points: readonly EdgePoint[], percent: number): EdgePoint {
  let left = (pathLength(points) * percent) / 100;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > 0 && left <= length) return { x: a.x + ((b.x - a.x) * left) / length, y: a.y + ((b.y - a.y) * left) / length };
    left -= length;
  }
  return points.at(-1) ?? { x: 0, y: 0 };
}

/** 선에서 p에 가장 가까운 자리가 출발에서 몇 %인지(정수) */
export function percentNear(points: readonly EdgePoint[], p: EdgePoint): number {
  const total = pathLength(points);
  if (!total) return 50;
  let best = { distance: Infinity, at: 0 };
  let gone = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > 0) {
      const t = clamp(((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (length * length), 0, 1);
      const distance = Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.y - (a.y + (b.y - a.y) * t));
      if (distance < best.distance - EPS) best = { distance, at: gone + length * t };
    }
    gone += length;
  }
  return clamp(Math.round((best.at / total) * 100), 0, 100);
}

/* ------------------------------------------------------------------ */
/* 모양 고치기                                                           */
/* ------------------------------------------------------------------ */

/** 지금 그려진 선(자동이든 고친 것이든) */
export interface EdgeGeometry {
  readonly from: EdgeBox;
  readonly to: EdgeBox;
  /** bends를 세는 기준: 출발 노드의 단계 상자 왼쪽 위 */
  readonly origin: EdgePoint;
  readonly fromSide: EdgeSide;
  readonly toSide: EdgeSide;
  readonly start: EdgePoint;
  readonly end: EdgePoint;
  readonly points: readonly EdgePoint[];
  readonly label: EdgePoint;
}

/** 모든 값을 적은 모양: 자동으로 그린 선을 그대로 옮겨 적은 것(10px에 맞춤). 여기서부터 고칩니다. */
export type FullShape = EdgeShape & { readonly fromSide: EdgeSide; readonly toSide: EdgeSide; readonly bends: readonly number[] };

/** 노드에 가려 밀려난 꺾임을 실제로 그려진 자리로 맞춥니다(저장한 값과 보이는 자리가 어긋나지 않게). */
function inPlace(full: FullShape, g: EdgeGeometry): FullShape {
  const points = bendPoints(g.start, full.fromSide, g.end, full.toSide, full.bends, g.origin);
  const fromH = isSideHorizontal(full.fromSide);
  return { ...full, bends: full.bends.map((_, i) => ((i % 2 === 1) === fromH ? snapStep(points[i + 1]!.y - g.origin.y) : snapStep(points[i + 1]!.x - g.origin.x))) };
}

export function fullShape(shape: EdgeShape, g: EdgeGeometry): FullShape {
  if (shape.fromSide && shape.toSide && shape.bends?.length && !bendsProblem(shape)) return inPlace(shape as FullShape, g);
  const fromH = isSideHorizontal(g.fromSide);
  const toH = isSideHorizontal(g.toSide);
  const points = simplifyPoints(g.points);
  const segments: { h: boolean; at: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const h = same(points[i - 1]!.y, points[i]!.y);
    segments.push({ h, at: h ? points[i]!.y : points[i]!.x });
  }
  // 첫 구간과 마지막 구간은 붙는 면의 방향이어야 합니다. 길이 0으로 사라진 구간은 되살립니다.
  if (!segments.length || segments[0]!.h !== fromH) segments.unshift({ h: fromH, at: fromH ? g.start.y : g.start.x });
  if (segments.at(-1)!.h !== toH) segments.push({ h: toH, at: toH ? g.end.y : g.end.x });
  if (segments.length === 1) {
    // 곧은 선: 가운데에 길이 0인 구간을 둡니다.
    const mid = fromH ? (g.start.x + g.end.x) / 2 : (g.start.y + g.end.y) / 2;
    segments.push({ h: !fromH, at: mid }, { h: toH, at: toH ? g.end.y : g.end.x });
  }
  const bends = segments.slice(1, -1).map((s) => snapStep(s.at - (s.h ? g.origin.y : g.origin.x)));
  const shiftOf = (box: EdgeBox, side: EdgeSide, p: EdgePoint) => {
    const base = sideAnchor(box, side);
    return snapStep(isSideHorizontal(side) ? p.y - base.y : p.x - base.x);
  };
  return { ...cleanEdgeShape({ ...shape, fromShift: shiftOf(g.from, g.fromSide, g.start), toShift: shiftOf(g.to, g.toSide, g.end) }), fromSide: g.fromSide, toSide: g.toSide, bends };
}

/**
 * 끝점을 옮기기. 같은 면이면 그 면을 따라 미끄러뜨리고(꺾임은 그대로), 다른 면이면 새 면에 맞춰 꺾임을 다시 자동으로 그립니다.
 * 반대쪽 끝은 지금 붙은 자리에 그대로 둡니다.
 */
export function moveEnd(shape: EdgeShape, g: EdgeGeometry, end: 'from' | 'to', side: EdgeSide, shift = 0): EdgeShape {
  const full = fullShape(shape, g);
  if (side === (end === 'from' ? full.fromSide : full.toSide)) return setShift(full, end, shift);
  return cleanEdgeShape({ ...full, ...(end === 'from' ? { fromSide: side, fromShift: shift } : { toSide: side, toShift: shift }), bends: undefined });
}

/** 엣지에서 모양 필드만 */
export const shapeOf = (edge: EdgeShape): EdgeShape => cleanEdgeShape({ fromSide: edge.fromSide, toSide: edge.toSide, fromShift: edge.fromShift, toShift: edge.toShift, bends: edge.bends, labelAt: edge.labelAt });

/** 엣지의 모양 필드를 shape로 바꿉니다(없는 필드는 지움). */
export function withShape<T extends EdgeShape>(edge: T, shape: EdgeShape): T {
  const { fromSide: _a, toSide: _b, fromShift: _c, toShift: _d, bends: _e, labelAt: _f, ...rest } = edge;
  return { ...rest, ...cleanEdgeShape(shape) } as T;
}

/** 붙는 자리를 면을 따라 옮기기. 꺾임은 그대로 둡니다. */
export function setShift(shape: EdgeShape, end: 'from' | 'to', shift: number): EdgeShape {
  return cleanEdgeShape({ ...shape, ...(end === 'from' ? { fromShift: snapStep(shift) } : { toShift: snapStep(shift) }) });
}

/** 가운데 구간 하나를 옮기기(value는 origin 기준). 노드 안으로는 들어가지 않습니다. */
export function setBend(full: FullShape, g: EdgeGeometry, index: number, value: number): FullShape {
  const limit = EDGE_SHAPE_LIMITS.coordinate;
  return inPlace({ ...full, bends: full.bends.map((b, i) => (i === index ? clamp(snapStep(value), -limit, limit) : b)) }, g);
}

export function setLabelAt(shape: EdgeShape, percent: number | null): EdgeShape {
  return cleanEdgeShape({ ...shape, labelAt: percent === null ? undefined : clamp(Math.round(percent), 0, 100) });
}

/** 곧은 선의 가운데를 옆으로 끌어 ㄷ 모양으로 만들기(value는 origin 기준) */
export function pullStraight(shape: EdgeShape, g: EdgeGeometry, value: number): FullShape {
  const h = isSideHorizontal(g.fromSide);
  const o = h ? g.origin.x : g.origin.y;
  const a = along(g.start, g.fromSide);
  const b = along(g.end, g.toSide);
  const direction = b >= a ? 1 : -1;
  const base = fullShape({ ...shape, bends: undefined }, g);
  return { ...base, bends: [snapStep(a + direction * LEAD - o), snapStep(value), snapStep(b - direction * 2 * LEAD - o)] };
}

export const canAddBend = (full: FullShape): boolean => full.bends.length + 2 <= EDGE_SHAPE_LIMITS.bends;
/** 꺾임 두 개를 더하기: 가장 긴 구간의 가운데에 40px 턱을 만듭니다. */
export function addBend(full: FullShape, g: EdgeGeometry): FullShape {
  if (!canAddBend(full)) return full;
  const points = bendPoints(g.start, full.fromSide, g.end, full.toSide, full.bends, g.origin);
  let longest = 0;
  let length = -1;
  for (let i = 1; i < points.length; i++) {
    const size = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
    if (size > length + EPS) [longest, length] = [i - 1, size];
  }
  const a = points[longest]!;
  const b = points[longest + 1]!;
  const h = (longest % 2 === 0) === isSideHorizontal(full.fromSide);
  const at = snapStep(h ? a.y - g.origin.y : a.x - g.origin.x);
  const mid = snapStep(h ? (a.x + b.x) / 2 - g.origin.x : (a.y + b.y) / 2 - g.origin.y);
  const bends = [...full.bends];
  // 마지막 구간의 자리는 도착이 정하므로 앞쪽을 턱으로, 나머지는 뒤쪽을 턱으로 만듭니다.
  if (longest === full.bends.length + 1) bends.push(at + 40, mid);
  else bends.splice(longest, 0, mid, at + 40);
  return { ...full, bends };
}

export const canRemoveBend = (full: FullShape): boolean => full.bends.length >= 2 && !bendsProblem({ ...full, bends: full.bends.slice(2) });
/** 꺾임 두 개를 줄이기: 줄였을 때 선이 가장 적게 달라지는 이웃한 두 개를 뺍니다. */
export function removeBend(full: FullShape, g: EdgeGeometry): FullShape {
  if (!canRemoveBend(full)) return full;
  const length = pathLength(bendPoints(g.start, full.fromSide, g.end, full.toSide, full.bends, g.origin));
  let best: { bends: number[]; change: number } | null = null;
  for (let i = 0; i + 1 < full.bends.length; i++) {
    const bends = full.bends.filter((_, k) => k !== i && k !== i + 1);
    const change = Math.abs(pathLength(bendPoints(g.start, full.fromSide, g.end, full.toSide, bends, g.origin)) - length);
    if (!best || change < best.change - EPS) best = { bends, change };
  }
  return best ? { ...full, bends: best.bends } : full;
}

/** 끝점을 끌 때: 포인터에서 가장 가까운 면과 그 면을 따라 옮긴 거리 */
export function nearestSide(box: EdgeBox, p: EdgePoint): { side: EdgeSide; shift: number } {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const inX = clamp(p.x, box.x, right);
  const inY = clamp(p.y, box.y, bottom);
  const distances: [EdgeSide, number][] = [
    ['top', Math.hypot(p.x - inX, p.y - box.y)],
    ['right', Math.hypot(p.x - right, p.y - inY)],
    ['bottom', Math.hypot(p.x - inX, p.y - bottom)],
    ['left', Math.hypot(p.x - box.x, p.y - inY)],
  ];
  const [side] = distances.reduce((a, b) => (b[1] < a[1] - EPS ? b : a));
  const base = sideAnchor(box, side);
  const range = shiftRange(box, side);
  return { side, shift: clamp(snapStep(isSideHorizontal(side) ? p.y - base.y : p.x - base.x), range.min, range.max) };
}
