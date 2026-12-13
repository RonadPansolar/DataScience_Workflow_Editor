import type { RoadmapProblem } from './checks.ts';
import { PHASE_INFO, PHASES, type Phase } from './schema.ts';
import type { RoadmapView, ViewNode } from './view.ts';

// 첫 화면의 "로드맵 개요"(로드맵 편집기 정책안 14.4). 가장 낮은 확대 수준의 모양(19.6)으로 그립니다:
// 단계 상자와 단계 이름, 문제가 있는 노드는 배지 점, 엣지는 단계 사이의 굵은 선만.

export interface ProblemDot {
  readonly id: string;
  /** 단계 상자 안의 상대 위치(0~1) */
  readonly x: number;
  readonly y: number;
}

export interface OverviewPhase {
  /** 단계 노드 id(phase-bu 등) */
  readonly id: string;
  readonly phase: Phase;
  /** 1~6 */
  readonly order: number;
  readonly title: string;
  readonly en: string;
  readonly color: string;
  readonly tasks: number;
  readonly decisions: number;
  /** 짝 페이지가 작성 중인 작업 */
  readonly draftTasks: number;
  /** 이 단계 상자와 그 안 노드, 이 단계에서 나가는 엣지의 문제 수 */
  readonly problems: number;
  readonly dots: readonly ProblemDot[];
}

export interface OverviewLink {
  readonly from: Phase;
  readonly to: Phase;
  /** 뒤 단계로 가면 forward, 앞 단계로 돌아가면 back */
  readonly direction: 'forward' | 'back';
  readonly edges: readonly string[];
  /** 되돌아가기(feedback) 엣지가 들어 있음 */
  readonly feedback: boolean;
}

export interface RoadmapOverview {
  readonly title: string;
  /** 로드맵 판(crisp-dm.json의 version) */
  readonly version: number;
  readonly phases: readonly OverviewPhase[];
  /** 서로 다른 단계를 잇는 엣지를 단계 쌍마다 하나로 모은 것 */
  readonly links: readonly OverviewLink[];
  readonly deliverables: number;
  readonly nodes: number;
  readonly edges: number;
  readonly errors: number;
  readonly warnings: number;
  /** 어느 단계에도 매이지 않은 문제(대상 없는 검사 결과 등) */
  readonly unplaced: number;
}

function clamp(value: number): number {
  return Math.min(0.96, Math.max(0.04, value));
}

export function roadmapOverview(view: RoadmapView, problems: readonly RoadmapProblem[]): RoadmapOverview {
  const nodeById = new Map(view.nodes.map((node) => [node.id, node] as const));
  const phaseNodes = new Map<Phase, ViewNode>();
  for (const node of view.nodes) if (node.type === 'phase' && node.phase && !phaseNodes.has(node.phase)) phaseNodes.set(node.phase, node);

  const phaseOfNode = (id: string): Phase | null => nodeById.get(id)?.phase ?? null;
  const phaseOfTarget = (target: string | null): Phase | null => {
    if (!target) return null;
    if (nodeById.has(target)) return phaseOfNode(target);
    const edge = view.edges.find((candidate) => candidate.id === target);
    return edge ? phaseOfNode(edge.from) : null;
  };

  const problemCount = new Map<Phase, number>();
  const dotIds = new Map<Phase, Set<string>>();
  let unplaced = 0;
  for (const problem of problems) {
    const phase = phaseOfTarget(problem.target);
    if (!phase) {
      unplaced += 1;
      continue;
    }
    problemCount.set(phase, (problemCount.get(phase) ?? 0) + 1);
    const node = problem.target ? nodeById.get(problem.target) : undefined;
    // 엣지의 문제는 출발 노드에 점을 찍습니다.
    const dotNode = node ?? nodeById.get(view.edges.find((edge) => edge.id === problem.target)?.from ?? '');
    if (dotNode) {
      const set = dotIds.get(phase) ?? new Set<string>();
      set.add(dotNode.id);
      dotIds.set(phase, set);
    }
  }

  const phases = PHASES.flatMap((phase, index): OverviewPhase[] => {
    const box = phaseNodes.get(phase);
    if (!box) return [];
    const inside = view.nodes.filter((node) => node.parent === box.id);
    const dots = [...(dotIds.get(phase) ?? [])].map((id): ProblemDot => {
      const node = nodeById.get(id)!;
      if (node.id === box.id) return { id, x: 0.5, y: 0.04 };
      return {
        id,
        x: clamp((node.x + node.width / 2 - box.x) / Math.max(1, box.width)),
        y: clamp((node.y + node.height / 2 - box.y) / Math.max(1, box.height)),
      };
    });
    return [
      {
        id: box.id,
        phase,
        order: index + 1,
        title: box.title || PHASE_INFO[phase].title,
        en: PHASE_INFO[phase].en,
        color: PHASE_INFO[phase].color,
        tasks: inside.filter((node) => node.type === 'task').length,
        decisions: inside.filter((node) => node.type === 'decision').length,
        draftTasks: inside.filter((node) => node.type === 'task' && node.status === 'draft').length,
        problems: problemCount.get(phase) ?? 0,
        dots,
      },
    ];
  });

  const linkMap = new Map<string, { from: Phase; to: Phase; edges: string[]; feedback: boolean }>();
  for (const edge of view.edges) {
    const from = phaseOfNode(edge.from);
    const to = phaseOfNode(edge.to);
    if (!from || !to || from === to) continue;
    const key = `${from}>${to}`;
    const entry = linkMap.get(key) ?? { from, to, edges: [], feedback: false };
    entry.edges.push(edge.id);
    if (edge.type === 'feedback') entry.feedback = true;
    linkMap.set(key, entry);
  }
  const links = [...linkMap.values()]
    .map((link): OverviewLink => ({ ...link, direction: PHASES.indexOf(link.to) > PHASES.indexOf(link.from) ? 'forward' : 'back' }))
    .sort((a, b) => PHASES.indexOf(a.from) - PHASES.indexOf(b.from) || PHASES.indexOf(a.to) - PHASES.indexOf(b.to));

  return {
    title: view.title,
    version: view.version,
    phases,
    links,
    deliverables: view.nodes.filter((node) => node.type === 'deliverable').length,
    nodes: view.nodes.length,
    edges: view.edges.length,
    errors: problems.filter((problem) => problem.level === 'error').length,
    warnings: problems.filter((problem) => problem.level === 'warning').length,
    unplaced,
  };
}
