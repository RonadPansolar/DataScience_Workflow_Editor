/**
 * 로드맵 검사와 배치 계산 (라이브러리 scripts/build-index.ts의 buildRoadmap에서 옮김, 구축 5-1)
 *
 * 파일 시스템과 네트워크를 쓰지 않는 순수 함수입니다. 검사 스크립트, 사이트, 편집기 웹앱이 같은 코드를 씁니다
 * (로드맵 편집기 정책안 24.2 @dsl/validate). 저장소 검사의 판정과 문장을 바꾸지 않기 위해
 * 검사 순서와 메시지는 옮기기 전과 한 글자도 다르지 않게 둡니다. 규칙 번호는 정책안 12.6의 대응표를 따릅니다.
 */
import {
  LAYOUT,
  GRID as GRID_SIZE,
  PHASES,
  PHASE_INFO,
  STEP_FOLDER,
  roadmapSchema,
  type Phase,
  type RoadmapFile,
  type RoadmapFileNode,
  type RoadmapView,
  type ViewEdge,
  type ViewNode,
  type ViewTaskNode,
} from '@dsl/schema';
import { bendsProblem } from '@dsl/schema/edge-shape';
import { OVER_LANE, defaultEdgeSides, edgeOffset, isDirectlyBelow, viewShape, type RouteNode } from './edge-route.ts';

/** 로드맵 검사 결과 한 건 */
export interface RoadmapFinding {
  /** 로드맵 편집기 정책안 12.6의 규칙 번호(N-1, E-7 등) */
  readonly rule: string;
  readonly level: 'error' | 'warning';
  readonly message: string;
  /** 문제가 난 노드나 엣지 id(있을 때) */
  readonly target?: string;
  /** 로드맵 파일이 아니라 페이지 파일의 문제일 때 그 파일(저장소 루트 기준 경로) */
  readonly file?: string;
}

/**
 * 로드맵이 읽는 지식 베이스 페이지. 검사 스크립트의 색인 페이지(lib/kb-index.ts의 IndexPage)가 그대로 맞고,
 * 편집기는 같은 모양으로 만들어 넘깁니다.
 */
export interface RoadmapPage {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly file: string;
  readonly status: 'draft' | 'review' | 'published' | 'deprecated';
  readonly level?: 'beginner' | 'intermediate' | 'advanced';
  readonly aliases: readonly string[];
  readonly props: Readonly<Record<string, unknown>>;
  readonly relations: Readonly<Record<string, readonly string[]>>;
  readonly reverse: Readonly<Record<string, readonly string[]>>;
}

export interface RoadmapBuildResult {
  /** 스키마를 통과하지 못하면 없음 */
  readonly view?: RoadmapView;
  readonly findings: readonly RoadmapFinding[];
}

type Rect = { x: number; y: number; width: number; height: number };

/**
 * 로드맵 JSON(파싱한 값)과 지식 베이스 페이지로 검사하고 화면 데이터(.generated/roadmap-view.json)를 만듭니다.
 * 검사 결과는 저장소 검사가 내던 순서 그대로입니다.
 */
