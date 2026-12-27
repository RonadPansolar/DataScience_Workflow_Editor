import { EDGE_SHAPE_FIELDS } from '@dsl/schema/edge-shape';
import { PHASE_INFO, type RoadmapFile, type RoadmapFileEdge, type RoadmapFileNode } from './schema.ts';

// main의 로드맵과 초안을 견줘 바뀐 점을 모읍니다. 판을 올리는지(로드맵 편집기 정책안 11.1),
// CHANGELOG 한 줄 초안(11.2), 커밋 메시지(21.3), 내보내기 화면의 바뀐 노드·엣지 목록에 씁니다.

export type ChangeAction = 'add' | 'remove' | 'update' | 'move' | 'layout';

export interface RoadmapChange {
  readonly action: ChangeAction;
  readonly target: 'node' | 'edge';
  readonly id: string;
  /** 노드·엣지 종류 */
  readonly kind: string;
  /** 바뀐 필드(update, move, layout) */
  readonly fields: readonly string[];
  /** 판을 올리는 변경인지(11.1) */
  readonly bumps: boolean;
}

const LAYOUT_FIELDS = new Set<string>(['x', 'y', 'width', 'height', ...EDGE_SHAPE_FIELDS]);
/** 판을 올리지 않는 필드(11.1, 23.2): 판단·최종 산출물의 제목·설명, 단계의 설명, 엣지 라벨 */
const TEXT_FIELDS = new Set(['title', 'description', 'label']);

function fieldsChanged(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const norm = (v: unknown) => (v === false || v === null || v === '' ? undefined : v);
  return [...keys].filter((key) => JSON.stringify(norm(a[key])) !== JSON.stringify(norm(b[key]))).sort();
}

/** 슬롯은 제목·설명만 바뀌면 판을 올리지 않습니다(11.1). 그 밖의 필드나 슬롯의 수·차례가 바뀌면 구조가 바뀐 것입니다. */
function onlySlotText(a: unknown, b: unknown): boolean {
  const shape = (slots: unknown) =>
    JSON.stringify(Array.isArray(slots) ? slots.map((slot) => Object.fromEntries(Object.entries(slot as Record<string, unknown>).filter(([key]) => key !== 'title' && key !== 'description').sort(([x], [y]) => (x < y ? -1 : 1)))) : []);
  return shape(a) === shape(b);
}

function changeOf(target: 'node' | 'edge', id: string, kind: string, fields: string[], textOnly: readonly string[] = []): RoadmapChange | null {
  if (fields.length === 0) return null;
  const structural = fields.filter((field) => !TEXT_FIELDS.has(field) && !textOnly.includes(field));
  const action: ChangeAction = structural.length === 0 ? 'update' : structural.every((field) => LAYOUT_FIELDS.has(field)) ? (target === 'node' ? 'move' : 'layout') : 'update';
  return { action, target, id, kind, fields, bumps: structural.length > 0 };
}

/** main(base)과 초안(file)의 차이. 노드·엣지 순서는 file 순서, 지운 것은 뒤에 */
export function roadmapChanges(base: RoadmapFile, file: RoadmapFile): RoadmapChange[] {
  const changes: RoadmapChange[] = [];
  const baseNodes = new Map(base.nodes.map((node) => [node.id, node]));
  const baseEdges = new Map(base.edges.map((edge) => [edge.id, edge]));
  const nodeIds = new Set(file.nodes.map((node) => node.id));
  const edgeIds = new Set(file.edges.map((edge) => edge.id));
  for (const node of file.nodes) {
    const before = baseNodes.get(node.id);
    if (!before) changes.push({ action: 'add', target: 'node', id: node.id, kind: node.type, fields: [], bumps: true });
    else {
      const slotText = 'slots' in before && 'slots' in node && onlySlotText(before.slots, node.slots);
      const change = changeOf('node', node.id, node.type, fieldsChanged(before, node), slotText ? ['slots'] : []);
      if (change) changes.push(change);
    }
  }
  for (const edge of file.edges) {
    const before = baseEdges.get(edge.id);
    if (!before) changes.push({ action: 'add', target: 'edge', id: edge.id, kind: edge.type, fields: [], bumps: true });
    else {
      const change = changeOf('edge', edge.id, edge.type, fieldsChanged(before, edge));
      if (change) changes.push(change);
    }
  }
  for (const node of base.nodes) if (!nodeIds.has(node.id)) changes.push({ action: 'remove', target: 'node', id: node.id, kind: node.type, fields: [], bumps: true });
  for (const edge of base.edges) if (!edgeIds.has(edge.id)) changes.push({ action: 'remove', target: 'edge', id: edge.id, kind: edge.type, fields: [], bumps: true });
  return changes;
}

