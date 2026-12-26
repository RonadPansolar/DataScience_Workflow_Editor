import { familyFields, methodFields, type Vocab, vocabSchema, VOCAB_GROUPS, VOCAB_GROUP_LABEL } from '@dsl/schema/extension';
import { checkExtension, METHODS_DIR, publishGaps, ROADMAP_FILE, VOCAB_FILE, type Catalog, type ExtensionBase, type ExtensionPage, type MethodBody } from '@dsl/validate/extension';
import { z } from 'zod';
import { pageAnchors } from '../convert/context.ts';
import { listProp, stringProp } from '../kb/front-matter.ts';
import type { KbIndex, KbPage } from '../kb/kb-index.ts';
import type { RoadmapFile } from './schema.ts';

// 로드맵 확장(슬롯, 방법 카탈로그, 통제 어휘, 레시피)의 검사와 글(로드맵 편집기 정책안 7~10절, 12.5, 구축 6-2).
// 규칙은 라이브러리의 공용 부품 @dsl/validate/extension에 있고 저장소 검사(pnpm index)와 같은 코드입니다.
// 여기서는 불러온 라이브러리와 초안에서 그 부품이 읽는 모양을 만들고, 결과를 편집기의 문제로 바꿉니다.

export const VOCAB_PATH = VOCAB_FILE;
const RECIPE = /^content\/roadmap\/recipes\/[^/]+\.json$/;
const TEMPLATES = ['templates/method.mdx', 'templates/family.mdx'];

export function isExtensionPath(path: string): boolean {
  return path === VOCAB_PATH || RECIPE.test(path);
}

/** 방법·방법군 페이지의 파일인지(개요 methods/index는 뺌) */
export function isMethodPath(path: string): boolean {
  return path.startsWith(`${METHODS_DIR}/`) && /\.mdx?$/.test(path) && !/^content\/kb\/methods\/index\.mdx?$/.test(path);
}

/** 어휘와 레시피의 글. 없으면 null, 빈 목록 */
export interface ExtensionFiles {
  readonly vocab: string | null;
  readonly recipes: readonly { readonly path: string; readonly text: string }[];
}

export interface ExtensionInput {
  /** 불러온 main의 어휘·레시피와 지식 베이스 */
  readonly base: ExtensionFiles;
  readonly baseKb: KbIndex;
  /** 편집 묶음의 초안을 얹은 어휘·레시피 */
  readonly head: ExtensionFiles;
}

export interface ExtensionIssue {
  readonly rule: string;
  readonly level: 'error' | 'warning' | 'notice';
  /** 캔버스에서 찾을 노드(슬롯이면 그 작업)나 페이지 id. 없으면 null */
  readonly target: string | null;
  readonly message: string;
  readonly file: string;
  /** target 작업의 슬롯 id */
  readonly slot?: string;
  /** 어휘 값 `{묶음}.{값}` */
  readonly term?: string;
  /** 문제가 난 레시피의 파일 */
  readonly recipe?: string;
}

/** 불러온 파일에서 어휘와 레시피를 모읍니다. */
export function readExtensionFiles(paths: readonly string[], read: (path: string) => string | null | undefined): ExtensionFiles {
  const recipes = paths
    .filter((path) => RECIPE.test(path))
    .sort()
    .flatMap((path) => {
      const text = read(path);
      return text === null || text === undefined ? [] : [{ path, text }];
    });
  return { vocab: read(VOCAB_PATH) ?? null, recipes };
}

/** 초안(고침, 새 파일, 지우기)을 얹습니다. */
export function overlayExtensionFiles(base: ExtensionFiles, drafts: readonly { readonly path: string; readonly source: string; readonly deleted: boolean }[]): ExtensionFiles {
  const recipes = new Map(base.recipes.map((item) => [item.path, item.text]));
  let vocab = base.vocab;
  for (const draft of drafts) {
    if (draft.path === VOCAB_PATH) vocab = draft.deleted ? null : draft.source;
    else if (!RECIPE.test(draft.path)) continue;
    else if (draft.deleted) recipes.delete(draft.path);
    else recipes.set(draft.path, draft.source);
  }
  return { vocab, recipes: [...recipes].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, text]) => ({ path, text })) };
}

