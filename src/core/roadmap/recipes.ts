import { recipeSchema, sequenceSchema, slotRange, type MethodParam, type ParamValue, type Recipe, type RoadmapSlot, type SlotMode } from '@dsl/schema/extension';
import { combinationCount } from '@dsl/validate/extension';
import { initialConditions, methodFitness, type Fitness, type FitnessMethod, type FitnessProfile, type FitnessState } from '@dsl/validate/fitness';
import type { RoadmapFile } from './schema.ts';
import { slotKey, slotsOf } from './slots.ts';
import type { Taxonomy } from './taxonomy.ts';
import type { RoadmapView } from './view.ts';

// 레시피(정책안 10절): 단계 순서, 작업마다 고른 방법, 견줄 조합. 규칙의 판정은 공용 부품 checkExtension(Q)이 하고,
// 여기서는 화면이 고칠 때마다 규칙에 맞는 모양을 만들고, 어기는 조작은 하기 전에 까닭을 알려 줍니다.

export const RECIPES_DIR = 'content/roadmap/recipes';
export const recipePath = (id: string): string => `${RECIPES_DIR}/${id}.json`;
export const DEFAULT_SEED = 42;

/** 레시피 하나를 고치는 일. 저장된 초안 위에도, 화면의 값 위에도 같은 것을 얹습니다. */
export type RecipeChange = (recipe: Recipe) => Recipe;
export const applyRecipeChange = (recipe: Recipe, change: RecipeChange): Recipe => change(recipe);
/** 저장했으면 true. group이 같은 이어진 고침은 되돌리기 한 번 */
export type RecipeSave = (label: string, change: RecipeChange, group?: string) => Promise<boolean>;

export type RecipeStep = Recipe['steps'][number];
export type RecipeChoice = RecipeStep['choices'][string];
export type RecipeOption = RecipeChoice['options'][number];

/** 로드맵의 작업을 진행 순서대로 */
export interface RecipeTask {
  readonly id: string;
  readonly title: string;
  readonly phase: string;
  /** 단계의 차례(0부터) */
  readonly phaseIndex: number;
  readonly order: number;
  readonly optional: boolean;
  readonly slots: readonly RoadmapSlot[];
}

export function recipeTasks(file: RoadmapFile, view: Pick<RoadmapView, 'nodes'>): RecipeTask[] {
  const phases = view.nodes.filter((node) => node.type === 'phase').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return phases.flatMap((phase, phaseIndex) =>
    view.nodes
      .filter((node) => node.type === 'task' && node.parent === phase.id)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((node) => ({ id: node.id, title: node.title, phase: phase.id, phaseIndex, order: node.order ?? 0, optional: node.optional, slots: slotsOf(file, node.id) })),
  );
}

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

const stepOf = (task: string, index: number): RecipeStep => ({ key: `s${index + 1}`, task, choices: {} });

