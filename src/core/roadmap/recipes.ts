import { recipeSchema, sequenceSchema, type Recipe } from '@dsl/schema/extension';
import type { FitnessProfile } from '@dsl/validate/fitness';
import { methodsFor, type MethodInfo, type SequenceStep, type SequenceTask } from '@dsl/validate/sequence';
import type { RoadmapFile } from './schema.ts';
import { slotKey } from './slots.ts';
import type { Taxonomy } from './taxonomy.ts';

// 레시피(정책안 10절): 단계 순서, 작업마다 고른 방법, 견줄 조합. 고치는 계산(순서, 고르기, 조합, 적합성, 실행할 차례)은
// 사이트의 시퀀스 작성기와 함께 쓰는 공용 부품 @dsl/validate/sequence에 있고, 규칙의 판정은 checkExtension(Q)이 합니다.
// 여기에는 편집기에만 있는 일을 둡니다: 레시피 파일 읽기와 만들기, 시퀀스 가져오기, 분류 체계 잇기, 검사 문장 다듬기.

export * from '@dsl/validate/sequence';
export { sequenceTasks as recipeTasks, type SequenceChoice as RecipeChoice, type SequenceOption as RecipeOption, type SequenceStep as RecipeStep, type SequenceTask as RecipeTask } from '@dsl/validate/sequence';

export const RECIPES_DIR = 'content/roadmap/recipes';
export const recipePath = (id: string): string => `${RECIPES_DIR}/${id}.json`;
export const DEFAULT_SEED = 42;

/** 레시피 하나를 고치는 일. 저장된 초안 위에도, 화면의 값 위에도 같은 것을 얹습니다. */
export type RecipeChange = (recipe: Recipe) => Recipe;
export const applyRecipeChange = (recipe: Recipe, change: RecipeChange): Recipe => change(recipe);
/** 저장했으면 true. group이 같은 이어진 고침은 되돌리기 한 번 */
export type RecipeSave = (label: string, change: RecipeChange, group?: string) => Promise<boolean>;

/* ---------------- 읽기와 만들기 ---------------- */

export function parseRecipe(data: unknown): { readonly recipe: Recipe } | { readonly problem: string } {
  const parsed = recipeSchema.safeParse(data);
  if (parsed.success) return { recipe: parsed.data };
  const issue = parsed.error.issues[0]!;
  return { problem: `${issue.path.join('.') || '(전체)'} — ${issue.message}` };
}

/** 새 레시피의 id를 쓸 수 없는 까닭 */
export function recipeIdProblem(id: string, taken: readonly string[]): string | null {
  if (!id) return 'id를 적으세요.';
  if (!/^recipe-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return 'id는 recipe- 뒤에 영문 소문자, 숫자, 하이픈으로 적습니다. 예: recipe-churn-baseline';
  return taken.includes(id) ? '이미 있는 id입니다.' : null;
}

const stepOf = (task: string, index: number): SequenceStep => ({ key: `s${index + 1}`, task, choices: {} });

/** 필수 작업을 순서대로 담은 새 레시피. 선택 작업은 "뺀 작업"에서 넣습니다. */
export function newRecipe(input: { id: string; title: string; roadmap: Pick<RoadmapFile, 'id' | 'version'>; profile: FitnessProfile; tasks: readonly SequenceTask[] }): Recipe {
  return {
    kind: 'dsl.recipe',
    schemaVersion: 1,
    id: input.id,
    title: input.title,
    basedOn: { roadmap: input.roadmap.id, roadmapVersion: input.roadmap.version },
    contexts: [],
    dataProfile: { target: { kind: input.profile.target.kind }, features: { ...input.profile.features }, ...(input.profile.missingRate === undefined ? {} : { missingRate: input.profile.missingRate }) },
    steps: input.tasks.filter((task) => !task.optional).map((task, index) => stepOf(task.id, index)),
    comparison: { strategy: 'full', seeds: [DEFAULT_SEED] },
  };
}

export function copyRecipe(recipe: Recipe, id: string, title: string): Recipe {
  return { ...recipe, id, title };
}

/** 작업자의 시퀀스 파일(또는 레시피 파일)을 레시피로(10.1). 모양이 틀리면(Q-1) 거부하고, 나머지 문제는 만든 뒤 보입니다(12.5). */
export function readSequenceFile(text: string): { readonly source: Recipe; readonly title: string } | { readonly problem: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { problem: 'JSON으로 읽을 수 없는 파일입니다.' };
  }
  const kind = (data as { kind?: unknown } | null)?.kind;
  if (kind !== 'dsl.sequence' && kind !== 'dsl.recipe') return { problem: '실험 시퀀스 파일(*.dsl-sequence.json)이 아닙니다.' };
  const parsed = kind === 'dsl.recipe' ? recipeSchema.safeParse(data) : sequenceSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return { problem: `파일의 모양이 맞지 않습니다: ${issue.path.join('.') || '(전체)'} — ${issue.message}` };
  }
  // 작업자가 만든 때와 카탈로그 커밋은 레시피에 남기지 않습니다(정본의 기록은 커밋이 맡음).
  const { createdAt: _created, updatedAt: _updated, basedOn, ...rest } = parsed.data;
  const source: Recipe = { ...rest, kind: 'dsl.recipe', id: 'recipe-new', basedOn: { roadmap: basedOn.roadmap, roadmapVersion: basedOn.roadmapVersion } };
  return { source, title: parsed.data.title };
}