export function buildRoadmapView(input: unknown, pages: Readonly<Record<string, RoadmapPage>>): RoadmapBuildResult {
  const findings: RoadmapFinding[] = [];
  const err = (rule: string, message: string, target?: string, file?: string) =>
    findings.push({ rule, level: 'error', message, ...(target ? { target } : {}), ...(file ? { file } : {}) });
  const warn = (rule: string, message: string, target?: string) =>
    findings.push({ rule, level: 'warning', message, ...(target ? { target } : {}) });

  const parsed = roadmapSchema.safeParse(input);
  if (!parsed.success) {
    for (const i of parsed.error.issues) err(i.path.includes('slots') ? 'S-1' : 'N-1', `${i.path.join('.')} — ${i.message}`);
    return { findings };
  }
  const roadmap: RoadmapFile = parsed.data;

  const nodeById = new Map<string, RoadmapFileNode>();
  for (const n of roadmap.nodes) {
    if (nodeById.has(n.id)) err('N-2', `노드 ID "${n.id}"가 두 번 있습니다`, n.id);
    nodeById.set(n.id, n);
  }
  const edgeIds = new Set<string>();
  for (const e of roadmap.edges) {
    if (edgeIds.has(e.id)) err('N-2', `엣지 ID "${e.id}"가 두 번 있습니다`, e.id);
    edgeIds.add(e.id);
    if (!nodeById.has(e.from)) err('E-1', `엣지 "${e.id}"의 from "${e.from}" 노드가 없습니다`, e.id);
    if (!nodeById.has(e.to)) err('E-1', `엣지 "${e.id}"의 to "${e.to}" 노드가 없습니다`, e.id);
  }

  // 단계 노드
  const phaseNodes = roadmap.nodes.filter((n) => n.type === 'phase');
  const phaseIdOf = new Map<Phase, string>();
  for (const n of phaseNodes) {
    if (n.type !== 'phase') continue;
    if (phaseIdOf.has(n.phase)) err('N-3', `단계 "${n.phase}"의 phase 노드가 두 개입니다`, n.id);
    phaseIdOf.set(n.phase, n.id);
  }
  for (const ph of PHASES) if (!phaseIdOf.has(ph)) err('N-3', `단계 "${ph}"의 phase 노드가 없습니다`);

  // 작업 노드 ↔ 작업 단계 페이지 (정책: 상호 검증)
  const stepPages = Object.values(pages).filter((p) => p.type === 'step');
  const taskNodes = roadmap.nodes.filter((n) => n.type === 'task');
  for (const t of taskNodes) {
    if (t.type !== 'task') continue;
    const page = pages[t.id];
    if (!page || page.type !== 'step') {
      err('N-5', `작업 노드 "${t.id}"에 해당하는 작업 단계 페이지가 없습니다`, t.id);
      continue;
    }
    const parent = nodeById.get(t.parent);
    if (!parent || parent.type !== 'phase') {
      err('N-6', `작업 노드 "${t.id}"의 parent "${t.parent}"가 phase 노드가 아닙니다`, t.id);
      continue;
    }
    if (parent.phase !== page.props.phase) {
      err('N-7', `작업 노드 "${t.id}"는 ${parent.phase} 단계에 있지만 페이지의 phase는 ${String(page.props.phase)}입니다`, t.id);
    }
  }
  for (const page of stepPages) {
    const count = taskNodes.filter((t) => t.id === page.id).length;
    if (count === 0) err('N-5', '로드맵에 이 작업 단계 노드가 없습니다', page.id, page.file);
  }
  // 같은 단계 안 order 중복
  for (const ph of PHASES) {
    const orders = stepPages.filter((p) => p.props.phase === ph).map((p) => p.props.order as number);
    const dup = orders.filter((o, i) => orders.indexOf(o) !== i);
    if (dup.length) err('N-8', `단계 "${ph}" 안에서 order ${[...new Set(dup)].join(', ')}가 겹칩니다`, phaseIdOf.get(ph));
  }

  // 좌표 계산 (정책: 격자 규칙). JSON에 좌표가 있으면 그것을 우선합니다.
  const pos = layoutRoadmap(roadmap, (id) => pages[id]?.props.order as number | undefined, phaseIdOf);

  // 겹침과 단계 상자 밖 검사
  const children = new Map<string, string[]>();
  for (const n of roadmap.nodes) {
    if (n.type === 'task' || n.type === 'decision') {
      (children.get(n.parent) ?? children.set(n.parent, []).get(n.parent)!).push(n.id);
    }
  }
  for (const [parentId, kids] of children) {
    const parent = pos.get(parentId);
    if (!parent) continue;
    for (const id of kids) {
      const r = pos.get(id)!;
      if (r.x < 0 || r.y < 48 || r.x + r.width > parent.width || r.y + r.height > parent.height) {
        err('G-1', `노드 "${id}"가 단계 상자 "${parentId}" 밖으로 나갑니다`, id);
      }
    }
    for (let i = 0; i < kids.length; i++) {
      for (let j = i + 1; j < kids.length; j++) {
        const ki = kids[i]!;
        const kj = kids[j]!;
        const a = pos.get(ki)!;
        const b = pos.get(kj)!;
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        if (overlap) err('G-2', `노드 "${ki}"와 "${kj}"가 겹칩니다`, kj);
      }
    }
  }

  // sequence 엣지만으로 순환이 생기면 안 됨
  if (hasSequenceCycle(roadmap)) {
    err('E-6', 'sequence 엣지만으로 순환이 생깁니다 (되돌아가기는 feedback으로 표현합니다)');
  }

  // 판단 노드: 라벨 붙은 branch 2개 이상. 하나뿐이면 단계의 되돌아가기가 나머지 갈래를 대신할 때만(feedbackStandsIn)
  for (const n of roadmap.nodes) {
    if (n.type !== 'decision') continue;
    const out = roadmap.edges.filter((e) => e.from === n.id && e.type === 'branch' && e.label);
    if (out.length < 2 && !feedbackStandsIn(roadmap, n.id)) err('N-9', `판단 노드 "${n.id}"에서 라벨 붙은 branch 엣지가 2개 이상 나가야 합니다`, n.id);
  }

  // 도달 가능성 (경고): 첫 단계에서 sequence·branch로 닿지 않는 작업
  const reached = reachableFromStart(roadmap, pos, children, nodeById, phaseIdOf);
  for (const t of taskNodes) {
    if (!reached.has(t.id)) warn('E-7', `작업 "${t.id}"는 첫 단계에서 진행 흐름으로 닿지 않습니다`, t.id);
  }

  // 선 모양(정책안 5.2): 꺾임 수가 나오는 면·들어가는 면과 맞아야 합니다.
  for (const e of roadmap.edges) {
    const problem = bendsProblem(e);
    if (problem) err('E-10', `엣지 "${e.id}"의 ${problem}`, e.id);
  }

  const viewEdges = routeEdges(roadmap, nodeById, phaseIdOf, pos);

  // 노드 정보 합치기 (지식 베이스 속성)
  const link = (id: string) => ({ id, title: pages[id]?.title ?? id, url: pages[id]?.url ?? '#' });
  // 단계 상자 위쪽의 들어오는 손잡이 수: 되돌아가기 점선과 위로 도는 갈래
  const feedbackInCount = new Map<string, number>();
  for (const e of viewEdges) {
    if (e.targetHandle.startsWith('top-in-')) feedbackInCount.set(e.target, (feedbackInCount.get(e.target) ?? 0) + 1);
  }
  const viewNodes: ViewNode[] = [];
  const ordered = [
    ...roadmap.nodes.filter((n) => n.type === 'phase'),
    ...roadmap.nodes.filter((n) => n.type === 'task' || n.type === 'decision'),
    ...roadmap.nodes.filter((n) => n.type === 'deliverable'),
  ];
  for (const n of ordered) {
    const p = pos.get(n.id);
    if (!p) continue;
    if (n.type === 'phase') {
      const info = PHASE_INFO[n.phase];
      const hub = Object.values(pages).find((pg) => pg.type === 'hub' && pg.id === n.id);
      viewNodes.push({
        type: 'phase',
        id: n.id,
        ...p,
        phase: n.phase,
        title: n.title,
        en: info.en,
        color: info.color,
        description: n.description ?? hub?.description ?? info.summary,
        url: hub?.url ?? `/kb/${STEP_FOLDER}/${info.folder}`,
        taskIds: (children.get(n.id) ?? []).filter((id) => nodeById.get(id)?.type === 'task'),
        feedbackInHandles: Math.max(1, feedbackInCount.get(n.id) ?? 0),
      });
    } else if (n.type === 'task') {
      const page = pages[n.id];
      const parent = nodeById.get(n.parent);
      if (!page || !parent || parent.type !== 'phase') continue;
      const errorIds = page.reverse['error.steps'] ?? [];
      const node: ViewTaskNode = {
        type: 'task',
        id: n.id,
        ...p,
        parent: n.parent,
        phase: parent.phase,
        color: PHASE_INFO[parent.phase].color,
        order: page.props.order as number,
        title: page.title,
        description: page.description,
        url: page.url,
        crispTask: page.props.crisp_task as string,
        outputs: page.props.outputs as string[],
        level: page.level,
        status: page.status,
        optional: n.optional ?? false,
        theories: (page.relations.theories ?? []).map(link),
        code: (page.relations.code ?? []).map(link),
        errorsTotal: errorIds.length,
        errorsOpen: errorIds.filter((id) => pages[id]?.props.resolved === false).length,
        aliases: [...page.aliases],
      };
      viewNodes.push(node);
    } else if (n.type === 'decision') {
      const parent = nodeById.get(n.parent);
      if (!parent || parent.type !== 'phase') continue;
      viewNodes.push({
        type: 'decision',
        id: n.id,
        ...p,
        parent: n.parent,
        phase: parent.phase,
        color: PHASE_INFO[parent.phase].color,
        title: n.title,
        description: n.description,
      });
    } else {
      viewNodes.push({ type: 'deliverable', id: n.id, ...p, title: n.title, description: n.description });
    }
  }

  return {
    view: {
      id: roadmap.id,
      title: roadmap.title,
      version: roadmap.version,
      grid: roadmap.grid,
      nodes: viewNodes,
      edges: viewEdges,
      taskCount: taskNodes.length,
    },
    findings,
  };
}