/** 필수 작업을 순서대로 담은 새 레시피. 선택 작업은 "뺀 작업"에서 넣습니다. */
export function newRecipe(input: { id: string; title: string; roadmap: Pick<RoadmapFile, 'id' | 'version'>; profile: FitnessProfile; tasks: readonly RecipeTask[] }): Recipe {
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

/* ---------------- 단계 ---------------- */

const byTask = (tasks: readonly RecipeTask[]) => new Map(tasks.map((task) => [task.id, task]));

/**
 * prev 다음에 task를 하는 것이 되돌아가기인데 로드맵에 그 길(feedback·branch)이 없으면 false(10.3, Q-7).
 * 공용 부품 checkExtension의 판정과 같은 뜻이고, 단위 시험이 모든 작업 쌍에서 견줍니다.
 */
export function mayFollow(file: RoadmapFile, tasks: readonly RecipeTask[], prev: string, task: string, seen: ReadonlySet<string>): boolean {
  const place = byTask(tasks);
  const from = place.get(prev);
  const to = place.get(task);
  if (!from || !to) return true;
  const back = to.phaseIndex < from.phaseIndex || (to.phaseIndex === from.phaseIndex && seen.has(task));
  if (!back) return true;
  const node = new Map(file.nodes.map((item) => [item.id, item]));
  const lands = (id: string) => {
    if (id === to.phase) return true;
    const task = place.get(id);
    return Boolean(task && task.phaseIndex === to.phaseIndex && task.order <= to.order);
  };
  const leaves = (id: string) => {
    if (id === prev || id === from.phase) return true;
    const item = node.get(id);
    return item?.type === 'decision' && item.parent === from.phase;
  };
  return file.edges.some((edge) => edge.type !== 'sequence' && leaves(edge.from) && lands(edge.to));
}

/** 순서대로 놓은 작업 가운데 로드맵에 없는 되돌아가기가 있는 첫 자리. 없으면 -1 */
export function brokenStep(file: RoadmapFile, tasks: readonly RecipeTask[], steps: readonly { readonly task: string }[]): number {
  const seen = new Set<string>();
  for (const [index, step] of steps.entries()) {
    const prev = steps[index - 1];
    if (prev && !mayFollow(file, tasks, prev.task, step.task, seen)) return index;
    seen.add(step.task);
  }
  return -1;
}

/** 쓰는 산출물을 뒤의 단계가 만들면 그 문장(10.3, Q-7). 없으면 null */
export function contractProblem(tasks: readonly RecipeTask[], steps: readonly RecipeStep[]): string | null {
  const place = byTask(tasks);
  const used = steps.map((step) => (place.get(step.task)?.slots ?? []).filter((slot) => step.choices[slot.id]?.options.length));
  const made = new Set<string>();
  for (const [index, slots] of used.entries())
    for (const slot of slots) {
      for (const need of slot.consumes ?? []) {
        if (made.has(need)) continue;
        const later = used.findIndex((list, at) => at > index && list.some((item) => item.produces?.includes(need)));
        if (later > 0) return `"${place.get(steps[index]!.task)!.title}"이(가) 쓰는 것을 "${place.get(steps[later]!.task)!.title}"에서 만듭니다.`;
      }
      for (const item of slot.produces ?? []) made.add(item);
    }
  return null;
}

/** 단계를 위·아래로 옮길 수 없는 까닭. 옮길 수 있으면 null */
export function moveProblem(file: RoadmapFile, tasks: readonly RecipeTask[], recipe: Recipe, key: string, direction: -1 | 1): string | null {
  const at = recipe.steps.findIndex((step) => step.key === key);
  const other = recipe.steps[at + direction];
  const step = recipe.steps[at];
  if (!step) return '단계를 찾지 못했습니다.';
  if (!other) return direction < 0 ? '이미 첫째입니다.' : '이미 마지막입니다.';
  const place = byTask(tasks);
  if (place.get(step.task)?.phase !== place.get(other.task)?.phase) return '단계의 순서(비즈니스 이해 → 배포)는 바꾸지 않습니다. 앞 단계로 돌아가려면 "되돌아가 다시 하기"를 쓰세요.';
  const next = swapped(recipe.steps, at, at + direction);
  if (brokenStep(file, tasks, next) >= 0 && brokenStep(file, tasks, recipe.steps) < 0) return '로드맵에 그렇게 되돌아가는 길이 없습니다.';
  return contractProblem(tasks, recipe.steps) ? null : contractProblem(tasks, next);
}

function swapped<T>(list: readonly T[], a: number, b: number): T[] {
  const next = [...list];
  [next[a], next[b]] = [next[b]!, next[a]!];
  return next;
}

export function moveStep(recipe: Recipe, key: string, direction: -1 | 1): Recipe {
  const at = recipe.steps.findIndex((step) => step.key === key);
  if (at < 0 || !recipe.steps[at + direction]) return recipe;
  return { ...recipe, steps: swapped(recipe.steps, at, at + direction) };
}

const omittedWith = (recipe: Recipe, change: (list: NonNullable<Recipe['omitted']>) => NonNullable<Recipe['omitted']>): Recipe => {
  const next = change(recipe.omitted ?? []);
  const { omitted: _old, comparison, ...rest } = recipe;
  return next.length ? { ...rest, omitted: next, comparison } : { ...rest, comparison };
};

/** 단계를 뺍니다. 그 작업을 하는 마지막 단계이고 필수 작업이면 까닭을 함께 적습니다(Q-8). */
export function removeStep(recipe: Recipe, tasks: readonly RecipeTask[], key: string, reason: string): Recipe {
  const step = recipe.steps.find((item) => item.key === key);
  if (!step || recipe.steps.length === 1) return recipe;
  const next = withSteps(recipe, recipe.steps.filter((item) => item !== step));
  const task = tasks.find((item) => item.id === step.task);
  if (!task || task.optional || next.steps.some((item) => item.task === step.task)) return next;
  return omittedWith(next, (list) => [...list.filter((item) => item.task !== step.task), { task: step.task, ...(reason.trim() ? { reason: reason.trim() } : {}) }]);
}

/** 레시피에 없는 작업. 까닭은 omitted에 적은 것 */
export function missingTasks(recipe: Recipe, tasks: readonly RecipeTask[]): { readonly task: RecipeTask; readonly reason: string | null }[] {
  return tasks.filter((task) => !recipe.steps.some((step) => step.task === task.id)).map((task) => ({ task, reason: recipe.omitted?.find((item) => item.task === task.id)?.reason ?? null }));
}

export function setOmitReason(recipe: Recipe, task: string, reason: string): Recipe {
  return omittedWith(recipe, (list) => [...list.filter((item) => item.task !== task), { task, ...(reason.trim() ? { reason: reason.trim() } : {}) }]);
}

const nextKey = (recipe: Recipe): string => `s${Math.max(0, ...recipe.steps.map((step) => Number(/^s(\d+)$/.exec(step.key)?.[1] ?? 0))) + 1}`;

/** 뺀 작업을 로드맵의 제자리에 다시 넣습니다. */
export function restoreTask(recipe: Recipe, tasks: readonly RecipeTask[], id: string): Recipe {
  const rank = (task: string) => tasks.findIndex((item) => item.id === task);
  const later = recipe.steps.findIndex((step) => rank(step.task) > rank(id));
  const at = later < 0 ? recipe.steps.length : later;
  const steps = [...recipe.steps.slice(0, at), { key: nextKey(recipe), task: id, choices: {} }, ...recipe.steps.slice(at)];
  return omittedWith({ ...recipe, steps }, (list) => list.filter((item) => item.task !== id));
}

/** key 단계 뒤에 되돌아가 다시 할 수 있는 작업 */
export function backTasks(file: RoadmapFile, tasks: readonly RecipeTask[], recipe: Recipe, key: string): RecipeTask[] {
  const at = recipe.steps.findIndex((step) => step.key === key);
  const prev = recipe.steps[at];
  if (!prev) return [];
  const rank = (task: string) => tasks.findIndex((item) => item.id === task);
  return tasks.filter((task) => {
    if (rank(task.id) > rank(prev.task) || !recipe.steps.slice(0, at + 1).some((step) => step.task === task.id)) return false;
    const steps = [...recipe.steps.slice(0, at + 1), { task: task.id }, ...recipe.steps.slice(at + 1)];
    return brokenStep(file, tasks, steps) < 0;
  });
}

export function addBack(recipe: Recipe, key: string, task: string): Recipe {
  const at = recipe.steps.findIndex((step) => step.key === key);
  const same = recipe.steps.filter((step) => step.task === task).at(-1);
  const step: RecipeStep = { key: nextKey(recipe), task, choices: same ? same.choices : {} };
  return withSteps(recipe, [...recipe.steps.slice(0, at + 1), step, ...recipe.steps.slice(at + 1)]);
}

export function setNote(recipe: Recipe, key: string, note: string): Recipe {
  return {
    ...recipe,
    steps: recipe.steps.map((step) => {
      if (step.key !== key) return step;
      const { note: _old, ...rest } = step;
      return note.trim() ? { ...rest, note: note.trim() } : rest;
    }),
  };
}

/* ---------------- 고르기 ---------------- */

/** 단계를 바꾸고, 고른 조합(selected)의 번호를 새 자리로 옮깁니다. */
function withSteps(recipe: Recipe, steps: Recipe['steps']): Recipe {
  const next = { ...recipe, steps };
  const { strategy, combinations } = recipe.comparison;
  if (strategy !== 'selected') return next;
  const axes = comboAxes(next);
  const moved = new Map<string, readonly (number | null)[]>();
  for (const axis of comboAxes(recipe)) {
    const now = axes.find((item) => item.ref === axis.ref);
    moved.set(axis.ref, axis.options.map((option, index) => {
      if (!now) return null;
      const at = now.options.indexOf(option);
      return at >= 0 ? at : now.options.length === axis.options.length ? index : null;
    }));
  }
  const seen = new Set<string>();
  const kept: Record<string, number>[] = [];
  for (const old of combinations ?? []) {
    const entries = axes.map((axis) => [axis.ref, old[axis.ref] === undefined ? 0 : (moved.get(axis.ref)?.[old[axis.ref]!] ?? null)] as const);
    if (entries.some(([, value]) => value === null)) continue;
    const combo = Object.fromEntries(entries) as Record<string, number>;
    const id = JSON.stringify(combo);
    if (!seen.has(id)) kept.push(combo);
    seen.add(id);
  }
  return axes.length && kept.length ? { ...next, comparison: { ...recipe.comparison, combinations: kept } } : setStrategy(next, 'full');
}

function withChoice(recipe: Recipe, key: string, slot: string, change: (choice: RecipeChoice | null) => RecipeChoice | null): Recipe {
  return withSteps(
    recipe,
    recipe.steps.map((step) => {
      if (step.key !== key) return step;
      const next = change(step.choices[slot] ?? null);
      const { [slot]: _old, ...rest } = step.choices;
      if (!next || next.options.length === 0) return { ...step, choices: rest };
      return { ...step, choices: step.choices[slot] ? { ...step.choices, [slot]: next } : { ...rest, [slot]: next } };
    }),
  );
}

/** 처음 고를 때의 방식: 견줄 수 있으면 하나만(하나를 더 고르면 나란히 비교로 바뀜) */
const firstMode = (slot: RoadmapSlot): SlotMode => (slot.modes.includes('single') ? 'single' : (slot.modes[0] ?? 'single'));

/** 방법을 고르거나 뺍니다. 하나만 고르는 슬롯에서 둘째를 고르면, 받는 방식에 따라 나란히 비교나 함께 적용이 되고 아니면 바꿔 고릅니다. */
export function toggleMethod(recipe: Recipe, key: string, slot: RoadmapSlot, method: string): Recipe {
  return withChoice(recipe, key, slot.id, (now) => {
    if (!now) return { mode: firstMode(slot), options: [{ method }] };
    if (now.options.some((option) => option.method === method)) {
      const options = now.options.filter((option) => option.method !== method);
      return { mode: options.length === 1 && slot.modes.includes('single') && now.mode === 'variants' ? 'single' : now.mode, options };
    }
    if (now.mode !== 'single') return { ...now, options: [...now.options, { method }] };
    const many = slot.modes.find((mode) => mode === 'variants') ?? slot.modes.find((mode) => mode === 'set');
    return many ? { mode: many, options: [...now.options, { method }] } : { ...now, options: [{ method }] };
  });
}

/** 방식을 바꿉니다. 하나만으로 바꾸면 첫째만 남깁니다. */
export function setMode(recipe: Recipe, key: string, slot: string, mode: SlotMode): Recipe {
  return withChoice(recipe, key, slot, (now) => now && { mode, options: mode === 'single' ? now.options.slice(0, 1) : now.options });
}

/** 같은 방법을 다른 값으로 한 번 더 견줍니다(나란히 비교). */
export function duplicateOption(recipe: Recipe, key: string, slot: string, index: number): Recipe {
  return withChoice(recipe, key, slot, (now) => now && { mode: 'variants', options: [...now.options.slice(0, index + 1), { ...now.options[index]! }, ...now.options.slice(index + 1)] });
}

export function removeOption(recipe: Recipe, key: string, slot: string, index: number): Recipe {
  return withChoice(recipe, key, slot, (now) => now && { ...now, options: now.options.filter((_, at) => at !== index) });
}

/** 파라미터 값. undefined는 적지 않기(방법의 기본값) */
export function setParam(recipe: Recipe, key: string, slot: string, index: number, name: string, value: ParamValue | undefined): Recipe {
  return withChoice(recipe, key, slot, (now) => {
    if (!now) return now;
    return {
      ...now,
      options: now.options.map((option, at) => {
        if (at !== index) return option;
        const { [name]: _old, ...rest } = option.params ?? {};
        const params = value === undefined ? rest : { ...(option.params ?? {}), [name]: value };
        return Object.keys(params).length ? { method: option.method, params } : { method: option.method };
      }),
    };
  });
}

/** 입력란의 글을 파라미터 값으로. 비우면 기본값(undefined) */
export function paramFromText(param: MethodParam, text: string): { readonly value: ParamValue | undefined } | { readonly problem: string } {
  const raw = text.trim();
  if (raw === '') return { value: undefined };
  if (param.type === 'str') return { value: raw };
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw === 'null' ? { value: null } : { problem: '숫자로 적습니다.' };
  if (param.type === 'int' && !Number.isInteger(n)) return { problem: '정수로 적습니다.' };
  const [low, high] = param.range ?? [null, null];
  if ((low !== null && n < low) || (high !== null && n > high)) return { problem: `${low ?? '끝없음'}~${high ?? '끝없음'} 사이로 적습니다.` };
  return { value: n };
}

/** 레시피의 맥락에 맞는 파라미터 조언(4.3): 권하는 값이 지금 값과 다른 것만 */
export function adviceFor(params: readonly MethodParam[], contexts: readonly string[], now: Readonly<Record<string, ParamValue>>): { readonly param: MethodParam; readonly context: string; readonly value: ParamValue | undefined; readonly reason: string }[] {
  return params.flatMap((param) =>
    contexts.flatMap((context) => {
      const advice = param.advice?.[context];
      if (!advice) return [];
      const current = param.name in now ? now[param.name] : param.default;
      return advice.value !== undefined && advice.value === current ? [] : [{ param, context, value: advice.value, reason: advice.reason }];
    }),
  );
}

/* ---------------- 조합 ---------------- */

export interface ComboAxis {
  /** `{단계 key}.{슬롯 id}` */
  readonly ref: string;
  readonly task: string;
  readonly slot: string;
  readonly options: readonly RecipeOption[];
}

/** 조합을 늘리는 슬롯: 나란히 비교로 둘 이상 고른 것 */
export function comboAxes(recipe: Pick<Recipe, 'steps'>): ComboAxis[] {
  return recipe.steps.flatMap((step) =>
    Object.entries(step.choices)
      .filter(([, choice]) => choice.mode === 'variants')
      .map(([slot, choice]) => ({ ref: `${step.key}.${slot}`, task: step.task, slot, options: choice.options })),
  );
}

export { combinationCount };

export function allCombos(recipe: Pick<Recipe, 'steps'>): Record<string, number>[] {
  return comboAxes(recipe).reduce<Record<string, number>[]>((list, axis) => list.flatMap((combo) => axis.options.map((_, index) => ({ ...combo, [axis.ref]: index }))), [{}]);
}

export const sameCombo = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);

