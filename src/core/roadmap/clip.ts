import { z } from 'zod';
import { suggestEdgeId, dropPath } from './edit.ts';
import { roadmapEdgeSchema, roadmapNodeSchema, type RoadmapFile, type RoadmapFileEdge, type RoadmapFileNode } from './schema.ts';

// 로드맵 복사·붙여넣기(정책안 15.7). 클립보드에는 글자로 된 JSON(kind "dsl.roadmap.clip")을 씁니다.
// 판단·최종 산출물 노드와 고른 노드 사이의 엣지만 담고, 붙일 때 새 id를 주고 4·5절 규칙(편집기 검사)을 다시 거칩니다.

export const CLIP_KIND = 'dsl.roadmap.clip';

const clipSchema = z.object({
  kind: z.literal(CLIP_KIND),
  editor: z.string(),
  bundle: z.string().nullable(),
  nodes: z.array(roadmapNodeSchema).max(200),
  edges: z.array(roadmapEdgeSchema).max(300),
});
export type RoadmapClip = z.infer<typeof clipSchema>;

export interface CopyResult {
  readonly clip: RoadmapClip | null;
  /** 구조 잠금 때문에 건너뛴 단계·작업 노드 */
  readonly skipped: readonly string[];
}

/** 고른 것에서 클립을 만듭니다. */
export function copySelection(file: RoadmapFile, ids: Iterable<string>, editor: string, bundle: string | null): CopyResult {
  const wanted = new Set(ids);
  const nodes: RoadmapFileNode[] = [];
  const skipped: string[] = [];
  for (const node of file.nodes) {
    if (!wanted.has(node.id)) continue;
    if (node.type === 'decision' || node.type === 'deliverable') nodes.push(node);
    else skipped.push(node.id);
  }
  const kept = new Set(nodes.map((node) => node.id));
  const edges = file.edges.filter((edge) => kept.has(edge.from) && kept.has(edge.to));
  return { clip: nodes.length ? { kind: CLIP_KIND, editor, bundle, nodes, edges } : null, skipped };
}

/** 클립보드 글을 읽습니다. 로드맵 클립이 아니면 null */
export function readClip(text: string): RoadmapClip | null {
  try {
    const parsed = clipSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function freshId(taken: ReadonlySet<string>, id: string): string {
  const base = id.replace(/-\d+$/, '');
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * 클립을 붙입니다. 노드는 원래 id 뒤에 -2, -3…, 좌표를 적은 노드는 오른쪽 아래로 40px. 판단의 부모 단계가 없으면 첫 단계로.
 * 엣지는 새 끝점으로 5.2 형식의 id를 다시 만듭니다.
 */
export function pasteClip(file: RoadmapFile, clip: RoadmapClip): { file: RoadmapFile; ids: string[] } {
  const taken = new Set([...file.nodes.map((node) => node.id), ...file.edges.map((edge) => edge.id)]);
  const renamed = new Map<string, string>();
  const firstPhase = file.nodes.find((node) => node.type === 'phase')?.id;
  const nodes: RoadmapFileNode[] = [];
  for (const node of clip.nodes) {
    if (node.type !== 'decision' && node.type !== 'deliverable') continue;
    const id = freshId(taken, node.id);
    taken.add(id);
    renamed.set(node.id, id);
    const moved = { ...node, id, ...(node.x !== undefined ? { x: node.x + 40 } : {}), ...(node.y !== undefined ? { y: node.y + 40 } : {}) };
    if (moved.type === 'decision' && !file.nodes.some((item) => item.id === moved.parent && item.type === 'phase') && firstPhase) nodes.push({ ...moved, parent: firstPhase });
    else nodes.push(moved);
  }
  let next: RoadmapFile = { ...file, nodes: [...file.nodes, ...nodes] };
  const edges: RoadmapFileEdge[] = [];
  for (const edge of clip.edges) {
    const from = renamed.get(edge.from);
    const to = renamed.get(edge.to);
    if (!from || !to) continue;
    const id = suggestEdgeId(next, { type: edge.type, from, to, label: edge.label });
    // 꺾임은 단계 상자 기준의 자리라, 옮겨 붙인 노드에는 맞지 않습니다. 자동으로 다시 그립니다.
    const copied = dropPath({ ...edge, id, from, to });
    edges.push(copied);
    next = { ...next, edges: [...next.edges, copied] };
  }
  return { file: next, ids: [...nodes.map((node) => node.id), ...edges.map((edge) => edge.id)] };
}