/**
 * 좌표와 크기 계산(정책안 6.1, 명세 1.1의 격자 규칙). JSON에 좌표가 있으면 그것을 우선합니다.
 * 작업 노드의 기본 자리는 작업 단계 페이지의 order로 정하므로 order를 읽는 함수를 받습니다.
 * 단계 상자는 모두 같은 높이로, 가장 아래 자식 노드 + 여백 20까지 늘어납니다.
 */
export function layoutRoadmap(
  roadmap: RoadmapFile,
  orderOf: (taskId: string) => number | undefined,
  phaseIdOf: ReadonlyMap<Phase, string> = phaseIds(roadmap),
): Map<string, Rect> {
  const L = LAYOUT;
  const pos = new Map<string, Rect>();
  const phaseNodes = roadmap.nodes.filter((n) => n.type === 'phase');
  for (const n of phaseNodes) {
    if (n.type !== 'phase') continue;
    const i = PHASES.indexOf(n.phase);
    pos.set(n.id, {
      x: n.x ?? i * (L.phaseWidth + L.phaseGap),
      y: n.y ?? 0,
      width: n.width ?? L.phaseWidth,
      height: n.height ?? L.phaseHeight,
    });
  }
  const maxOrder: Record<string, number> = {};
  for (const n of roadmap.nodes) {
    if (n.type !== 'task') continue;
    const order = orderOf(n.id) ?? 1;
    maxOrder[n.parent] = Math.max(maxOrder[n.parent] ?? 0, order);
    pos.set(n.id, {
      x: n.x ?? L.taskInsetX,
      y: n.y ?? L.taskTop + (order - 1) * L.taskStep,
      width: L.taskWidth,
      height: L.taskHeight,
    });
  }
  const decisionsSeen: Record<string, number> = {};
  for (const n of roadmap.nodes) {
    if (n.type !== 'decision') continue;
    const slot = (maxOrder[n.parent] ?? 0) + (decisionsSeen[n.parent] ?? 0);
    decisionsSeen[n.parent] = (decisionsSeen[n.parent] ?? 0) + 1;
    pos.set(n.id, {
      x: n.x ?? L.taskInsetX,
      y: n.y ?? L.taskTop + slot * L.taskStep,
      width: L.taskWidth,
      height: L.taskHeight,
    });
  }
  // 단계 상자 높이 자동 조정 (명세 1.1): 가장 아래 자식 노드 + 여백 20. 모든 단계 상자를 같은 높이로 맞춥니다.
  // JSON에 height가 적혀 있어도 필요한 높이보다 작으면 필요한 높이를 씁니다.
  const bottomPad = L.phaseHeight - (L.taskTop + 4 * L.taskStep + L.taskHeight); // 기본 5칸일 때 640이 되도록 (20)
  let uniformHeight: number = L.phaseHeight;
  for (const n of phaseNodes) {
    if (n.type !== 'phase') continue;
    const kids = roadmap.nodes.filter((c) => (c.type === 'task' || c.type === 'decision') && c.parent === n.id);
    const lowest = Math.max(
      0,
      ...kids.map((c) => {
        const r = pos.get(c.id);
        return r ? r.y + r.height : 0;
      }),
    );
    const needed = Math.ceil((lowest + bottomPad) / GRID_SIZE) * GRID_SIZE;
    uniformHeight = Math.max(uniformHeight, needed);
  }
  for (const n of phaseNodes) {
    if (n.type !== 'phase') continue;
    const r = pos.get(n.id)!;
    r.height = Math.max(n.height ?? 0, uniformHeight);
  }

  const deployPhase = pos.get(phaseIdOf.get('de') ?? '');
  let dk = 0;
  for (const n of roadmap.nodes) {
    if (n.type !== 'deliverable') continue;
    pos.set(n.id, {
      x: n.x ?? (deployPhase?.x ?? 0) + dk * (L.deliverableWidth + L.deliverableGap),
      y: n.y ?? (deployPhase?.y ?? 0) + (deployPhase?.height ?? 0) + L.deliverableTop,
      width: L.deliverableWidth,
      height: L.deliverableHeight,
    });
    dk++;
  }
  return pos;
}

