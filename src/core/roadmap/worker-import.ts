import { parseRoadmapEditFile } from '@dsl/schema/roadmap-edit';
import { ROADMAP_EDITOR_VERSION, type RoadmapEditEdge, type RoadmapEditFile, type RoadmapEditNode } from '@dsl/schema/roadmap-edit-format';
import { rebaseRoadmapEdit, type DroppedEditItem } from '@dsl/validate/roadmap-edit-check';
import type { RoadmapEditBase } from '@dsl/validate/roadmap-edit';
import { compareVersions } from '../version.ts';
import { shapeOf } from '@dsl/validate/edge-shape';
import { addDecision, addDeliverable, addEdge, moveNode, setEdgeShape, slug, suggestEdgeId, suggestNodeId, RoadmapEditError } from './edit.ts';
import type { RoadmapFile } from './schema.ts';

// 작업자 편집 가져오기(로드맵 편집기 정책안 24.6). 라이브러리 사이트의 작업자 모드가 내보낸 파일
// (kind "dsl.roadmap-edit", 공용 부품 @dsl/schema/roadmap-edit의 공개 스키마)을 지금 초안에 다시 얹어(24.5와 같은 코드)
// 항목마다 받아들일 제안으로 만듭니다. 받아들인 노드·엣지는 정본 id 형식(4.1, 5.2)의 새 id로 편집 묶음에 들어가고,
// 숨김은 작업자 개인의 보기 설정이라 참고로만 둡니다. 21.4의 "이 편집기가 만든 zip만" 규칙과는 다른 명령입니다.

/** 한 파일의 크기 상한(들어오는 파일을 믿지 않음, 데이터베이스 편집기 정책 12.11) */
export const WORKER_EDIT_MAX_BYTES = 1024 * 1024;

export type ProposalStatus = 'pending' | 'accepted' | 'rejected';

export interface NodeProposal {
  readonly key: string;
  readonly node: RoadmapEditNode;
  /** 정본 id 형식의 제안(4.1): 판단 dec-…, 최종 산출물 deliv-… */
  readonly proposedId: string;
}

export interface EdgeProposal {
  readonly key: string;
  readonly edge: RoadmapEditEdge;
}

