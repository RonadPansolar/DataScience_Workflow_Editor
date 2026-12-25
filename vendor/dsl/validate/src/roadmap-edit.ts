/**
 * 작업자 편집(로드맵 편집기 정책안 24.4~24.6): 탭 저장 형식의 변환, 정본(기준), 새 id, 그릴 자리
 * 검사·다시 얹기·파일 만들기는 roadmap-edit-check.ts(사이트는 편집을 시작할 때 늦게 불러옴, 24.9의 8).
 *
 * 라이브러리 사이트의 작업자 모드(lib/roadmap-session.ts, components/roadmap/)와 편집기 웹앱의 "작업자 편집 가져오기"가
 * 같은 코드를 씁니다. Zod를 쓰지 않습니다(파일의 스키마 검사는 @dsl/schema/roadmap-edit).
 * 규칙 번호와 문장은 정책안 12.4를 따르고, 엣지 끝점은 edges.ts(5.1 표)를 씁니다.
 */
import {
  MY_PREFIX,
  ROADMAP_EDIT_LIMITS,
  type RoadmapEditEdge,
  type RoadmapEditNode,
  type RoadmapEditOverlay,
  type RoadmapEditPosition,
} from '@dsl/schema/roadmap-edit-format';
import { readEdgeShape } from '@dsl/schema/edge-shape';
import type { EdgeGraphEdge, EdgeGraphNode, EdgeType } from './edges.ts';

/* ------------------------------------------------------------------ */
/* 탭 저장 형식(24.4): { schema, roadmapVersion, past, present, future } */
/* ------------------------------------------------------------------ */

/** sessionStorage 키(11.3). 지금 임시 편집과 같은 키를 이어 씁니다. */
export const ROADMAP_SESSION_KEY = 'dsl:roadmap:crisp-dm:session';
export const ROADMAP_SESSION_SCHEMA = 2;
/** 되돌리기 기록은 탭마다 최근 100번(24.3) */
export const ROADMAP_HISTORY_LIMIT = 100;

export const EMPTY_ROADMAP_EDIT: RoadmapEditOverlay = Object.freeze({
  positions: Object.freeze({}),
  hidden: Object.freeze({ nodes: Object.freeze([]), edges: Object.freeze([]) }),
  nodes: Object.freeze([]),
  edges: Object.freeze([]),
}) as RoadmapEditOverlay;

export interface RoadmapEditSession {
  readonly schema: typeof ROADMAP_SESSION_SCHEMA;
  readonly roadmapVersion: number;
  readonly past: readonly RoadmapEditOverlay[];
  readonly present: RoadmapEditOverlay;
  readonly future: readonly RoadmapEditOverlay[];
}

export function isEmptyRoadmapEdit(edit: RoadmapEditOverlay): boolean {
  return Object.keys(edit.positions).length === 0 && edit.hidden.nodes.length === 0 && edit.hidden.edges.length === 0 && edit.nodes.length === 0 && edit.edges.length === 0;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);
const strings = (value: unknown, max: number): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').slice(0, max) : []);
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MY_ID = /^my-[a-z0-9]+(?:-[a-z0-9]+)*$/;

function positionsOf(value: unknown): Record<string, RoadmapEditPosition> {
  const out: Record<string, RoadmapEditPosition> = {};
  if (!isRecord(value)) return out;
  for (const [id, p] of Object.entries(value).slice(0, ROADMAP_EDIT_LIMITS.positions)) {
    if (isRecord(p) && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      out[id] = { x: Math.round(p.x), y: Math.round(p.y), p: typeof p.p === 'string' ? p.p : '' };
    }
  }
  return out;
}

function nodeOf(value: unknown): RoadmapEditNode | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !MY_ID.test(value.id)) return null;
  const title = typeof value.title === 'string' ? value.title.slice(0, ROADMAP_EDIT_LIMITS.title) : '';
  const description = typeof value.description === 'string' ? value.description.slice(0, ROADMAP_EDIT_LIMITS.description) : '';
  const at = { ...(isInt(value.x) ? { x: value.x } : {}), ...(isInt(value.y) ? { y: value.y } : {}) };
  if (value.type === 'decision' && typeof value.parent === 'string') return { id: value.id, type: 'decision', parent: value.parent, title, description, ...at };
  if (value.type === 'deliverable') return { id: value.id, type: 'deliverable', title, description, ...at };
  return null;
}

const EDGE_TYPES: readonly EdgeType[] = ['sequence', 'feedback', 'branch'];