/** 단계 → 단계 노드 id. 같은 단계의 노드가 둘이면 뒤의 것(검사 스크립트와 같음) */
export function phaseIds(roadmap: RoadmapFile): Map<Phase, string> {
  const map = new Map<Phase, string>();
  for (const n of roadmap.nodes) if (n.type === 'phase') map.set(n.phase, n.id);
  return map;
}

/** sequence 엣지만으로 도는 고리가 있는지(E-6) */
export function hasSequenceCycle(roadmap: RoadmapFile): boolean {
  const seqAdj = new Map<string, string[]>();
  for (const e of roadmap.edges) {
    if (e.type === 'sequence') (seqAdj.get(e.from) ?? seqAdj.set(e.from, []).get(e.from)!).push(e.to);
  }
  const state = new Map<string, 0 | 1 | 2>();
  const dfs = (id: string): boolean => {
    state.set(id, 1);
    for (const next of seqAdj.get(id) ?? []) {
      const s = state.get(next);
      if (s === 1) return true;
      if (s === undefined && dfs(next)) return true;
    }
    state.set(id, 2);
    return false;
  };
  for (const id of seqAdj.keys()) {
    if (!state.has(id) && dfs(id)) return true;
  }
  return false;
}

/**
 * 판단의 "아니오" 갈래를 그 판단이 든 단계의 되돌아가기(feedback)가 대신하는지(N-9의 예외, 2026-12-25 결정 L6-17).
 * 같은 곳으로 가는 실선 "아니오"와 점선 되돌아가기를 두 줄로 그리지 않으려고 둡니다. 아래를 모두 지킬 때만 참입니다.
 *  - 판단에서 나가는 branch가 하나뿐이고 라벨이 있으며, 뒤 단계 상자로 감
 *  - 판단의 단계 상자에서 앞 단계 상자로 가는, 라벨 붙은 feedback이 있음
 */
