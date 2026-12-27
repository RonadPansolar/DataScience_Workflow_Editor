import { cleanEdgeShape, type EdgeShape } from '@dsl/schema/edge-shape';
import { withShape } from '@dsl/validate/edge-shape';
import { GRID, PHASES, type Phase, type RoadmapFile, type RoadmapFileEdge, type RoadmapFileNode, type Side } from './schema.ts';

// 로드맵 편집 조작(로드맵 편집기 정책안 4~6절). 모두 새 로드맵을 돌려주고 받은 것은 바꾸지 않습니다.
// 검사는 조작을 마친 뒤 rules.ts가 합니다. 구조 잠금(단계·작업 더하기·지우기)은 여기서도 막습니다.

export type EditableNode = Extract<RoadmapFileNode, { type: 'decision' | 'deliverable' }>;
type Phased = Extract<RoadmapFileNode, { type: 'phase' }>;

export class RoadmapEditError extends Error {
  override name = 'RoadmapEditError';
}

const ID_TAIL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function ids(file: RoadmapFile): Set<string> {
  return new Set([...file.nodes.map((node) => node.id), ...file.edges.map((edge) => edge.id)]);
}

export function unique(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let k = 2; ; k++) if (!taken.has(`${base}-${k}`)) return `${base}-${k}`;
}

/** 영문 소문자·숫자·하이픈으로 줄인 이름. 비면 null */
export function slug(text: string): string | null {
  const value = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return value || null;
}

/** 새 노드 id(4.1의 접두어): 판단 dec-{이름}, 최종 산출물 deliv-{이름}. 이름이 없으면 번호 */
export function suggestNodeId(file: RoadmapFile, type: EditableNode['type'], name?: string): string {
  const prefix = type === 'decision' ? 'dec' : 'deliv';
  const taken = ids(file);
  const tail = name ? slug(name) : null;
  if (tail) return unique(`${prefix}-${tail}`, taken);
  for (let k = 1; ; k++) if (!taken.has(`${prefix}-${k}`)) return `${prefix}-${k}`;
}

const phaseKey = (id: string) => id.replace(/^phase-/, '');

function phaseOfId(file: RoadmapFile, id: string): Phase | null {
  const node = file.nodes.find((item) => item.id === id);
  if (!node) return null;
  if (node.type === 'phase') return node.phase;
  if (node.type === 'deliverable') return 'de';
  const parent = file.nodes.find((item) => item.id === node.parent);
  return parent?.type === 'phase' ? parent.phase : null;
}

/** 새 엣지 id(5.2): s-{단계}-{번호}, p-{앞}-{뒤}, d-{이름}, b-{판단 이름}-{갈래}, f-{출발}-{도착} */
export function suggestEdgeId(file: RoadmapFile, edge: Pick<RoadmapFileEdge, 'type' | 'from' | 'to' | 'label'>): string {
  const taken = ids(file);
  const from = file.nodes.find((node) => node.id === edge.from);
  const to = file.nodes.find((node) => node.id === edge.to);
  if (edge.type === 'feedback') {
    const a = from?.type === 'phase' ? from.phase : edge.from;
    const b = to?.type === 'phase' ? to.phase : edge.to;
    return unique(`f-${a}-${b}`, taken);
  }
  if (edge.type === 'branch') {
    const name = edge.from.replace(/^dec-/, '');
    const label = edge.label?.trim() ?? '';
    const tail = label.startsWith('예') ? 'yes' : label.startsWith('아니') ? 'no' : (slug(label) ?? '1');
    return unique(`b-${name}-${tail}`, taken);
  }
  if (from?.type === 'phase' && to?.type === 'phase') return unique(`p-${from.phase}-${to.phase}`, taken);
  if (to?.type === 'deliverable') return unique(`d-${to.id.replace(/^deliv-/, '')}`, taken);
  const phase = phaseOfId(file, edge.from) ?? 'bu';
  for (let k = 1; ; k++) if (!taken.has(`s-${phase}-${k}`)) return `s-${phase}-${k}`;
}