/** 내보낼 판: 판을 올리는 변경이 있으면 main의 판 + 1, 없으면 main의 판(11.1) */
export function decideVersion(base: RoadmapFile, changes: readonly RoadmapChange[]): number {
  return changes.some((change) => change.bumps) ? base.version + 1 : base.version;
}

const KIND_LABEL: Record<string, string> = {
  phase: '단계',
  task: '작업',
  decision: '판단',
  deliverable: '최종 산출물',
  sequence: 'sequence',
  branch: 'branch',
  feedback: 'feedback',
};

function phaseTitleOf(file: RoadmapFile, base: RoadmapFile, id: string): string | null {
  const node = file.nodes.find((item) => item.id === id) ?? base.nodes.find((item) => item.id === id);
  if (!node) return null;
  if (node.type === 'phase') return PHASE_INFO[node.phase].title;
  if (node.type === 'deliverable') return PHASE_INFO.de.title;
  const parent = file.nodes.find((item) => item.id === node.parent) ?? base.nodes.find((item) => item.id === node.parent);
  return parent?.type === 'phase' ? PHASE_INFO[parent.phase].title : null;
}

/** 슬롯만 바뀐 작업의 구절: 슬롯은 `{작업}.{슬롯}`으로 적습니다(12.7) */
function slotPhrases(taskId: string, base: RoadmapFile, file: RoadmapFile): string[] {
  const slotsOf = (roadmap: RoadmapFile) => {
    const node = roadmap.nodes.find((item) => item.id === taskId);
    return new Map((node?.type === 'task' ? (node.slots ?? []) : []).map((slot) => [slot.id, JSON.stringify(slot)]));
  };
  const before = slotsOf(base);
  const now = slotsOf(file);
  const phrases = [
    ...[...now].filter(([id, text]) => before.get(id) !== text).map(([id]) => `슬롯 ${taskId}.${id} ${before.has(id) ? '수정' : '추가'}`),
    ...[...before.keys()].filter((id) => !now.has(id)).map((id) => `슬롯 ${taskId}.${id} 삭제`),
  ];
  return phrases.length > 0 ? phrases : [`${taskId} 슬롯 순서 변경`];
}

/**
 * CHANGELOG 한 줄 초안(11.2): 쉼표로 이은 짧은 구절. 예: "판단 dec-eval-ok 추가, branch 2개 추가, 평가 단계 배치 변경"
 * 노드는 id를 적고, 엣지는 종류별 개수로 줄이고, 배치는 단계별로 모읍니다.
 */
export function changelogLine(base: RoadmapFile, file: RoadmapFile, changes: readonly RoadmapChange[]): string {
  const parts: string[] = [];
  const verb: Record<ChangeAction, string> = { add: '추가', remove: '삭제', update: '수정', move: '배치 변경', layout: '모양 변경' };
  for (const change of changes.filter((item) => item.target === 'node' && item.action !== 'move')) {
    if (change.action === 'update' && change.fields.length === 1 && change.fields[0] === 'optional') {
      parts.push(`${change.id} 선택 작업 ${(file.nodes.find((node) => node.id === change.id) as { optional?: boolean } | undefined)?.optional ? '표시' : '해제'}`);
    } else if (change.action === 'update' && change.fields.length === 1 && change.fields[0] === 'slots') parts.push(...slotPhrases(change.id, base, file));
    else parts.push(`${KIND_LABEL[change.kind] ?? change.kind} ${change.id} ${verb[change.action]}`);
  }
  const edgeCounts = new Map<string, number>();
  for (const change of changes.filter((item) => item.target === 'edge')) {
    const key = `${KIND_LABEL[change.kind] ?? change.kind}|${change.action === 'layout' ? 'layout' : change.action}`;
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
  }
  for (const [key, count] of edgeCounts) {
    const [kind, action] = key.split('|') as [string, ChangeAction];
    parts.push(`${kind} ${count}개 ${verb[action]}`);
  }
  const movedPhases = new Set<string>();
  for (const change of changes.filter((item) => item.target === 'node' && item.action === 'move')) {
    const title = phaseTitleOf(file, base, change.id);
    if (title) movedPhases.add(title);
  }
  for (const title of movedPhases) parts.push(`${title} 단계 배치 변경`);
  return parts.join(', ');
}