/**
 * 불러온 라이브러리가 확장 스키마를 받는지(H-5, 정책안 12.5, 2026-12-25 결정 L6-13):
 * main에 통제 어휘와 방법·방법군 템플릿이 모두 있으면 받습니다.
 */
export function acceptsExtension(base: ExtensionFiles, baseKb: KbIndex): boolean {
  return base.vocab !== null && TEMPLATES.every((path) => baseKb.byPath.has(path));
}

function maskComments(body: string): string {
  return body.replace(/\{\/\*[\s\S]*?\*\/\}/g, (all) => all.replace(/[^\n]/g, ' '));
}

const plain = (line: string) =>
  line
    .replace(/<[^>]*>/g, ' ')
    .replace(/[|*_`~#>-]/g, ' ')
    .replace(/^\s*:?\s*$/, '')
    .trim();

/** 저장소 형식(MDX) 본문에서 공개 기준(8.6)에 쓰는 것을 모읍니다. 라이브러리 lib/mdx-parse.ts의 findMethodBody와 같은 뜻입니다. */
export function methodBody(body: string): MethodBody {
  const sections: { title: string; empty: boolean }[] = [];
  let notebookCells = 0;
  let collectionView = false;
  let interpret: string[] | null = null;
  const interpretText: string[] = [];
  let fence: string | null = null;
  const filled = () => {
    if (sections.length > 0) sections[sections.length - 1]!.empty = false;
  };
  for (const line of maskComments(body).split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      filled();
      continue;
    }
    const heading = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      sections.push({ title: heading[1]!.replace(/[*_`]/g, '').trim(), empty: true });
      continue;
    }
    const cells = line.match(/<NotebookCell\b/g)?.length ?? 0;
    notebookCells += cells;
    if (/<CollectionView\b/.test(line)) collectionView = true;
    if (/<Block\s[^>]*id=["']interpret["']/.test(line)) interpret = [];
    const text = plain(line);
    if (cells > 0 || text !== '' || /!\[/.test(line)) filled();
    if (interpret && text) interpretText.push(text);
    if (/<\/Block>/.test(line)) interpret = null;
  }
  return { sections, blocks: [...pageAnchors(body).blocks], interpretText: interpretText.join('\n'), notebookCells, collectionView };
}

const SHAPES: Record<string, { shape: z.ZodObject; rule: string }> = {
  method: { shape: z.object(methodFields), rule: 'M-2' },
  family: { shape: z.object(familyFields), rule: 'M-2' },
};

function toPage(page: KbPage, report: (issue: ExtensionIssue) => void): ExtensionPage {
  const type = page.type ?? '';
  const props: Record<string, unknown> = { ...(page.data ?? {}) };
  const check = SHAPES[type];
  if (!check) return { id: page.id, type, title: page.title, status: page.status ?? 'draft', file: page.path, props };
  const parsed = check.shape.safeParse(props);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      // 모양이 틀린 속성은 알리고 빼서, 나머지 규칙을 계속 봅니다.
      delete props[String(issue.path[0] ?? '')];
      report({ rule: check.rule, level: 'error', target: page.id, file: page.path, message: `${issue.path.join('.') || '(전체)'} — ${issue.message}` });
    }
  }
  return {
    id: page.id,
    type,
    title: page.title,
    status: page.status ?? 'draft',
    file: page.path,
    props,
    formerIds: listProp(page.data, 'former_ids'),
    replacedBy: stringProp(page.data, 'replaced_by') ?? undefined,
    body: methodBody(page.body),
  };
}