/** 모든 조합(full)이나 고른 조합(selected). 고르기로 바꾸면 모두 고른 채로 시작합니다. */
export function setStrategy(recipe: Recipe, strategy: 'full' | 'selected'): Recipe {
  const { combinations: _old, ...comparison } = recipe.comparison;
  return { ...recipe, comparison: strategy === 'full' ? { ...comparison, strategy } : { ...comparison, strategy, combinations: allCombos(recipe) } };
}

/** 조합 하나를 고르거나 뺍니다. 마지막 하나는 빼지 않습니다. */
export function toggleCombo(recipe: Recipe, combo: Readonly<Record<string, number>>): Recipe {
  const now = recipe.comparison.combinations ?? [];
  const on = now.some((item) => sameCombo(item, combo));
  if (on && now.length === 1) return recipe;
  const next = on ? now.filter((item) => !sameCombo(item, combo)) : allCombos(recipe).filter((item) => sameCombo(item, combo) || now.some((old) => sameCombo(old, item)));
  return { ...recipe, comparison: { ...recipe.comparison, combinations: next } };
}

export function parseSeeds(text: string): { readonly seeds: number[] } | { readonly problem: string } {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return { problem: '시드를 하나 이상 적으세요.' };
  const seeds = parts.map(Number);
  if (!seeds.every(Number.isInteger)) return { problem: '시드는 정수를 쉼표로 나눠 적습니다.' };
  return { seeds: [...new Set(seeds)] };
}