const COMMIT_VERB: Record<ChangeAction, string> = { add: 'add', remove: 'remove', update: 'update', move: 'move', layout: 'layout' };

/**
 * 커밋 메시지(21.3): `roadmap: v<판> <동작> <대상>`. 판이 그대로면 `roadmap: <동작> <대상>`.
 * 변경이 여럿이면 첫 줄은 요약(묶음의 영문 요약), 그 아래 변경 목록, 마지막 줄에 `Roadmap-Editor: <판>`.
 * 순서 바꾸기로 바뀐 작업 단계 페이지는 `reorder <단계>`로 적습니다.
 */
export function roadmapCommitMessage(input: {
  readonly version: number | null;
  readonly changes: readonly RoadmapChange[];
  readonly reordered: readonly string[];
  readonly summary: string;
  readonly roadmapEditor: string;
  readonly converter: string | null;
  /** 어휘·레시피 파일의 동작과 이름. 예: `add recipe-churn-baseline.json` */
  readonly otherFiles?: readonly string[];
}): string {
  const prefix = input.version === null ? 'roadmap:' : `roadmap: v${input.version}`;
  const entries = [
    ...input.changes.map((change) => `${COMMIT_VERB[change.action]} ${change.id}`),
    ...input.reordered.map((phase) => `reorder ${phase}`),
    ...(input.otherFiles ?? []),
  ];
  const head = entries.length === 1 ? `${prefix} ${entries[0]}` : `${prefix} ${input.summary}`;
  const lines = [head];
  if (entries.length > 1) lines.push('', ...entries.map((entry) => `- ${entry}`));
  lines.push('', `Roadmap-Editor: ${input.roadmapEditor}`);
  if (input.converter) lines.push(`Converter: ${input.converter}`);
  return lines.join('\n');
}

/** 엣지가 바뀌어 사이트의 "선행 조건"·"다음 단계"가 달라지는 작업(5.5, H-7) */
export function pagesAffectedByEdges(base: RoadmapFile, file: RoadmapFile, changes: readonly RoadmapChange[]): string[] {
  const tasks = new Set([...base.nodes, ...file.nodes].filter((node) => node.type === 'task').map((node) => node.id));
  const edges = new Map<string, RoadmapFileEdge>([...base.edges, ...file.edges].map((edge) => [edge.id, edge]));
  const affected = new Set<string>();
  for (const change of changes) {
    if (change.target !== 'edge' || change.action === 'layout' || (change.action === 'update' && !change.fields.some((field) => field === 'from' || field === 'to' || field === 'type'))) continue;
    for (const edge of [base.edges.find((e) => e.id === change.id), file.edges.find((e) => e.id === change.id), edges.get(change.id)]) {
      if (!edge) continue;
      if (tasks.has(edge.from)) affected.add(edge.from);
      if (tasks.has(edge.to)) affected.add(edge.to);
    }
  }
  return [...affected].sort();
}

/** 지운 작업 노드(방문자의 완료 기록이 사라짐, H-6) */
export function removedTasks(base: RoadmapFile, file: RoadmapFile): string[] {
  const now = new Set(file.nodes.map((node) => node.id));
  return base.nodes.filter((node: RoadmapFileNode) => node.type === 'task' && !now.has(node.id)).map((node) => node.id);
}
