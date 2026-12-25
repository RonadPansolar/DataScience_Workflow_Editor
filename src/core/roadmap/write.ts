import { PHASES, type Phase, type RoadmapFile, type RoadmapFileEdge, type RoadmapFileNode } from './schema.ts';

// crisp-dm.json 쓰기 규칙(로드맵 편집기 정책안 21.2). 지금 라이브러리 파일의 모양을 정규형으로 삼아
// 바뀐 줄만 차이에 나타나게 씁니다. 기존 줄의 순서는 바꾸지 않고, 새 노드·엣지는 들어갈 묶음에서
// 같은 종류의 마지막 줄 뒤에 넣습니다.

const NODE_FIELDS = ['id', 'type', 'phase', 'parent', 'title', 'description', 'optional', 'x', 'y', 'width', 'height', 'slots'] as const;
const EDGE_FIELDS = ['id', 'type', 'from', 'to', 'label', 'fromSide', 'toSide', 'fromShift', 'toShift', 'bends', 'labelAt'] as const;

/** 슬롯 필드의 차례(정책안 7.1의 표) */
const SLOT_FIELDS = ['id', 'title', 'description', 'role', 'accepts', 'modes', 'min', 'max', 'consumes', 'produces'] as const;

type Item = Readonly<Record<string, unknown>>;

/** 값이 없는 필드(undefined, null, false, 빈 문자열)는 쓰지 않습니다(21.2의 3). */
function present(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false && value !== '';
}