export const setSeeds = (recipe: Recipe, seeds: number[]): Recipe => ({ ...recipe, comparison: { ...recipe.comparison, seeds } });

export function setMetric(recipe: Recipe, method: string | null): Recipe {
  const { primaryMetric: _old, ...comparison } = recipe.comparison;
  return { ...recipe, comparison: method ? { primaryMetric: method, ...comparison } : comparison };
}

/* ---------------- 적합성 ---------------- */

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/** 방법과 그 방법이 든 방법군(위까지) */
export interface MethodInfo {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly families: readonly string[];
}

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

/** 이 슬롯에서 고를 수 있는 방법(받는 방법군 아래, 역할이 같음). 폐기한 것은 뺌 */
export function methodsFor(slot: RoadmapSlot, methods: ReadonlyMap<string, MethodInfo>): MethodInfo[] {
  return [...methods.values()].filter((method) => method.status !== 'deprecated' && method.data.role === slot.role && method.families.some((family) => slot.accepts.includes(family)));
}

export const fitnessInput = (data: Readonly<Record<string, unknown>>): FitnessMethod => data as FitnessMethod;

/**
 * 단계·슬롯마다, 그 슬롯을 고르기 직전의 데이터 상태(4.2의 "이미 충족"). 키는 `{단계 key}.{슬롯 id}`.
 * 여럿을 함께 쓰면(set) 하나라도, 견주면 모두가 채워야 충족된 것으로 봅니다(checkExtension과 같음).
 */