function edgeOf(value: unknown, legacy: boolean): RoadmapEditEdge | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.from !== 'string' || typeof value.to !== 'string') return null;
  // 지금 형식(schema 1)의 내 연결선은 종류가 없으므로 sequence로 옮깁니다(24.4). 5.1에 어긋나면 지우지 않고 경고로만 보입니다.
  const type = legacy ? 'sequence' : EDGE_TYPES.find((t) => t === value.type);
  if (!type) return null;
  const label = typeof value.label === 'string' && value.label.trim() ? value.label.trim().slice(0, ROADMAP_EDIT_LIMITS.label) : undefined;
  return { id: value.id, type, from: value.from, to: value.to, ...(label ? { label } : {}), ...readEdgeShape(value) };
}

/**
 * 탭 저장소의 겹침 하나를 읽습니다. 모양이 틀린 항목은 버립니다(탭 저장은 이 사이트만 쓰므로 거부하지 않음).
 * legacy가 참이면 지금 형식(schema 1: positions, hidden: string[], edges: {id, from, to}[])으로 읽어 바꿉니다.
 */
export function readRoadmapEdit(value: unknown, legacy = false): RoadmapEditOverlay {
  if (!isRecord(value)) return EMPTY_ROADMAP_EDIT;
  const hidden = legacy
    ? { nodes: strings(value.hidden, ROADMAP_EDIT_LIMITS.hidden), edges: [] }
    : isRecord(value.hidden)
      ? { nodes: strings(value.hidden.nodes, ROADMAP_EDIT_LIMITS.hidden), edges: strings(value.hidden.edges, ROADMAP_EDIT_LIMITS.hidden) }
      : { nodes: [], edges: [] };
  const nodes = legacy ? [] : (Array.isArray(value.nodes) ? value.nodes : []).slice(0, ROADMAP_EDIT_LIMITS.nodes).map(nodeOf).filter((n): n is RoadmapEditNode => n !== null);
  const edges = (Array.isArray(value.edges) ? value.edges : [])
    .slice(0, ROADMAP_EDIT_LIMITS.edges)
    .map((e) => edgeOf(e, legacy))
    .filter((e): e is RoadmapEditEdge => e !== null);
  return { positions: positionsOf(value.positions), hidden, nodes, edges };
}

/**
 * 탭 저장소의 값을 읽습니다. schema 1(지금 임시 편집)은 schema 2로 바꾸고(24.4, lib/progress.ts의 migrate와 같은 방식),
 * 모르는 형식이면 null(정본으로 시작).
 */
export function readRoadmapEditSession(raw: unknown): RoadmapEditSession | null {
  if (!isRecord(raw)) return null;
  const legacy = raw.schema === 1;
  if (!legacy && raw.schema !== ROADMAP_SESSION_SCHEMA) return null;
  const list = (value: unknown) => (Array.isArray(value) ? value.slice(-ROADMAP_HISTORY_LIMIT).map((e) => readRoadmapEdit(e, legacy)) : []);
  return {
    schema: ROADMAP_SESSION_SCHEMA,
    roadmapVersion: typeof raw.roadmapVersion === 'number' ? raw.roadmapVersion : 0,
    past: list(raw.past),
    present: readRoadmapEdit(raw.present, legacy),
    future: Array.isArray(raw.future) ? raw.future.slice(0, ROADMAP_HISTORY_LIMIT).map((e) => readRoadmapEdit(e, legacy)) : [],
  };
}

/* ------------------------------------------------------------------ */
/* 정본(기준)                                                           */
/* ------------------------------------------------------------------ */

/** 작업자 편집을 얹을 정본. 사이트는 화면 데이터(roadmap-view.json)에서, 편집기는 로드맵 파일과 색인에서 만듭니다. */
export interface RoadmapEditBase {
  /** 로드맵 id(crisp-dm) */
  readonly id: string;
  readonly version: number;
  readonly nodes: readonly EdgeGraphNode[];
  readonly edges: readonly (EdgeGraphEdge & { readonly id: string; readonly label?: string | undefined })[];
  /** 작업의 순서(작업 단계 페이지 order). 작업이 아니면 null */
  readonly orderOf: (id: string) => number | null;
}