export function feedbackStandsIn(roadmap: Pick<RoadmapFile, 'nodes' | 'edges'>, decisionId: string): boolean {
  const phaseOrder = (id: string) => {
    const node = roadmap.nodes.find((n) => n.id === id);
    return node?.type === 'phase' ? PHASES.indexOf(node.phase) : -1;
  };
  const decision = roadmap.nodes.find((n) => n.id === decisionId);
  if (decision?.type !== 'decision') return false;
  const own = phaseOrder(decision.parent);
  const branches = roadmap.edges.filter((e) => e.from === decisionId && e.type === 'branch');
  const [only] = branches;
  if (own < 0 || branches.length !== 1 || !only?.label || phaseOrder(only.to) <= own) return false;
  return roadmap.edges.some((e) => {
    const to = phaseOrder(e.to);
    return e.type === 'feedback' && e.from === decision.parent && Boolean(e.label) && to >= 0 && to < own;
  });
}

/**
 * 비즈니스 이해 단계에서 sequence·branch를 따라 닿는 노드(정책안 5.4, E-7).
 * 단계에 닿으면 그 단계의 맨 위 작업(화면 y가 가장 작은 작업)으로 들어갑니다. feedback은 넣지 않습니다.
 */
export function reachableFromStart(
  roadmap: RoadmapFile,
  pos: ReadonlyMap<string, Rect>,
  children: ReadonlyMap<string, readonly string[]>,
  nodeById: ReadonlyMap<string, RoadmapFileNode>,
  phaseIdOf: ReadonlyMap<Phase, string>,
): Set<string> {
  const firstTaskOf = new Map<string, string>();
  for (const [parentId, kids] of children) {
    const sorted = kids.filter((id) => nodeById.get(id)?.type === 'task').sort((a, b) => pos.get(a)!.y - pos.get(b)!.y);
    if (sorted[0]) firstTaskOf.set(parentId, sorted[0]);
  }
  const forward = new Map<string, string[]>();
  for (const e of roadmap.edges) {
    if (e.type === 'feedback') continue;
    (forward.get(e.from) ?? forward.set(e.from, []).get(e.from)!).push(e.to);
  }
  const startPhase = phaseIdOf.get('bu');
  const reached = new Set<string>();
  const queue = startPhase ? [startPhase] : [];
  while (queue.length) {
    const id = queue.shift()!;
    if (reached.has(id)) continue;
    reached.add(id);
    const first = firstTaskOf.get(id);
    if (first) queue.push(first);
    for (const next of forward.get(id) ?? []) queue.push(next);
  }
  return reached;
}

