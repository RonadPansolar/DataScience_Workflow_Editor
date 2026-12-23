/**
 * 로드맵 데이터 형식 (정책: 로드맵 구축 정책 "데이터 형식", 라이브러리 lib/roadmap-schema.ts에서 옮김)
 * 기준 데이터: content/roadmap/crisp-dm.json
 */
import { z } from 'zod';
import { PHASES } from './phases.ts';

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

const side = z.enum(['top', 'right', 'bottom', 'left']);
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
  fromSide: side.optional(),
  toSide: side.optional(),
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
  /** smoothstep 경로가 손잡이에서 처음 꺾이기까지의 거리 */
  offset?: number;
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