export interface MoveProposal {
  readonly key: string;
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface WorkerImport {
  readonly fileName: string;
  readonly file: RoadmapEditFile;
  /** 파일을 만든 편집기 판이 이 편집기보다 새로움(24.7: 알림) */
  readonly newerEditor: boolean;
  /** 파일의 정본 판이 지금 초안의 판과 다름(다시 얹음) */
  readonly versionDiffers: boolean;
  readonly dropped: readonly DroppedEditItem[];
  readonly nodes: readonly NodeProposal[];
  readonly edges: readonly EdgeProposal[];
  readonly moves: readonly MoveProposal[];
  /** 참고로만(24.6의 3) */
  readonly hidden: { readonly nodes: readonly string[]; readonly edges: readonly string[] };
}

/** 로드맵 파일과 작업 순서로 작업자 편집의 정본을 만듭니다. */
export function editBaseOf(file: RoadmapFile, orderOf: (id: string) => number | null): RoadmapEditBase {
  return { id: file.id, version: file.version, nodes: file.nodes, edges: file.edges, orderOf };
}

/** my-dec-scope → dec-scope처럼 4.1 형식의 id를 제안합니다. 맞지 않거나 이미 있으면 제목에서 새로 만듭니다. */
export function proposeNodeId(file: RoadmapFile, node: RoadmapEditNode, taken: ReadonlySet<string> = new Set()): string {
  const prefix = node.type === 'decision' ? 'dec-' : 'deliv-';
  const tail = node.id.replace(/^my-/, '').replace(/^(dec|deliv)-/, '');
  const used = new Set([...file.nodes.map((n) => n.id), ...file.edges.map((e) => e.id), ...taken]);
  const fromTitle = slug(node.title);
  if (!/^\d+$/.test(tail) && !used.has(`${prefix}${tail}`)) return `${prefix}${tail}`;
  if (fromTitle && !used.has(`${prefix}${fromTitle}`)) return `${prefix}${fromTitle}`;
  // 제목이 한글뿐이면 번호(dec-1, dec-2 …). 이미 받아들이기로 한 id도 피합니다.
  const probe: RoadmapFile = { ...file, nodes: [...file.nodes, ...[...taken].map((id) => ({ id, type: 'deliverable' as const, title: '', description: '' }))] };
  return suggestNodeId(probe, node.type);
}

/**
 * 작업자 편집 파일을 읽어 제안으로 만듭니다. 스키마 오류면 거부하고(24.5와 같음), 다른 로드맵의 파일도 받지 않습니다.
 * 지금 초안(file)에 다시 얹어 사라진 대상·규칙 위반 항목은 빼고 목록으로 돌려줍니다.
 */
export function readWorkerEdit(text: string, fileName: string, file: RoadmapFile, orderOf: (id: string) => number | null): { ok: true; value: WorkerImport } | { ok: false; errors: string[] } {
  if (new TextEncoder().encode(text).length > WORKER_EDIT_MAX_BYTES) return { ok: false, errors: ['파일이 1MB를 넘습니다. 작업자 편집 파일이 맞는지 확인하세요.'] };
  const parsed = parseRoadmapEditFile(text);
  if (!parsed.ok) return { ok: false, errors: ['작업자 편집 파일의 형식이 맞지 않아 가져오지 않습니다(정책안 24.5).', ...parsed.errors] };
  const worker = parsed.file;
  if (worker.basedOn.roadmap !== file.id) return { ok: false, errors: [`다른 로드맵("${worker.basedOn.roadmap}")의 파일입니다. 이 편집기의 로드맵은 "${file.id}"입니다.`] };
  const { edit, dropped } = rebaseRoadmapEdit(worker, editBaseOf(file, orderOf));
  const taken = new Set<string>();
  const nodes = edit.nodes.map((node) => {
    const proposedId = proposeNodeId(file, node, taken);
    taken.add(proposedId);
    return { key: node.id, node, proposedId };
  });
  const moves = Object.entries(edit.positions).map(([id, p]) => ({ key: `move:${id}`, id, x: p.x, y: p.y }));
  return {
    ok: true,
    value: {
      fileName,
      file: worker,
      newerEditor: compareVersions(worker.editor, ROADMAP_EDITOR_VERSION) > 0,
      versionDiffers: worker.basedOn.roadmapVersion !== file.version,
      dropped,
      nodes,
      edges: edit.edges.map((edge) => ({ key: edge.id, edge })),
      moves,
      hidden: edit.hidden,
    },
  };
}

/** 작업자 노드 id를 받아들인 정본 id로 바꿉니다. 받아들이지 않은 작업자 노드를 가리키면 null */
export function mapEndpoint(id: string, accepted: ReadonlyMap<string, string>): string | null {
  if (!id.startsWith('my-')) return id;
  return accepted.get(id) ?? null;
}

/** 엣지 제안의 끝점(정본 id). 끝의 작업자 노드를 아직 받아들이지 않았으면 그 노드 id(먼저 받아들일 것) */
export function edgeEndpoints(edge: RoadmapEditEdge, accepted: ReadonlyMap<string, string>): { from: string; to: string } | { waitingFor: string[] } {
  const from = mapEndpoint(edge.from, accepted);
  const to = mapEndpoint(edge.to, accepted);
  if (from && to) return { from, to };
  return { waitingFor: [...(from ? [] : [edge.from]), ...(to ? [] : [edge.to])] };
}

/** 엣지 제안의 정본 id(5.2). 끝점을 받아들인 뒤에만 */
export function proposeEdgeId(file: RoadmapFile, edge: RoadmapEditEdge, accepted: ReadonlyMap<string, string>): string | null {
  const ends = edgeEndpoints(edge, accepted);
  if ('waitingFor' in ends) return null;
  return suggestEdgeId(file, { type: edge.type, from: ends.from, to: ends.to, ...(edge.label ? { label: edge.label } : {}) });
}

/** 노드 제안 받아들이기: 정본 id로 판단·최종 산출물을 더합니다(4.2). 작업자 좌표가 있으면 20에 맞춰 씁니다. */
export function acceptNode(file: RoadmapFile, proposal: NodeProposal, id: string): RoadmapFile {
  const node = proposal.node;
  const at = { ...(node.x !== undefined ? { x: Math.round(node.x / 20) * 20 } : {}), ...(node.y !== undefined ? { y: Math.round(node.y / 20) * 20 } : {}) };
  if (node.type === 'decision') return addDecision(file, { parent: node.parent, title: node.title, description: node.description, id, ...at }).file;
  return addDeliverable(file, { title: node.title, description: node.description, id, ...at }).file;
}

/** 엣지 제안 받아들이기(5절). 끝의 작업자 노드를 먼저 받아들여야 합니다. 작업자가 고친 화살표 모양도 그대로 옵니다. */
export function acceptEdge(file: RoadmapFile, proposal: EdgeProposal, accepted: ReadonlyMap<string, string>, id: string): RoadmapFile {
  const ends = edgeEndpoints(proposal.edge, accepted);
  if ('waitingFor' in ends) throw new RoadmapEditError(`먼저 ${ends.waitingFor.join(', ')} 노드 제안을 받아들입니다.`);
  const added = addEdge(file, { type: proposal.edge.type, from: ends.from, to: ends.to, id, ...(proposal.edge.label ? { label: proposal.edge.label } : {}) }).file;
  return setEdgeShape(added, id, shapeOf(proposal.edge));
}

/** 자리 제안 받아들이기: 정본 노드를 작업자가 옮긴 자리로(6.2, 20에 맞춤) */
export function acceptMove(file: RoadmapFile, proposal: MoveProposal): RoadmapFile {
  return moveNode(file, proposal.id, proposal.x, proposal.y);
}
