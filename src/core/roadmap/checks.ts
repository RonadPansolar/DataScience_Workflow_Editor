import { feedbackStandsIn } from '@dsl/validate';
import type { RoadmapFile } from './schema.ts';

// 불러온 로드맵을 읽기만 하고 하는 검사입니다. 라이브러리 저장소 검사(pnpm index) 가운데
// 화면에서 바로 알 수 있는 몇 가지만 같은 문장으로 보입니다. 전체 규칙(N-1~Q-12)은 5단계에서 더합니다.

export type ProblemLevel = 'error' | 'warning' | 'notice';

export interface RoadmapProblem {
  readonly level: ProblemLevel;
  readonly message: string;
  /** 문제가 난 노드나 엣지 id */
  readonly target: string | null;
  /** 규칙 번호 */
  readonly rule?: string;
  /** 문제가 난 슬롯의 id(target은 그 작업) */
  readonly slot?: string;
  /** 문제가 난 어휘 값 `{묶음}.{값}` */
  readonly term?: string;
  /** 문제가 난 레시피의 파일 */
  readonly recipe?: string;
}

export function checkRoadmap(roadmap: RoadmapFile, hasPage: (id: string) => boolean): RoadmapProblem[] {
  const problems: RoadmapProblem[] = [];
  const ids = new Set<string>();
  for (const node of roadmap.nodes) {
    if (ids.has(node.id)) problems.push({ level: 'error', message: `노드 id "${node.id}"가 겹칩니다`, target: node.id });
    ids.add(node.id);
  }
  const edgeIds = new Set<string>();
  for (const edge of roadmap.edges) {
    if (edgeIds.has(edge.id)) problems.push({ level: 'error', message: `엣지 id "${edge.id}"가 겹칩니다`, target: edge.id });
    edgeIds.add(edge.id);
    for (const end of [edge.from, edge.to]) {
      if (!ids.has(end)) problems.push({ level: 'error', message: `엣지 "${edge.id}"가 없는 노드 "${end}"를 가리킵니다`, target: edge.id });
    }
  }
  for (const node of roadmap.nodes) {
    if ((node.type === 'task' || node.type === 'decision') && !roadmap.nodes.some((parent) => parent.id === node.parent && parent.type === 'phase')) {
      problems.push({ level: 'error', message: `노드 "${node.id}"의 부모 단계 "${node.parent}"가 없습니다`, target: node.id });
    }
    if (node.type === 'task' && !hasPage(node.id)) {
      problems.push({ level: 'error', message: `작업 노드 "${node.id}"와 같은 id의 작업 단계 페이지가 없습니다`, target: node.id });
    }
    if (node.type === 'decision') {
      const labelled = roadmap.edges.filter((edge) => edge.from === node.id && edge.type === 'branch' && edge.label);
      if (labelled.length < 2 && !feedbackStandsIn(roadmap, node.id)) {
        problems.push({ level: 'error', message: `판단 노드 "${node.id}"에서 라벨 붙은 branch 엣지가 2개 이상 나가야 합니다`, target: node.id });
      }
    }
  }
  // sequence 엣지만으로 순환이 생기면 안 됩니다(되돌아가기는 feedback).
  const next = new Map<string, string[]>();
  for (const edge of roadmap.edges) {
    if (edge.type !== 'sequence') continue;
    const list = next.get(edge.from) ?? [];
    list.push(edge.to);
    next.set(edge.from, list);
  }
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    state.set(id, 1);
    for (const to of next.get(id) ?? []) {
      const s = state.get(to);
      if (s === 1) return true;
      if (s === undefined && visit(to)) return true;
    }
    state.set(id, 2);
    return false;
  };
  for (const id of next.keys()) {
    if (!state.has(id) && visit(id)) {
      problems.push({ level: 'error', message: 'sequence 엣지만으로 순환이 생깁니다(되돌아가기는 feedback으로 표현합니다)', target: null });
      break;
    }
  }
  for (const node of roadmap.nodes) {
    if (node.type === 'phase' && !roadmap.nodes.some((child) => child.type === 'task' && child.parent === node.id)) {
      problems.push({ level: 'warning', message: `단계 "${node.id}"에 작업이 없습니다`, target: node.id });
    }
  }
  return problems;
}