/** 20의 배수 정수로 맞춤(6.1) */
export function snap(value: number): number {
  return Math.round(value / GRID) * GRID;
}

function replaceNode(file: RoadmapFile, id: string, next: RoadmapFileNode): RoadmapFile {
  return { ...file, nodes: file.nodes.map((node) => (node.id === id ? next : node)) };
}

function requireNode(file: RoadmapFile, id: string): RoadmapFileNode {
  const node = file.nodes.find((item) => item.id === id);
  if (!node) throw new RoadmapEditError(`노드 ${id}를 찾지 못했습니다.`);
  return node;
}

function clean<T extends Record<string, unknown>>(item: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) if (value !== undefined && value !== null && value !== '' && value !== false) out[key] = value;
  return out as T;
}

/** 판단 노드 더하기(4.2). 자리를 주지 않으면 빌드의 기본 배치(그 단계 마지막 작업 다음 칸) */
export function addDecision(file: RoadmapFile, input: { parent: string; title: string; description: string; id?: string; x?: number; y?: number }): { file: RoadmapFile; id: string } {
  const parent = requireNode(file, input.parent);
  if (parent.type !== 'phase') throw new RoadmapEditError('판단 노드의 부모는 단계 노드입니다.');
  const id = input.id ?? suggestNodeId(file, 'decision', input.title);
  if (!ID_TAIL.test(id) || ids(file).has(id)) throw new RoadmapEditError(`id ${id}는 쓸 수 없습니다(모양이 틀렸거나 이미 있음).`);
  const node = clean({ id, type: 'decision' as const, parent: input.parent, title: input.title, description: input.description, x: input.x, y: input.y });
  return { file: { ...file, nodes: [...file.nodes, node] }, id };
}

/** 최종 산출물 노드 더하기(4.2) */
export function addDeliverable(file: RoadmapFile, input: { title: string; description: string; id?: string; x?: number; y?: number }): { file: RoadmapFile; id: string } {
  const id = input.id ?? suggestNodeId(file, 'deliverable', input.title);
  if (!ID_TAIL.test(id) || ids(file).has(id)) throw new RoadmapEditError(`id ${id}는 쓸 수 없습니다(모양이 틀렸거나 이미 있음).`);
  const node = clean({ id, type: 'deliverable' as const, title: input.title, description: input.description, x: input.x, y: input.y });
  return { file: { ...file, nodes: [...file.nodes, node] }, id };
}

export interface NodePatch {
  readonly title?: string;
  readonly description?: string | null;
  readonly optional?: boolean;
  readonly parent?: string;
}

/** 노드 필드 고치기. 단계는 설명만, 작업은 선택 작업 표시만, 판단·최종 산출물은 제목·설명(판단은 단계도) 고칩니다(2.3). */
export function updateNode(file: RoadmapFile, id: string, patch: NodePatch): RoadmapFile {
  const node = requireNode(file, id);
  if (node.type === 'phase') {
    if (patch.title !== undefined || patch.optional !== undefined || patch.parent !== undefined) throw new RoadmapEditError('단계 노드는 설명만 고칠 수 있습니다(구조 잠금).');
    return replaceNode(file, id, clean({ ...node, description: patch.description === undefined ? node.description : (patch.description ?? undefined) }) as Phased);
  }
  if (node.type === 'task') {
    if (patch.title !== undefined || patch.description !== undefined || patch.parent !== undefined) {
      throw new RoadmapEditError('작업의 제목·설명은 작업 단계 페이지에서 고칩니다(데이터베이스 편집기).');
    }
    // 선택 작업은 켤 때만 true로 쓰고 끄면 필드를 지웁니다(4.2).
    return replaceNode(file, id, clean({ ...node, optional: patch.optional ? true : undefined }));
  }
  if (patch.optional !== undefined) throw new RoadmapEditError('선택 작업 표시는 작업 노드에만 있습니다.');
  if (node.type === 'deliverable' && patch.parent !== undefined) throw new RoadmapEditError('최종 산출물은 부모가 없습니다.');
  if (node.type === 'decision' && patch.parent !== undefined && requireNode(file, patch.parent).type !== 'phase') throw new RoadmapEditError('판단 노드의 부모는 단계 노드입니다.');
  const next = {
    ...node,
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.description !== undefined ? { description: patch.description ?? '' } : {}),
    ...(node.type === 'decision' && patch.parent !== undefined ? { parent: patch.parent, x: undefined, y: undefined } : {}),
  };
  return replaceNode(file, id, clean(next as Record<string, unknown>) as RoadmapFileNode);
}