/** 화면 데이터(.generated/roadmap-view.json)로 정본을 만듭니다. */
export function roadmapEditBaseFromView(view: {
  readonly id: string;
  readonly version: number;
  readonly nodes: readonly (EdgeGraphNode & { readonly order?: number })[];
  readonly edges: readonly { readonly id: string; readonly type: EdgeType; readonly source: string; readonly target: string; readonly label?: string | undefined }[];
}): RoadmapEditBase {
  const orders = new Map<string, number>();
  for (const node of view.nodes) if (node.type === 'task' && typeof node.order === 'number') orders.set(node.id, node.order);
  return {
    id: view.id,
    version: view.version,
    nodes: view.nodes,
    edges: view.edges.map((e) => ({ id: e.id, type: e.type, from: e.source, to: e.target, ...(e.label ? { label: e.label } : {}) })),
    orderOf: (id) => orders.get(id) ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* 새 id                                                          */
/* ------------------------------------------------------------------ */

/** 작업자 노드 id: my-dec-<번호>, my-deliv-<번호> */
export function nextMyNodeId(base: RoadmapEditBase, edit: RoadmapEditOverlay, type: RoadmapEditNode['type']): string {
  const taken = new Set([...base.nodes.map((n) => n.id), ...edit.nodes.map((n) => n.id), ...edit.edges.map((e) => e.id)]);
  const prefix = type === 'decision' ? 'my-dec-' : 'my-deliv-';
  for (let k = 1; ; k++) if (!taken.has(`${prefix}${k}`)) return `${prefix}${k}`;
}

/** 작업자 엣지 id: my-<번호>(지금 임시 편집의 내 연결선과 같은 모양) */
export function nextMyEdgeId(base: RoadmapEditBase, edit: RoadmapEditOverlay): string {
  const taken = new Set([...base.edges.map((e) => e.id), ...edit.nodes.map((n) => n.id), ...edit.edges.map((e) => e.id)]);
  for (let k = 1; ; k++) if (!taken.has(`${MY_PREFIX}${k}`)) return `${MY_PREFIX}${k}`;
}

/* ------------------------------------------------------------------ */
/* 그릴 자리                                                            */
/* ------------------------------------------------------------------ */

export interface OverlayRect {
  readonly id: string;
  readonly type: 'phase' | 'task' | 'decision' | 'deliverable';
  readonly parent?: string | undefined;
  /** 단계 노드의 단계 기호(bu~de) */
  readonly phase?: string | undefined;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface OverlayLayout {
  /** 작업자 노드의 자리(판단은 부모 단계 상자 기준, 최종 산출물은 캔버스 기준) */
  readonly positions: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
  /** 단계 상자 높이를 늘려야 하면 새 높이(모든 단계가 같은 높이), 아니면 null */
  readonly phaseHeight: number | null;
  /** 단계 상자가 늘어난 만큼 정본 최종 산출물을 아래로 옮길 거리 */
  readonly deliverableShift: number;
}

const GRID = 20;
const snapUp = (v: number) => Math.ceil(v / GRID) * GRID;
/** 판단 카드와 최종 산출물 카드의 크기(@dsl/schema LAYOUT과 같음) */
export const MY_NODE_SIZE = { decision: { width: 220, height: 80 }, deliverable: { width: 120, height: 80 } } as const;

/**
 * 작업자 노드를 그릴 자리를 정합니다. 좌표가 없는 판단은 부모 단계의 가장 아래 노드 밑(40px 간격, 왼쪽 20)에,
 * 최종 산출물은 오른쪽 끝 최종 산출물 옆에 둡니다. 판단이 단계 상자 밖으로 나가면 단계 상자를 모두 같은 높이로 늘리고
 * (배치 규칙의 "가장 아래 자식 + 여백 20"), 그만큼 최종 산출물을 내립니다.
 * nodes는 정본 노드의 지금 자리(옮긴 자리 반영, 숨긴 노드 뺌)입니다.
 */
export function layoutRoadmapEdit(nodes: readonly OverlayRect[], edit: RoadmapEditOverlay): OverlayLayout {
  const positions = new Map<string, { x: number; y: number }>();
  const phases = nodes.filter((n) => n.type === 'phase');
  const bottoms = new Map<string, number>();
  for (const n of nodes) if (n.parent) bottoms.set(n.parent, Math.max(bottoms.get(n.parent) ?? 0, n.y + n.height));
  for (const node of edit.nodes) {
    if (node.type !== 'decision') continue;
    const x = node.x ?? 20;
    const y = node.y ?? (bottoms.has(node.parent) ? snapUp(bottoms.get(node.parent)! + 40) : 60);
    positions.set(node.id, { x, y });
    bottoms.set(node.parent, Math.max(bottoms.get(node.parent) ?? 0, y + MY_NODE_SIZE.decision.height));
  }
  const current = Math.max(0, ...phases.map((p) => p.height));
  const needed = Math.max(0, ...[...bottoms].filter(([id]) => phases.some((p) => p.id === id)).map(([, b]) => snapUp(b + 20)));
  const phaseHeight = needed > current ? needed : null;
  const shift = phaseHeight === null ? 0 : phaseHeight - current;
  const deploy = phases.find((p) => p.phase === 'de') ?? phases.at(-1);
  let right = Math.max(deploy ? deploy.x - 20 : 0, ...nodes.filter((n) => n.type === 'deliverable').map((n) => n.x + n.width));
  const top = (deploy ? deploy.y + (phaseHeight ?? deploy.height) : 0) + 60;
  for (const node of edit.nodes) {
    if (node.type !== 'deliverable') continue;
    const x = node.x ?? right + 20;
    const y = node.y ?? top;
    positions.set(node.id, { x, y });
    right = Math.max(right, x + MY_NODE_SIZE.deliverable.width);
  }
  return { positions, phaseHeight, deliverableShift: shift };
}

