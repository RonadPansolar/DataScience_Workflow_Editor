import { buildKbIndex, isKbPagePath, type KbIndex, type KbPage } from '../kb/kb-index.ts';
import { listProp, stringProp } from '../kb/front-matter.ts';
import { checkRoadmap, type RoadmapProblem } from '../roadmap/checks.ts';
import { ROADMAP_PATH, roadmapSchema, type RoadmapFile } from '../roadmap/schema.ts';
import { buildRoadmapView, type PageInfo, type RoadmapView } from '../roadmap/view.ts';
import type { SourceBundle } from '../source/types.ts';

// 불러온 원본 묶음에서 두 편집기가 함께 쓰는 자료(페이지 색인, 로드맵)를 만듭니다.
// 화면 코드에 기대지 않아 단위 시험과 라이브러리 추적 시험(tests/live)에서도 그대로 씁니다.

export interface RoadmapData {
  readonly file: RoadmapFile;
  readonly view: RoadmapView;
  readonly problems: readonly RoadmapProblem[];
}

export interface LibraryData {
  readonly bundleId: string;
  readonly kb: KbIndex;
  readonly roadmap: RoadmapData | null;
  /** 로드맵 파일을 읽지 못한 까닭 */
  readonly roadmapError: string | null;
  /** 원문 보관소에 내용이 없어 읽지 못한 파일 */
  readonly missing: readonly string[];
}

export function pageInfo(page: KbPage): PageInfo {
  return {
    path: page.path,
    title: page.title,
    description: stringProp(page.data, 'description'),
    order: page.order,
    status: page.status,
    level: stringProp(page.data, 'level'),
    outputs: listProp(page.data, 'outputs'),
    crispTask: stringProp(page.data, 'crisp_task'),
  };
}

function readRoadmap(text: string, kb: KbIndex): RoadmapData | string {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (cause) {
    return `${ROADMAP_PATH}를 JSON으로 읽지 못했습니다: ${cause instanceof Error ? cause.message : String(cause)}`;
  }
  const parsed = roadmapSchema.safeParse(json);
  if (!parsed.success) {
    const lines = parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || '(전체)'}: ${issue.message}`);
    return `${ROADMAP_PATH}가 로드맵 형식에 맞지 않습니다. ${lines.join(' / ')}`;
  }
  const pageOf = (id: string): PageInfo | null => {
    const page = kb.byId.get(id);
    return page && page.root === 'content/kb' ? pageInfo(page) : null;
  };
  const view = buildRoadmapView(parsed.data, pageOf);
  const problems = checkRoadmap(parsed.data, (id) => kb.byId.get(id)?.type === 'step');
  return { file: parsed.data, view, problems };
}

const decoder = new TextDecoder('utf-8');

export async function loadLibraryData(bundle: SourceBundle, read: (sha256: string) => Promise<Uint8Array | undefined>): Promise<LibraryData> {
  const wanted = bundle.files.filter((file) => isKbPagePath(file.path) || file.path === ROADMAP_PATH);
  const texts: { path: string; text: string }[] = [];
  const missing: string[] = [];
  await Promise.all(
    wanted.map(async (file) => {
      const bytes = await read(file.sha256);
      if (!bytes) {
        missing.push(file.path);
        return;
      }
      texts.push({ path: file.path, text: decoder.decode(bytes) });
    }),
  );
  const kb = buildKbIndex(texts.filter((file) => file.path !== ROADMAP_PATH));
  const roadmapText = texts.find((file) => file.path === ROADMAP_PATH)?.text;
  let roadmap: RoadmapData | null = null;
  let roadmapError: string | null = null;
  if (roadmapText === undefined) {
    roadmapError = bundle.files.some((file) => file.path === ROADMAP_PATH)
      ? `${ROADMAP_PATH}의 내용이 원문 보관소에 없습니다. 라이브러리를 다시 불러오세요.`
      : `불러온 묶음에 ${ROADMAP_PATH}가 없습니다.`;
  } else {
    const result = readRoadmap(roadmapText, kb);
    if (typeof result === 'string') roadmapError = result;
    else roadmap = result;
  }
  missing.sort();
  return { bundleId: bundle.id, kb, roadmap, roadmapError, missing };
}