/** 노드 지우기(4.1): 닿은 엣지를 함께 지웁니다. 단계·작업은 구조 잠금으로 지울 수 없습니다. */
export function removeNode(file: RoadmapFile, id: string): { file: RoadmapFile; removedEdges: string[] } {
  const node = requireNode(file, id);
  if (node.type === 'phase' || node.type === 'task') throw new RoadmapEditError('단계·작업 노드는 지울 수 없습니다(구조 잠금, 정책안 2.3).');
  const removedEdges = file.edges.filter((edge) => edge.from === id || edge.to === id).map((edge) => edge.id);
  return { file: { ...file, nodes: file.nodes.filter((item) => item.id !== id), edges: file.edges.filter((edge) => !removedEdges.includes(edge.id)) }, removedEdges };
}

/** 노드 옮기기(6.2): 작업·판단은 부모 상자 기준 상대 좌표, 단계와 최종 산출물은 캔버스 좌표. 20에 맞춥니다. */
export function moveNode(file: RoadmapFile, id: string, x: number, y: number): RoadmapFile {
  const node = requireNode(file, id);
  return replaceNode(file, id, { ...node, x: snap(x), y: snap(y) } as RoadmapFileNode);
}

/** 단계 상자 크기 바꾸기(4.2) */
export function resizePhase(file: RoadmapFile, id: string, width: number, height: number | null): RoadmapFile {
  const node = requireNode(file, id);
  if (node.type !== 'phase') throw new RoadmapEditError('상자 크기는 단계 노드에만 있습니다.');
  return replaceNode(file, id, clean({ ...node, width: snap(width), height: height === null ? undefined : snap(height) }) as Phased);
}

/** 좌표 지우기: 기본 배치로 돌림. 단계면 그 단계 자식 노드의 좌표를 지웁니다("이 단계 자동 배치", 6.2). */
export function clearLayout(file: RoadmapFile, id: string): RoadmapFile {
  const node = requireNode(file, id);
  const strip = (item: RoadmapFileNode): RoadmapFileNode => clean({ ...item, x: undefined, y: undefined } as Record<string, unknown>) as RoadmapFileNode;
  if (node.type === 'phase') {
    return { ...file, nodes: file.nodes.map((item) => ((item.type === 'task' || item.type === 'decision') && item.parent === id ? strip(item) : item)) };
  }
  return replaceNode(file, id, strip(node));
}

/** 엣지 더하기(5절). id를 주지 않으면 5.2 형식으로 제안합니다. */
export function addEdge(file: RoadmapFile, input: { type: RoadmapFileEdge['type']; from: string; to: string; label?: string; id?: string }): { file: RoadmapFile; id: string } {
  requireNode(file, input.from);
  requireNode(file, input.to);
  const id = input.id ?? suggestEdgeId(file, input);
  if (!ID_TAIL.test(id) || ids(file).has(id)) throw new RoadmapEditError(`id ${id}는 쓸 수 없습니다(모양이 틀렸거나 이미 있음).`);
  const edge = clean({ id, type: input.type, from: input.from, to: input.to, label: input.label?.trim() });
  return { file: { ...file, edges: [...file.edges, edge] }, id };
}