/**
 * 엣지의 손잡이와 경로 꺾임 거리(정책안 5.2의 기본 손잡이). 파일에는 고친 모양만 적고, 비워 두면 edge-route.ts의 자동 방향을 씁니다.
 * feedback은 도착 단계 위쪽 손잡이를 나눠 쓰고, 먼 곳에서 오는 선이 왼쪽입니다. pos는 배치 계산 결과(없으면 같은 단계의 진행은 아래 → 위).
 */
export function routeEdges(
  roadmap: RoadmapFile,
  nodeById: ReadonlyMap<string, RoadmapFileNode>,
  phaseIdOf: ReadonlyMap<Phase, string>,
  pos?: ReadonlyMap<string, Rect>,
): ViewEdge[] {
  type FileEdge = (typeof roadmap.edges)[number];
  const columnOf = (id: string) => {
    const n = nodeById.get(id);
    if (!n) return 0;
    const phaseNodeId = n.type === 'phase' ? n.id : n.type === 'deliverable' ? phaseIdOf.get('de')! : n.parent;
    const ph = nodeById.get(phaseNodeId);
    return ph && ph.type === 'phase' ? PHASES.indexOf(ph.phase) : 0;
  };
  // 앞 단계 상자로 되돌아가는 판단 갈래(손잡이를 적지 않은 것): 상자들을 가로지르지 않게 위로 돌려 그립니다.
  const isOver = (e: FileEdge) =>
    e.type === 'branch' &&
    !e.fromSide &&
    !e.toSide &&
    nodeById.get(e.from)?.type === 'decision' &&
    nodeById.get(e.to)?.type === 'phase' &&
    columnOf(e.to) < columnOf(e.from);
  // 단계 상자 위쪽 자리를 나눠 쓰는 되돌아가기. 들어가는 면을 적었거나 작업끼리 잇는 것은 그 면의 손잡이로 갑니다.
  const usesSlot = (e: FileEdge) => e.type === 'feedback' && !e.toSide && nodeById.get(e.to)?.type === 'phase';
  const feedbackByTarget = new Map<string, FileEdge[]>();
  const overByTarget = new Map<string, FileEdge[]>();
  for (const e of roadmap.edges) {
    if (usesSlot(e)) (feedbackByTarget.get(e.to) ?? feedbackByTarget.set(e.to, []).get(e.to)!).push(e);
    else if (isOver(e)) (overByTarget.get(e.to) ?? overByTarget.set(e.to, []).get(e.to)!).push(e);
  }
  const farFirst = (target: string) => (a: FileEdge, b: FileEdge) =>
    Math.abs(columnOf(b.from) - columnOf(target)) - Math.abs(columnOf(a.from) - columnOf(target));
  const feedbackSlot = new Map<string, number>();
  for (const [target, list] of feedbackByTarget) {
    // 가장 먼 곳에서 오는 선이 가장 왼쪽 손잡이로 (선끼리 교차하지 않게)
    [...list].sort(farFirst(target)).forEach((e, i) => feedbackSlot.set(e.id, i));
  }
  // 위로 도는 갈래는 되돌아가기 점선보다 낮은 길로 오므로 그 오른쪽 손잡이를 씁니다.
  for (const [target, list] of overByTarget) {
    const base = feedbackByTarget.get(target)?.length ?? 0;
    [...list].sort(farFirst(target)).forEach((e, i) => feedbackSlot.set(e.id, base + i));
  }

  const placed = (id: string): RouteNode | undefined => {
    const n = nodeById.get(id);
    const r = pos?.get(id);
    return n && r ? { id, type: n.type, parent: n.type === 'task' || n.type === 'decision' ? n.parent : undefined, ...r } : undefined;
  };
  const siblings = roadmap.nodes.map((n) => placed(n.id)).filter((n): n is RouteNode => n !== undefined);

  return roadmap.edges.map((e) => {
    const columns = columnOf(e.to) - columnOf(e.from);
    const [ds, dt] = defaultEdgeSides({
      type: e.type,
      label: e.label,
      from: nodeById.get(e.from)?.type,
      to: nodeById.get(e.to)?.type,
      columns,
      below: isDirectlyBelow(placed(e.from), placed(e.to), siblings),
    });
    const fromSide = e.fromSide ?? ds;
    const toSide = e.toSide ?? dt;
    const shape = viewShape(e);
    const extra = shape ? { shape } : {};
    if (isOver(e)) {
      return {
        id: e.id,
        type: e.type,
        source: e.from,
        target: e.to,
        sourceHandle: 'left-out',
        targetHandle: `top-in-${feedbackSlot.get(e.id) ?? 0}`,
        label: e.label,
        offset: OVER_LANE,
        route: 'over' as const,
        ...extra,
      };
    }
    return {
      id: e.id,
      type: e.type,
      source: e.from,
      target: e.to,
      sourceHandle: `${fromSide}-out`,
      targetHandle: usesSlot(e) ? `top-in-${feedbackSlot.get(e.id) ?? 0}` : `${toSide}-in`,
      label: e.label,
      offset: edgeOffset(e.type, fromSide, toSide, columns),
      ...extra,
    };
  });
}