/** 가져온 레시피를 지금 로드맵에 맞춥니다: 판, 이름이 바뀐 방법(former_ids, Q-11) */
export function adoptRecipe(source: Recipe, input: { id: string; title: string; roadmap: Pick<RoadmapFile, 'id' | 'version'>; renamed: ReadonlyMap<string, string> }): Recipe {
  return {
    ...source,
    id: input.id,
    title: input.title,
    basedOn: { roadmap: input.roadmap.id, roadmapVersion: input.roadmap.version },
    steps: source.steps.map((step) => ({
      ...step,
      choices: Object.fromEntries(Object.entries(step.choices).map(([slot, choice]) => [slot, { ...choice, options: choice.options.map((option) => ({ ...option, method: input.renamed.get(option.method) ?? option.method })) }])),
    })),
  };
}

/* ---------------- 화면에 잇기 ---------------- */

/** 방법과 그 방법이 든 방법군(위까지) */
export function methodInfos(taxonomy: Taxonomy): Map<string, MethodInfo> {
  const infos = new Map<string, MethodInfo>();
  for (const node of taxonomy.byId.values()) {
    if (node.kind !== 'method') continue;
    const families: string[] = [];
    for (let up = node.parent; up; up = taxonomy.byId.get(up)?.parent ?? null) families.push(up);
    infos.set(node.id, { id: node.id, title: node.title, status: node.status, data: node.page.data ?? {}, families });
  }
  return infos;
}

/**
 * 검사 문장의 id를 화면의 이름으로 바꿉니다(화면 규칙 5): 단계 key → 작업 제목, 작업·방법·슬롯 id → 제목.
 * 앞의 `[규칙] 레시피 파일`은 뗍니다. 어느 문장인지는 rule로 압니다.
 */