/** 배열은 한 줄에 쉼표 뒤 공백 한 칸으로 씁니다(21.2의 4): ["a", "b"], [10, -40] */
function value(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(value).join(', ')}]`;
  return JSON.stringify(v);
}

function fieldsOf(item: Item, order: readonly string[]): [string, unknown][] {
  const known = order.filter((key) => key in item && present(item[key])).map((key): [string, unknown] => [key, item[key]]);
  // 스키마 밖 필드는 버리지 않고 정한 순서 뒤에 둡니다(라이브러리 스키마가 모르는 필드는 오류가 아니라 무시됨).
  const extra = Object.keys(item)
    .filter((key) => !order.includes(key) && present(item[key]))
    .map((key): [string, unknown] => [key, item[key]]);
  return [...known, ...extra];
}

/** 한 줄 모양: { "id": "…", "type": "…" } */
function inline(fields: readonly [string, unknown][]): string {
  return `{ ${fields.map(([key, v]) => `${value(key)}: ${value(v)}`).join(', ')} }`;
}

function expanded(fields: readonly [string, unknown][], indent: string): string {
  const inner = `${indent}  `;
  const lines = fields.map(([key, v]) => {
    if (Array.isArray(v) && key === 'slots') {
      const slots = (v as Item[]).map((slot) => {
        const slotFields = fieldsOf(slot, SLOT_FIELDS);
        return `${inner}  {\n${slotFields.map(([k, sv]) => `${inner}    ${value(k)}: ${value(sv)}`).join(',\n')}\n${inner}  }`;
      });
      return `${inner}${value(key)}: [\n${slots.join(',\n')}\n${inner}]`;
    }
    return `${inner}${value(key)}: ${value(v)}`;
  });
  return `${indent}{\n${lines.join(',\n')}\n${indent}}`;
}

function nodeText(node: RoadmapFileNode): string {
  const fields = fieldsOf(node as Item, NODE_FIELDS);
  const big = present((node as Item).description) || present((node as Item).slots);
  return big ? expanded(fields, '    ') : `    ${inline(fields)}`;
}

function edgeText(edge: RoadmapFileEdge): string {
  return `    ${inline(fieldsOf(edge as Item, EDGE_FIELDS))}`;
}

/** 노드가 들어갈 묶음: 단계 노드 → 단계별 작업과 판단 → 최종 산출물(21.2의 5) */
function nodeGroup(node: RoadmapFileNode, phaseOf: ReadonlyMap<string, Phase>): string {
  if (node.type === 'phase') return '0:phase';
  if (node.type === 'deliverable') return '9:deliverable';
  const phase = phaseOf.get(node.parent);
  return phase ? `1:${PHASES.indexOf(phase)}` : '8:orphan';
}

/** 같은 묶음 안 종류: 작업 다음 판단 */
function nodeKind(node: RoadmapFileNode): number {
  return node.type === 'decision' ? 1 : 0;
}

/** 엣지가 들어갈 묶음: 출발 노드의 단계별, feedback은 맨 끝 */
function edgeGroup(edge: RoadmapFileEdge, nodes: ReadonlyMap<string, RoadmapFileNode>, phaseOf: ReadonlyMap<string, Phase>): string {
  if (edge.type === 'feedback') return '9:feedback';
  const from = nodes.get(edge.from);
  let phase: Phase | undefined;
  if (from?.type === 'phase') phase = from.phase;
  else if (from?.type === 'task' || from?.type === 'decision') phase = phaseOf.get(from.parent);
  else if (from?.type === 'deliverable') phase = 'de';
  return phase ? `1:${PHASES.indexOf(phase)}` : '8:other';
}

/** 같은 묶음 안 종류: s- → b- → p- → d- */
export function edgeKind(edge: RoadmapFileEdge, nodes: ReadonlyMap<string, RoadmapFileNode>): number {
  const prefix = /^([sbpd])-/.exec(edge.id)?.[1];
  if (prefix) return 'sbpd'.indexOf(prefix);
  if (edge.type === 'branch') return 1;
  const from = nodes.get(edge.from);
  const to = nodes.get(edge.to);
  if (from?.type === 'phase' && to?.type === 'phase') return 2;
  if (to?.type === 'deliverable') return 3;
  return 0;
}

/**
 * 묶음 안 순서: 이전 파일에 있던 항목은 그 순서 그대로, 새 항목은 같은 종류의 마지막 항목 뒤
 * (같은 종류가 없으면 앞 종류의 마지막 뒤, 그것도 없으면 묶음 맨 앞)에 넣습니다.
 */
function orderGroup<T extends { id: string }>(items: readonly T[], before: ReadonlyMap<string, number>, kind: (item: T) => number): T[] {
  const old = items.filter((item) => before.has(item.id)).sort((a, b) => before.get(a.id)! - before.get(b.id)!);
  const result = [...old];
  for (const item of items.filter((x) => !before.has(x.id))) {
    const k = kind(item);
    let at = -1;
    for (let i = 0; i < result.length; i++) if (kind(result[i]!) <= k) at = i;
    result.splice(at + 1, 0, item);
  }
  return result;
}

function grouped<T extends { id: string }>(items: readonly T[], groupOf: (item: T) => string, before: ReadonlyMap<string, number>, kind: (item: T) => number): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = groupOf(item);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(item);
  }
  return [...groups.keys()].sort().map((key) => orderGroup(groups.get(key)!, before, kind));
}

function arrayText(groups: readonly string[][]): string {
  const filled = groups.filter((group) => group.length > 0);
  if (filled.length === 0) return '[]';
  return `[\n${filled.map((group) => group.join(',\n')).join(',\n\n')}\n  ]`;
}

/**
 * 로드맵을 21.2 규칙으로 씁니다. previous는 이 파일을 쓰기 전의 로드맵(기존 줄의 순서를 정함)이고,
 * 없으면 file 자신의 순서를 씁니다. 결과는 UTF-8, LF, 2칸 들여쓰기, 파일 끝 줄바꿈 하나입니다.
 */
export function writeRoadmap(file: RoadmapFile, previous: RoadmapFile | null = null): string {
  const base = previous ?? file;
  const nodeBefore = new Map(base.nodes.map((node, i) => [node.id, i]));
  const edgeBefore = new Map(base.edges.map((edge, i) => [edge.id, i]));
  const nodes = new Map(file.nodes.map((node) => [node.id, node]));
  const phaseOf = new Map<string, Phase>();
  for (const node of file.nodes) if (node.type === 'phase') phaseOf.set(node.id, node.phase);

  const nodeGroups = grouped(file.nodes, (node) => nodeGroup(node, phaseOf), nodeBefore, nodeKind).map((group) => group.map(nodeText));
  const edgeGroups = grouped(file.edges, (edge) => edgeGroup(edge, nodes, phaseOf), edgeBefore, (edge) => edgeKind(edge, nodes)).map((group) => group.map(edgeText));
  const top = fieldsOf(file as unknown as Item, ['version', 'id', 'title', 'grid']).filter(([key]) => key !== 'nodes' && key !== 'edges');
  const lines = top.map(([key, v]) => `  ${value(key)}: ${value(v)}`);
  lines.push(`  "nodes": ${arrayText(nodeGroups)}`, `  "edges": ${arrayText(edgeGroups)}`);
  return `{\n${lines.join(',\n')}\n}\n`;
}

/** 파일 글이 이미 정규형인지(아무것도 바꾸지 않고 쓰면 바이트가 같은지, 21.2의 7) */
export function isCanonical(text: string, file: RoadmapFile): boolean {
  return writeRoadmap(file) === text;
}