export function fitnessStates(recipe: Recipe, tasks: readonly RecipeTask[], methods: ReadonlyMap<string, MethodInfo>): Map<string, FitnessState> {
  const place = byTask(tasks);
  const states = new Map<string, FitnessState>();
  const satisfied = initialConditions(recipe.dataProfile);
  const families = new Set<string>();
  for (const step of recipe.steps)
    for (const slot of place.get(step.task)?.slots ?? []) {
      states.set(`${step.key}.${slot.id}`, { satisfied: new Set(satisfied), families: new Set(families) });
      const picked = step.choices[slot.id];
      if (!picked) continue;
      const chosen = picked.options.flatMap((option) => methods.get(option.method) ?? []);
      const holds = (get: (method: MethodInfo) => readonly string[]) => [...new Set(chosen.flatMap(get))].filter((value) => picked.mode === 'set' || chosen.every((method) => get(method).includes(value)));
      for (const value of holds((method) => strings(method.data.ensures))) satisfied.add(value);
      for (const value of holds((method) => method.families)) families.add(value);
    }
  return states;
}

export function fitnessOf(recipe: Recipe, method: MethodInfo, state: FitnessState | undefined): Fitness {
  return methodFitness(fitnessInput(method.data), recipe.dataProfile, state);
}

/* ---------------- 실행 계획(10.4) ---------------- */

