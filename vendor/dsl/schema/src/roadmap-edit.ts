/**
 * 작업자 편집 파일(kind "dsl.roadmap-edit", schemaVersion 2)의 공개 스키마 (로드맵 편집기 정책안 24.4, 24.5)
 *
 * 라이브러리 사이트의 작업자 모드가 내보내고 가져오는 파일과, 편집기 웹앱(관리자 모드)의 "작업자 편집 가져오기"가
 * 같은 스키마로 검사합니다. 파일은 정본을 복사하지 않고 정본 위에 얹는 차이(겹침)만 담습니다.
 *  - 정본 노드·엣지는 옮기기(positions)와 숨기기(hidden)만 하고 필드는 고치지 않습니다.
 *  - 작업자가 만든 노드(판단·최종 산출물)와 엣지는 id가 my-로 시작합니다. 정본 id 형식(4.1, 5.2)에는 my-가 없습니다.
 * 탭 저장(sessionStorage)과 되돌리기 기록은 사이트의 일이라 여기에 없습니다(@dsl/validate의 roadmap-edit.ts).
 * 이 모듈은 Zod를 쓰므로 사이트에서는 편집을 시작할 때 늦게 불러옵니다(24.9의 8).
 */
import { z } from 'zod';
import { edgeShapeFields } from './roadmap.ts';
import { ROADMAP_EDIT_KIND, ROADMAP_EDIT_LIMITS, ROADMAP_EDIT_SCHEMA_VERSION, type RoadmapEditFile } from './roadmap-edit-format.ts';

export * from './roadmap-edit-format.ts';

const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'id는 영문 소문자·숫자·하이픈입니다');
const myId = z.string().regex(/^my-[a-z0-9]+(?:-[a-z0-9]+)*$/, '작업자가 만든 노드·엣지의 id는 my-로 시작합니다');
const coord = z.number().int('좌표는 정수입니다').min(-100_000).max(100_000);
const title = z.string().trim().min(1, '제목을 적습니다').max(ROADMAP_EDIT_LIMITS.title).refine((v) => !/[\r\n]/.test(v), '제목은 한 줄입니다');
const description = z.string().max(ROADMAP_EDIT_LIMITS.description);

export const roadmapEditPositionSchema = z.strictObject({
  x: coord,
  y: coord,
  /** 옮길 당시의 부모(단계) 노드 id. 부모가 없으면 '' */
  p: z.union([id, z.literal('')]),
});

export const roadmapEditNodeSchema = z.discriminatedUnion('type', [
  z.strictObject({
    id: myId,
    type: z.literal('decision'),
    parent: id,
    title,
    description,
    x: coord.optional(),
    y: coord.optional(),
  }),
  z.strictObject({
    id: myId,
    type: z.literal('deliverable'),
    title,
    description,
    x: coord.optional(),
    y: coord.optional(),
  }),
]);

export const roadmapEditEdgeSchema = z.strictObject({
  id: myId,
  type: z.enum(['sequence', 'feedback', 'branch']),
  from: id,
  to: id,
  label: z.string().trim().min(1).max(ROADMAP_EDIT_LIMITS.label).optional(),
  ...edgeShapeFields,
});

/** 정본 위에 얹는 겹침(sessionStorage의 present, 파일의 본문) */
export const roadmapEditOverlaySchema = z.strictObject({
  positions: z.record(id, roadmapEditPositionSchema).refine((v) => Object.keys(v).length <= ROADMAP_EDIT_LIMITS.positions, '옮긴 노드가 너무 많습니다'),
  hidden: z.strictObject({
    nodes: z.array(id).max(ROADMAP_EDIT_LIMITS.hidden),
    edges: z.array(id).max(ROADMAP_EDIT_LIMITS.hidden),
  }),
  nodes: z.array(roadmapEditNodeSchema).max(ROADMAP_EDIT_LIMITS.nodes),
  edges: z.array(roadmapEditEdgeSchema).max(ROADMAP_EDIT_LIMITS.edges),
});

/** 작업자 편집 파일(24.4): 겹침에 종류·형식 판·편집기 판·정본 판을 더함 */
export const roadmapEditFileSchema = z.strictObject({
  kind: z.literal(ROADMAP_EDIT_KIND),
  schemaVersion: z.literal(ROADMAP_EDIT_SCHEMA_VERSION),
  /** 파일을 만든 편집기 판(22.1, 24.7). 관리자 모드가 가져올 때 판 차이를 알림 */
  editor: z.string().regex(/^\d+\.\d+\.\d+$/, '편집기 판은 MAJOR.MINOR.PATCH입니다'),
  basedOn: z.strictObject({ roadmap: id, roadmapVersion: z.number().int().positive() }),
  ...roadmapEditOverlaySchema.shape,
});

// 스키마가 읽어 낸 값은 roadmap-edit-format.ts의 모양과 같아야 합니다(어긋나면 타입 검사가 실패).
type Parsed = z.infer<typeof roadmapEditFileSchema>;
const sameShape: [Parsed] extends [RoadmapEditFile] ? true : never = true;
void sameShape;

/** 들어온 글을 검사해 작업자 편집 파일로 읽습니다. 스키마 오류면 이유 목록을 돌려줍니다(24.5). */
export function parseRoadmapEditFile(text: string): { ok: true; file: RoadmapEditFile } | { ok: false; errors: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['JSON으로 읽을 수 없는 파일입니다.'] };
  }
  if (raw && typeof raw === 'object' && (raw as { kind?: unknown }).kind !== ROADMAP_EDIT_KIND) {
    return { ok: false, errors: [`작업자 편집 파일(kind "${ROADMAP_EDIT_KIND}")이 아닙니다.`] };
  }
  const parsed = roadmapEditFileSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(파일)'} — ${i.message}`) };
  const file: RoadmapEditFile = parsed.data;
  return { ok: true, file };
}