/** 본문에서 안내로 쓴 글 줄(제목·표·블록 태그·주석은 뺌)을 절마다 모읍니다. */
function prose(body: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let title = '';
  for (const raw of maskComments(body).split('\n')) {
    const text = raw.trim();
    const heading = /^##\s+(.+?)\s*#*$/.exec(text);
    if (heading) title = heading[1]!;
    else if (title && text.length >= 5 && !/^[#|<`{]/.test(text)) out.set(title, [...(out.get(title) ?? []), text]);
  }
  return out;
}

/** 템플릿의 안내 글이 그대로 남은 절. 안내 글에 맥락 이름의 예가 있어, 저장소 검사만으로는 채운 것처럼 보입니다. */
export function templateLeftovers(body: string, template: string): string[] {
  const guide = prose(template);
  return [...prose(body)].filter(([title, lines]) => lines.some((text) => guide.get(title)?.includes(text))).map(([title]) => title);
}

/**
 * 공개 기준(8.6)에서 빠진 것. 저장소 검사(M-6)와 같은 함수에, 템플릿 안내 글이 남은 절을 더합니다.
 * templates는 라이브러리의 templates/method.mdx를 찾을 색인입니다.
 */
export function publishGapsOf(page: KbPage, vocab: Vocab | null, templates?: KbIndex): string[] {
  const wrong: string[] = [];
  const gaps = publishGaps(toPage(page, (issue) => wrong.push(`속성 ${issue.message}`)), vocab?.contexts ?? []);
  const template = templates?.byPath.get(TEMPLATES[0]!);
  const left = template ? templateLeftovers(page.body, template.body).map((title) => `본문 절 "${title}"에 남은 템플릿 안내 글`) : [];
  return [...wrong, ...gaps, ...left];
}

function parseJson(text: string, file: string, rule: string, report: (issue: ExtensionIssue) => void): { data: unknown } | null {
  try {
    return { data: JSON.parse(text) as unknown };
  } catch (error) {
    report({ rule, level: 'error', target: null, file, message: `JSON을 읽지 못했습니다: ${(error as Error).message}` });
    return null;
  }
}

function toBase(roadmap: RoadmapFile | null, kb: KbIndex, files: ExtensionFiles, report: (issue: ExtensionIssue) => void): ExtensionBase {
  const vocab = files.vocab === null ? null : parseJson(files.vocab, VOCAB_PATH, 'K-1', report);
  return {
    roadmap: roadmap ?? undefined,
    // JSON으로 읽지 못한 어휘는 빈 묶음으로 넘겨 "파일이 없음" 문장이 겹치지 않게 합니다.
    ...(files.vocab === null ? {} : { vocab: vocab?.data ?? {} }),
    pages: kb.pages.filter((page) => page.root === 'content/kb').map((page) => toPage(page, report)),
    recipes: files.recipes.flatMap(({ path, text }) => {
      const parsed = parseJson(text, path, 'Q-1', report);
      return parsed ? [{ file: path, data: parsed.data }] : [];
    }),
  };
}

/** 문제가 난 슬롯의 id나 어휘 값(`{묶음}.{값}`). 문제를 고르면 그 화면의 그 자리를 엽니다(12.7). */
function placeOf(file: string, target: string | null): { slot?: string; term?: string; recipe?: string } {
  if (RECIPE.test(file)) return { recipe: file };
  if (!target) return {};
  if (file === ROADMAP_FILE && target.includes('.')) return { slot: target.slice(target.indexOf('.') + 1) };
  return file === VOCAB_PATH ? { term: target } : {};
}

const slotTask = (target: string) => target.slice(0, target.indexOf('.') < 0 ? undefined : target.indexOf('.'));

/** 확장 규칙(S·M·K·Q)을 봅니다. 기준은 불러온 main이라 K-2·K-3·S-6·M-1·M-5까지 나옵니다. */
export function checkExtensionRules(input: ExtensionInput & { readonly roadmap: RoadmapFile | null; readonly baseRoadmap: RoadmapFile | null; readonly kb: KbIndex }): { issues: ExtensionIssue[]; catalog: Catalog } {
  const issues: ExtensionIssue[] = [];
  const head = toBase(input.roadmap, input.kb, input.head, (issue) => issues.push(issue));
  const base = toBase(input.baseRoadmap, input.baseKb, input.base, () => undefined);
  const { findings, catalog } = checkExtension({ ...head, base });
  for (const finding of findings) {
    const target = finding.target ?? null;
    issues.push({
      rule: finding.rule,
      level: finding.level,
      // 슬롯 문제는 그 작업 노드로 갑니다. 어휘·레시피 문제에는 캔버스 자리가 없습니다.
      target: finding.file === ROADMAP_FILE && target ? slotTask(target) : isMethodPath(finding.file) ? target : null,
      message: finding.message,
      file: finding.file,
      ...placeOf(finding.file, target),
    });
  }
  return { issues, catalog };
}

/** 확장 데이터가 하나라도 있는지(H-5): 슬롯은 rules.ts가 노드마다 따로 봄 */
export function extensionData(files: ExtensionFiles, kb: KbIndex): { file: string; what: string }[] {
  return [
    ...(files.vocab === null ? [] : [{ file: VOCAB_PATH, what: '통제 어휘' }]),
    ...files.recipes.map((item) => ({ file: item.path, what: '레시피' })),
    ...kb.pages.filter((page) => isMethodPath(page.path)).map((page) => ({ file: page.path, what: page.type === 'family' ? '방법군' : '방법' })),
  ];
}

/* ---------------- 쓰기 규칙(21.2의 9) ---------------- */

const line = (item: Readonly<Record<string, unknown>>, keys: readonly string[]) =>
  `{ ${keys
    .filter((key) => item[key] !== undefined && item[key] !== null && item[key] !== '' && item[key] !== false)
    .map((key) => `${JSON.stringify(key)}: ${JSON.stringify(item[key])}`)
    .join(', ')} }`;

/** vocab.json: 9.1 표 순서로 묶음 이름을 키로 두고, 값은 한 줄에 하나를 더한 순서대로 */
export function writeVocab(vocab: Vocab): string {
  const groups = VOCAB_GROUPS.map((group) => {
    const values = vocab[group].map((value) => `    ${line(value, ['key', 'label', 'description', 'page', 'deprecated', 'replaced_by'])}`);
    return `  ${JSON.stringify(group)}: [\n${values.join(',\n')}\n  ]`;
  });
  return `{\n${groups.join(',\n')}\n}\n`;
}

/** 레시피: 2칸 들여쓰기의 일반 JSON과 파일 끝 줄바꿈 */
export function writeRecipe(recipe: unknown): string {
  return `${JSON.stringify(recipe, null, 2)}\n`;
}

/** 로드맵 판이 오를 때 레시피의 basedOn.roadmapVersion을 새 판으로 고친 글(10.1). 고칠 것이 없으면 null */
export function recipeForVersion(text: string, from: number, to: number): string | null {
  try {
    const data = JSON.parse(text) as { basedOn?: { roadmapVersion?: unknown } };
    if (data.basedOn?.roadmapVersion !== from || from === to) return null;
    return writeRecipe({ ...data, basedOn: { ...data.basedOn, roadmapVersion: to } });
  } catch {
    return null;
  }
}

/* ---------------- CHANGELOG의 "어휘·레시피 변경" 한 줄(11.2) ---------------- */

function vocabKeys(text: string | null): Map<string, string> {
  const parsed = text === null ? null : vocabSchema.safeParse(safeJson(text));
  const keys = new Map<string, string>();
  if (parsed?.success) for (const group of VOCAB_GROUPS) for (const value of parsed.data[group]) keys.set(`${group}|${value.key}`, JSON.stringify(value));
  return keys;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** 어휘 값과 레시피의 바뀐 점을 쉼표로 이은 한 줄. 바뀐 것이 없으면 '' */
export function extensionChangeLine(base: ExtensionFiles, head: ExtensionFiles): string {
  const parts: string[] = [];
  const before = vocabKeys(base.vocab);
  for (const [id, value] of vocabKeys(head.vocab)) {
    const [group, key] = id.split('|') as [keyof typeof VOCAB_GROUP_LABEL, string];
    const old = before.get(id);
    if (old === value) continue;
    const deprecated = (JSON.parse(value) as { deprecated?: boolean }).deprecated && !(old && (JSON.parse(old) as { deprecated?: boolean }).deprecated);
    parts.push(`${VOCAB_GROUP_LABEL[group]} ${key} ${old === undefined ? '추가' : deprecated ? '폐기' : '수정'}`);
  }
  const old = new Map(base.recipes.map((item) => [item.path, item.text]));
  const now = new Map(head.recipes.map((item) => [item.path, item.text]));
  const name = (path: string) => path.split('/').pop()!.replace(/\.json$/, '');
  for (const [path, text] of now) if (old.get(path) !== text) parts.push(`레시피 ${name(path)} ${old.has(path) ? '수정' : '추가'}`);
  for (const path of old.keys()) if (!now.has(path)) parts.push(`레시피 ${name(path)} 삭제`);
  return parts.join(', ');
}