export interface EdgePatch {
  readonly type?: RoadmapFileEdge['type'];
  readonly from?: string;
  readonly to?: string;
  readonly label?: string | null;
  readonly fromSide?: Side | null;
  readonly toSide?: Side | null;
}

/** 엣지의 화살표 모양 바꾸기(5.2 "선 모양", 16.9). 빈 모양이면 모두 지워 자동으로 그립니다. */
export function setEdgeShape(file: RoadmapFile, id: string, shape: EdgeShape): RoadmapFile {
  if (!file.edges.some((edge) => edge.id === id)) throw new RoadmapEditError(`엣지 ${id}를 찾지 못했습니다.`);
  return { ...file, edges: file.edges.map((edge) => (edge.id === id ? withShape(edge, shape) : edge)) };
}

/** 이어진 곳이 바뀐 엣지에서 더는 맞지 않는 모양(꺾임, 붙는 자리)을 뺍니다. 손잡이와 라벨 자리는 남깁니다. */
export function dropPath<T extends EdgeShape>(edge: T): T {
  return withShape(edge, cleanEdgeShape({ fromSide: edge.fromSide, toSide: edge.toSide, labelAt: edge.labelAt }));
}

/** 엣지 고치기. null은 그 필드를 지웁니다. 끝점을 바꾸면 꺾임과 붙는 자리를, 손잡이를 바꾸면 꺾임을 지워 자동으로 다시 그립니다. */
export function updateEdge(file: RoadmapFile, id: string, patch: EdgePatch): RoadmapFile {
  const edge = file.edges.find((item) => item.id === id);
  if (!edge) throw new RoadmapEditError(`엣지 ${id}를 찾지 못했습니다.`);
  if (patch.from) requireNode(file, patch.from);
  if (patch.to) requireNode(file, patch.to);
  const next: Record<string, unknown> = { ...edge };
  for (const [key, value] of Object.entries(patch)) if (value !== undefined) next[key] = value === null ? undefined : key === 'label' ? String(value).trim() : value;
  let result = clean(next) as RoadmapFileEdge;
  if (result.from !== edge.from || result.to !== edge.to) result = dropPath(result);
  else if (result.fromSide !== edge.fromSide || result.toSide !== edge.toSide) {
    result = withShape(result, {
      ...result,
      bends: undefined,
      ...(result.fromSide === edge.fromSide ? {} : { fromShift: undefined }),
      ...(result.toSide === edge.toSide ? {} : { toShift: undefined }),
    });
  }
  return { ...file, edges: file.edges.map((item) => (item.id === id ? result : item)) };
}

/** 엣지 방향 뒤집기(E-4의 빠른 고침) */
export function reverseEdge(file: RoadmapFile, id: string): RoadmapFile {
  const edge = file.edges.find((item) => item.id === id);
  if (!edge) throw new RoadmapEditError(`엣지 ${id}를 찾지 못했습니다.`);
  const turned = updateEdge(file, id, { from: edge.to, to: edge.from });
  return setEdgeShape(turned, id, { fromSide: edge.toSide, toSide: edge.fromSide, labelAt: edge.labelAt === undefined ? undefined : 100 - edge.labelAt });
}

export function removeEdge(file: RoadmapFile, id: string): RoadmapFile {
  return { ...file, edges: file.edges.filter((edge) => edge.id !== id) };
}

/** 같은 단계의 작업 id(order 순) */
export function tasksOf(file: RoadmapFile, phaseId: string, orderOf: (id: string) => number | null): string[] {
  return file.nodes
    .filter((node) => node.type === 'task' && node.parent === phaseId)
    .map((node) => node.id)
    .sort((a, b) => (orderOf(a) ?? 0) - (orderOf(b) ?? 0));
}

export interface ReorderPlan {
  /** 바뀐 작업의 새 order(1부터) */
  readonly orders: ReadonlyMap<string, number>;
  /** 그 단계의 sequence 엣지를 새 순서로 다시 이은 로드맵(제안, 4.2). 바뀐 것이 없으면 null */
  readonly rewired: RoadmapFile | null;
}

