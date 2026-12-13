import { z } from 'zod';

// 라이브러리 lib/roadmap-schema.ts(정책 기준 커밋 f1d89ff)와 같은 모양입니다.
// 라이브러리 쪽이 바뀌면 tests/live의 기준 커밋 점검이 알려 줍니다.

export const PHASES = ['bu', 'du', 'dp', 'mo', 'ev', 'de'] as const;
export type Phase = (typeof PHASES)[number];

export const GRID = 20;

/** 격자 규칙(라이브러리 LAYOUT과 같음) */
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
  .refine((value) => value % GRID === 0, { message: `좌표는 ${GRID}의 배수입니다` });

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

export const ROADMAP_PATH = 'content/roadmap/crisp-dm.json';

/** 단계 이름과 색(라이브러리 lib/kb-schema.ts의 PHASE_INFO, components/roadmap의 PHASE_HEX) */
export const PHASE_INFO: Record<Phase, { title: string; en: string; color: string }> = {
  bu: { title: '비즈니스 이해', en: 'Business Understanding', color: '#0ea5e9' },
  du: { title: '데이터 이해', en: 'Data Understanding', color: '#14b8a6' },
  dp: { title: '데이터 준비', en: 'Data Preparation', color: '#f59e0b' },
  mo: { title: '모델링', en: 'Modeling', color: '#8b5cf6' },
  ev: { title: '평가', en: 'Evaluation', color: '#f43f5e' },
  de: { title: '배포', en: 'Deployment', color: '#10b981' },
};