export function readableProblem(message: string, recipe: Recipe, tasks: readonly SequenceTask[], methods: ReadonlyMap<string, MethodInfo>): string {
  const place = new Map(tasks.map((task) => [task.id, task]));
  const slots = new Map(tasks.flatMap((task) => task.slots.map((slot) => [slotKey(task.id, slot.id), slot.title] as const)));
  let text = message.replace(/^\[[A-Z]+-\d+\]\s*/, '');
  // 뒤의 고치는 법은 뗍니다: 고칠 자리가 바로 이 화면입니다. Q-1은 " — " 뒤가 까닭입니다.
  if (!message.startsWith('[Q-1]')) text = text.split(' — ')[0]!;
  const where = `${recipePath(recipe.id)} `;
  if (text.startsWith(where)) text = text.slice(where.length);
  const taskOf = new Map(recipe.steps.map((step) => [step.key, place.get(step.task)?.title ?? step.task]));
  text = text.replace(/(뒤의 )?단계 (s\d+)(?:\([a-z0-9-]+\))?/g, (whole, later: string | undefined, key: string) => (taskOf.has(key) ? `${later ?? ''}"${taskOf.get(key)}"` : whole));
  text = text.replace(/ (s\d+)\([a-z0-9-]+\)/g, (whole, key: string) => (taskOf.has(key) ? ` "${taskOf.get(key)}"` : whole));
  text = text.replace(/"([a-z0-9-]+(?:\.[a-z0-9-]+)?)"/g, (whole, id: string) => {
    const name = methods.get(id)?.title ?? slots.get(id) ?? place.get(id)?.title;
    return name ? `"${name}"` : whole;
  });
  return text.replace(/\b[a-z]{2}-\d+[a-z0-9-]*\b|\btask-[a-z0-9-]+\b/g, (id) => place.get(id)?.title ?? id);
}

export interface ProblemReason {
  /** 무엇이 문제인지 */
  readonly what: string;
  /** 어디에서 무엇을 하면 되는지. 정해 둔 길이 없는 문제는 null */
  readonly todo: string | null;
}

/** 규칙마다 이 화면에서 할 일. 문장으로 갈리는 Q-2·Q-3은 아래에서 고릅니다. */
const TODO: Readonly<Record<string, string>> = {
  'Q-4': '"기본 정보와 데이터"의 값이 맞는지 보고, 맞으면 이 방법을 끄고 다른 방법을 고르세요.',
  'Q-5': '오른쪽 "견줄 조합"에서 시드를 줄이거나 "골라서 견주기"로 조합을 줄이세요.',
  'Q-6': '오른쪽 "견줄 조합"에서 시드를 줄이거나 "골라서 견주기"로 조합을 줄이세요.',
  'Q-7': '그 작업의 "순서·메모"에서 자리를 바꾸거나 빼세요.',
  'Q-8': '맨 아래 "뺀 작업"에서 까닭을 적거나 "넣기"를 누르세요.',
  'Q-10': '이 방법을 끄고 다른 방법을 고르세요.',
};

/** 문제의 까닭과 할 일(제목 옆 "고칠 것 N"의 상자, 오른쪽 "이 레시피의 문제") */
export function explainProblem(
  problem: { readonly message: string; readonly rule?: string | undefined },
  recipe: Recipe,
  tasks: readonly SequenceTask[],
  methods: ReadonlyMap<string, MethodInfo>,
  phaseTitle: (id: string) => string,
): ProblemReason {
  const what = readableProblem(problem.message, recipe, tasks, methods);
  const task = tasks.find((item) => item.id === recipe.steps.find((step) => step.key === /단계 (s\d+)/.exec(problem.message)?.[1])?.task);
  const place = task ? `"${phaseTitle(task.phase)}" 단계의 "${task.title}"에서` : '';
  const empty = /슬롯 "[a-z0-9-]+\.([a-z0-9-]+)"에서 (\d+)개 이상 골라야/.exec(problem.message);
  const slot = task?.slots.find((item) => item.id === empty?.[1]);
  if (task && slot) {
    return {
      what: `"${slot.title}"에 쓸 방법을 아직 고르지 않았습니다.`,
      todo: methodsFor(slot, methods).length
        ? `${place} "${slot.title}" 아래의 방법을 ${empty![2]}개 이상 켜세요.`
        : `이 자리에 고를 방법이 아직 없습니다. 캔버스 화면의 "분류 체계"에서 방법을 먼저 만드세요.`,
    };
  }
  if (problem.rule === 'Q-2' && problem.message.includes('공개 상태가 아닙니다')) return { what, todo: `${place} 공개한 방법으로 바꾸거나, 이 방법을 먼저 공개하세요.`.trim() };
  if (problem.rule === 'Q-3' && task) return { what, todo: `${place} 방법을 켜거나 꺼서 수를 맞추세요.` };
  return { what, todo: TODO[problem.rule ?? ''] ?? null };
}