/**
 * 같은 단계 안 순서 바꾸기(4.2). 작업 단계 페이지의 order를 1부터 다시 매기고, 그 단계의 작업 사이 sequence 엣지를
 * 새 순서로 다시 잇는 안을 함께 냅니다. 엣지 id(s-{단계}-{번호})는 자리 번호대로 다시 씁니다.
 * 마지막 작업에서 판단으로 가던 sequence는 새 마지막 작업에서 나가게 합니다.
 */
export function reorderTasks(file: RoadmapFile, phaseId: string, ordered: readonly string[], orderOf: (id: string) => number | null): ReorderPlan {
  const phase = requireNode(file, phaseId);
  if (phase.type !== 'phase') throw new RoadmapEditError('순서는 단계 안에서 바꿉니다.');
  const current = tasksOf(file, phaseId, orderOf);
  if (current.length !== ordered.length || current.some((id) => !ordered.includes(id))) throw new RoadmapEditError('그 단계의 작업을 모두 한 번씩 주세요.');
  const orders = new Map<string, number>();
  ordered.forEach((id, i) => {
    if (orderOf(id) !== i + 1) orders.set(id, i + 1);
  });
  const inPhase = new Set(file.nodes.filter((node) => (node.type === 'task' || node.type === 'decision') && node.parent === phaseId).map((node) => node.id));
  const tasks = new Set(current);
  const chain = file.edges.filter((edge) => edge.type === 'sequence' && tasks.has(edge.from) && inPhase.has(edge.to));
  const toTasks = chain.filter((edge) => tasks.has(edge.to));
  const toDecisions = chain.filter((edge) => !tasks.has(edge.to));
  const p = phase.phase;
  // 지금 엣지가 이미 새 순서의 사슬이면 다시 잇지 않습니다.
  const wanted = ordered.slice(1).map((id, i) => `${ordered[i]}>${id}`);
  const have = toTasks.map((edge) => `${edge.from}>${edge.to}`);
  const lastOk = toDecisions.every((edge) => edge.from === ordered.at(-1));
  if (orders.size === 0 || (wanted.length === have.length && wanted.every((pair) => have.includes(pair)) && lastOk)) return { orders, rewired: null };
  const removed = new Set(chain.map((edge) => edge.id));
  const taken = new Set([...file.nodes.map((node) => node.id), ...file.edges.filter((edge) => !removed.has(edge.id)).map((edge) => edge.id)]);
  const next: RoadmapFileEdge[] = [];
  const reuse = [...toTasks].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  ordered.slice(1).forEach((id, i) => {
    const old = reuse[i];
    let edgeId = old?.id ?? `s-${p}-${i + 1}`;
    if (!old) edgeId = unique(edgeId, taken);
    taken.add(edgeId);
    const edge = clean({ ...(old ?? {}), id: edgeId, type: 'sequence' as const, from: ordered[i]!, to: id }) as RoadmapFileEdge;
    next.push(old && old.from === edge.from && old.to === edge.to ? edge : dropPath(edge));
  });
  for (const edge of toDecisions) next.push(edge.from === ordered.at(-1) ? edge : dropPath({ ...edge, from: ordered.at(-1)! }));
  const byId = new Map(next.map((edge) => [edge.id, edge]));
  const kept = file.edges.filter((edge) => !removed.has(edge.id) || byId.has(edge.id)).map((edge) => byId.get(edge.id) ?? edge);
  const added = next.filter((edge) => !file.edges.some((old) => old.id === edge.id));
  return { orders, rewired: { ...file, edges: [...kept, ...added] } };
}

/** 단계 id 목록(PHASES 순) */
export function phaseIds(file: RoadmapFile): string[] {
  return PHASES.map((phase) => file.nodes.find((node) => node.type === 'phase' && node.phase === phase)?.id).filter((id): id is string => Boolean(id));
}

export { phaseKey };