export interface PlanItem {
  readonly key: string;
  readonly task: string;
  readonly slot: string;
  readonly mode: SlotMode;
  readonly methods: readonly string[];
  /** 다른 자리에서 옮겨 온 까닭: 데이터에서 값을 배움(fit) */
  readonly moved: boolean;
}

export interface ExecutionPlan {
  /** 분할 앞에 한 번만 하는 일 */
  readonly before: readonly PlanItem[];
  /** 조합마다, 학습용 데이터에만 맞추는 일(폴드마다 다시) */
  readonly pipeline: readonly PlanItem[];
  /** 모델 뒤의 일 */
  readonly after: readonly PlanItem[];
  /** 고른 방법이 없어 사람이 하는 단계 */
  readonly manual: readonly string[];
}

/** 시퀀스의 순서를 실행할 순서로: 값을 배우는 변환·샘플링은 모델 파이프라인 안으로 옮깁니다. */
export function executionPlan(recipe: Recipe, tasks: readonly RecipeTask[], methods: ReadonlyMap<string, MethodInfo>): ExecutionPlan {
  const place = byTask(tasks);
  const before: PlanItem[] = [];
  const moved: PlanItem[] = [];
  const pipeline: PlanItem[] = [];
  const after: PlanItem[] = [];
  const manual: string[] = [];
  const items = recipe.steps.flatMap((step) => (place.get(step.task)?.slots ?? []).flatMap((slot) => (step.choices[slot.id] ? [{ step, slot, choice: step.choices[slot.id]! }] : [])));
  const lastModel = items.findLastIndex((item) => item.slot.role === 'model' || item.slot.role === 'tune');
  items.forEach(({ step, slot, choice }, index) => {
    const base = { key: step.key, task: step.task, slot: slot.id, mode: choice.mode };
    const names = choice.options.map((option) => option.method);
    if (slot.role === 'model' || slot.role === 'tune') pipeline.push({ ...base, methods: names, moved: false });
    else if (index > lastModel) (lastModel < 0 ? before : after).push({ ...base, methods: names, moved: false });
    else {
      const learns = (id: string) => methods.get(id)?.data.fit === true;
      const inside = names.filter(learns);
      const outside = names.filter((id) => !learns(id));
      if (outside.length) before.push({ ...base, methods: outside, moved: false });
      if (inside.length) moved.push({ ...base, methods: inside, moved: true });
    }
  });
  for (const step of recipe.steps) if (Object.keys(step.choices).length === 0) manual.push(step.key);
  return { before, pipeline: [...moved, ...pipeline], after, manual };
}

/** 꼭 골라야 하는데 아직 고르지 않은 슬롯(`{단계 key}.{슬롯 id}`) */
export function unfilledSlots(recipe: Recipe, tasks: readonly RecipeTask[]): string[] {
  const place = byTask(tasks);
  return recipe.steps.flatMap((step) => (place.get(step.task)?.slots ?? []).filter((slot) => slotRange(slot).min > 0 && !step.choices[slot.id]?.options.length).map((slot) => slotKey(step.key, slot.id)));
}

/**
 * 검사 문장의 id를 화면의 이름으로 바꿉니다(화면 규칙 5): 단계 key → 작업 제목, 작업·방법·슬롯 id → 제목.
 * 앞의 `[규칙] 레시피 파일`은 뗍니다. 어느 문장인지는 rule로 압니다.
 */
export function readableProblem(message: string, recipe: Recipe, tasks: readonly RecipeTask[], methods: ReadonlyMap<string, MethodInfo>): string {
  const place = byTask(tasks);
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
