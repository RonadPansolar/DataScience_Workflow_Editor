/**
 * 로드맵 데이터 형식 (정책: 로드맵 구축 정책 "데이터 형식", 라이브러리 lib/roadmap-schema.ts에서 옮김)
 * 기준 데이터: content/roadmap/crisp-dm.json
 */
import { z } from 'zod';
import { EDGE_SHAPE_LIMITS, EDGE_SIDES, EDGE_STEP, type EdgeShape } from './edge-shape.ts';
import { PHASES } from './phases.ts';
import { roadmapSlotSchema } from './slots.ts';

export const GRID = 20;

/** 격자 규칙 (정책: "배치 정책") */
export const LAYOUT = {
  phaseWidth: 260,
  phaseGap: 60,
  phaseHeight: 640,
  taskWidth: 220,
  taskHeight: 80,
  taskInsetX: 20,
  taskTop: 60,
  taskStep: 120,
  deliverableWidth: 120,
  deliverableHeight: 80,
  deliverableGap: 20,
  deliverableTop: 60,
} as const;

const side = z.enum(EDGE_SIDES);
const step = (limit: number, name: string) => z.number().int(`${name}는 정수입니다`).multipleOf(EDGE_STEP, `${name}는 ${EDGE_STEP}의 배수입니다`).min(-limit).max(limit);

/** 엣지의 모양 필드(정책안 5.2). 작업자 편집의 내 연결선도 같은 필드를 씁니다. */
export const edgeShapeFields = {
  fromSide: side.optional(),
  toSide: side.optional(),
  fromShift: step(EDGE_SHAPE_LIMITS.shift, '붙는 자리').optional(),
  toShift: step(EDGE_SHAPE_LIMITS.shift, '붙는 자리').optional(),
  bends: z.array(step(EDGE_SHAPE_LIMITS.coordinate, '꺾임 자리')).min(1).max(EDGE_SHAPE_LIMITS.bends).optional(),
  labelAt: z.number().int('라벨 자리는 정수(%)입니다').min(0).max(100).optional(),
};
const nodeId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const coord = z
  .number()
  .int('좌표는 정수입니다')
  .refine((v) => v % GRID === 0, { message: `좌표는 ${GRID}의 배수입니다` });

const baseNode = {
  id: nodeId,
  x: coord.optional(),
  y: coord.optional(),
};

export const roadmapNodeSchema = z.discriminatedUnion('type', [
  z.object({
    ...baseNode,
    type: z.literal('phase'),
    phase: z.enum(PHASES),
    title: z.string(),
    description: z.string().optional(),
    width: coord.optional(),
    height: coord.optional(),
  }),
  z.object({
    ...baseNode,
    type: z.literal('task'),
    parent: nodeId,
    optional: z.boolean().optional(),
    /** 작업자가 고를 결정들(정책안 7절, 구축 6-1). 목록의 순서가 화면의 순서입니다. */
    slots: z.array(roadmapSlotSchema).optional(),
  }),
  z.object({
    ...baseNode,
    type: z.literal('decision'),
    parent: nodeId,
    title: z.string(),
    description: z.string(),
  }),
  z.object({
    ...baseNode,
    type: z.literal('deliverable'),
    title: z.string(),
    description: z.string(),
  }),
]);

export const roadmapEdgeSchema = z.object({
  id: nodeId,
  type: z.enum(['sequence', 'feedback', 'branch']),
  from: nodeId,
  to: nodeId,
  label: z.string().optional(),
  ...edgeShapeFields,
});

export const roadmapSchema = z.object({
  version: z.number().int().positive(),
  id: nodeId,
  title: z.string(),
  grid: z.literal(GRID),
  nodes: z.array(roadmapNodeSchema),
  edges: z.array(roadmapEdgeSchema),
});

export type RoadmapFile = z.infer<typeof roadmapSchema>;
export type RoadmapFileNode = z.infer<typeof roadmapNodeSchema>;
export type RoadmapFileEdge = z.infer<typeof roadmapEdgeSchema>;
export type Side = z.infer<typeof side>;

/* ------------------------------------------------------------------ */
/* 빌드 결과(.generated/roadmap-view.json) 형식                          */
/* ------------------------------------------------------------------ */

export interface ViewLink {
  id: string;
  title: string;
  url: string;
}

export interface ViewNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  description: string;
  url?: string;
}

export interface ViewPhaseNode extends ViewNodeBase {
  type: 'phase';
  phase: (typeof PHASES)[number];
  en: string;
  color: string;
  taskIds: string[];
  feedbackInHandles: number;
}

export interface ViewTaskNode extends ViewNodeBase {
  type: 'task';
  parent: string;
  phase: (typeof PHASES)[number];
  color: string;
  order: number;
  crispTask: string;
  outputs: string[];
  level?: 'beginner' | 'intermediate' | 'advanced';
  status: 'draft' | 'review' | 'published' | 'deprecated';
  optional: boolean;
  theories: ViewLink[];
  code: ViewLink[];
  errorsOpen: number;
  errorsTotal: number;
  aliases: string[];
}

export interface ViewDecisionNode extends ViewNodeBase {
  type: 'decision';
  parent: string;
  phase: (typeof PHASES)[number];
  color: string;
}

export interface ViewDeliverableNode extends ViewNodeBase {
  type: 'deliverable';
}

export type ViewNode = ViewPhaseNode | ViewTaskNode | ViewDecisionNode | ViewDeliverableNode;

export interface ViewEdge {
  id: string;
  type: 'sequence' | 'feedback' | 'branch';
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: string;
  label?: string;
  /** smoothstep 경로가 손잡이에서 처음 꺾이기까지의 거리. route가 'over'이면 상자 위 길의 높이 */
  offset?: number;
  /**
   * 'over': 앞 단계 상자로 되돌아가는 판단 갈래. 출발 상자 왼쪽 틈으로 올라가 상자들 위로 지나
   * 도착 단계 상자 위쪽으로 들어갑니다(로드맵 편집기 정책안 5.2). 없으면 보통 꺾은 선입니다.
   */
  route?: 'over';
  /** 자동으로 그리지 않고 적은 모양(정책안 5.2). 나오는 면·들어가는 면은 손잡이에 있습니다. */
  shape?: Pick<EdgeShape, 'fromShift' | 'toShift' | 'bends' | 'labelAt'>;
}

export interface RoadmapView {
  id: string;
  title: string;
  version: number;
  grid: number;
  /** 부모(단계) 노드가 자식보다 앞에 오도록 정렬된 목록 */
  nodes: ViewNode[];
  edges: ViewEdge[];
  taskCount: number;
}
