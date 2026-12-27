/**
 * @dsl/validate/sequence — 레시피와 실험 시퀀스를 고치는 계산(로드맵 편집기 정책안 10절): 단계 순서, 고르기, 조합, 적합성, 실행할 차례.
 *
 * 편집기 웹앱의 레시피 작성기와 사이트의 작업 상세 보기·시퀀스 작성기가 같은 코드를 씁니다(24.2). 레시피와 시퀀스는 모양이 같아
 * 어느 쪽을 넘겨도 되고, 넘긴 것과 같은 종류를 새로 만들어 돌려줍니다(넘긴 것은 바꾸지 않습니다).
 * 규칙의 판정은 checkExtension(Q)이 하고, 여기서는 규칙에 맞는 모양을 만들고 어기는 조작은 하기 전에 까닭을 알려 줍니다.
 * Zod를 쓰지 않으므로 화면 묶음에서 바로 읽어도 됩니다.
 */
import type { RoadmapFile } from '@dsl/schema';
import type { MethodParam, ParamValue, Recipe, RoadmapSlot, SlotMode } from '@dsl/schema/extension';
import { slotRange } from '@dsl/schema/slot-range';
import { initialConditions, methodFitness, type Fitness, type FitnessMethod, type FitnessState } from './fitness.ts';

/** 데이터를 처음 고를 때의 예시(8.7). 편집기의 새 레시피와 적합성 미리보기, 사이트의 데이터 고르기가 함께 씁니다. */
export interface ExampleProfile {
  readonly id: string;
  readonly label: string;
  readonly target: { readonly kind: string };
  readonly features: Readonly<Record<string, number>>;
  readonly missingRate: number;
}
export const EXAMPLE_PROFILES: readonly ExampleProfile[] = [
  { id: 'churn', label: '고객 이탈: 떠남·남음을 맞힘, 범주형 변수와 결측 있음', target: { kind: 'binary' }, features: { nominal: 4, ordinal: 1, discrete: 2, continuous: 3 }, missingRate: 0.05 },
  { id: 'numeric', label: '숫자 변수만: 여러 범주 가운데 하나를 맞힘, 결측 없음', target: { kind: 'multiclass' }, features: { discrete: 2, continuous: 8 }, missingRate: 0 },
  { id: 'sales', label: '매출 예측: 숫자 값을 맞힘, 범주형 변수 있음', target: { kind: 'continuous' }, features: { nominal: 3, continuous: 6 }, missingRate: 0 },
  { id: 'segment', label: '고객 나누기: 맞힐 목표 없이 묶음을 찾음', target: { kind: 'none' }, features: { discrete: 2, continuous: 4 }, missingRate: 0 },
];

/** 레시피와 시퀀스가 함께 갖는 부분 */
export type SequenceBody = Pick<Recipe, 'contexts' | 'dataProfile' | 'steps' | 'omitted' | 'comparison'>;
export type SequenceStep = SequenceBody['steps'][number];
export type SequenceChoice = SequenceStep['choices'][string];
export type SequenceOption = SequenceChoice['options'][number];

/** 로드맵의 작업. 늘 진행 순서대로 늘어놓은 목록으로 씁니다. */
export interface SequenceTask {
  readonly id: string;
  readonly title: string;
  readonly phase: string;
  /** 단계의 차례(0부터) */
  readonly phaseIndex: number;
  readonly order: number;
  readonly optional: boolean;
  readonly slots: readonly RoadmapSlot[];
}

/** 화면 데이터(@dsl/validate의 buildRoadmapView, 편집기의 로드맵 보기)에서 쓰는 칸 */
interface ViewNodeLike {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly parent?: string | null | undefined;
  readonly order?: number | null | undefined;
  readonly optional?: boolean | undefined;
}

/** 로드맵의 작업을 진행 순서대로. 제목과 차례는 화면 데이터에서, 슬롯은 로드맵 파일에서 읽습니다. */
export function sequenceTasks(file: Pick<RoadmapFile, 'nodes'>, view: { readonly nodes: readonly ViewNodeLike[] }): SequenceTask[] {
  const slots = new Map(file.nodes.map((node) => [node.id, node.type === 'task' ? (node.slots ?? []) : []]));
  const byOrder = (a: ViewNodeLike, b: ViewNodeLike) => (a.order ?? 0) - (b.order ?? 0);
  return view.nodes
    .filter((node) => node.type === 'phase')
    .sort(byOrder)
    .flatMap((phase, phaseIndex) =>
      view.nodes
        .filter((node) => node.type === 'task' && node.parent === phase.id)
        .sort(byOrder)
        .map((node) => ({ id: node.id, title: node.title, phase: phase.id, phaseIndex, order: node.order ?? 0, optional: node.optional ?? false, slots: slots.get(node.id) ?? [] })),
    );
}

/* ---------------- 단계 ---------------- */

const byTask = (tasks: readonly SequenceTask[]) => new Map(tasks.map((task) => [task.id, task]));

/**
 * prev 다음에 task를 하는 것이 되돌아가기인데 로드맵에 그 길(feedback·branch)이 없으면 false(10.3, Q-7).
 * 저장소 검사(checkExtension의 Q-7)도 이 함수를 씁니다.
 */
export function mayFollow(file: RoadmapFile, tasks: readonly SequenceTask[], prev: string, task: string, seen: ReadonlySet<string>): boolean {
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
export function brokenStep(file: RoadmapFile, tasks: readonly SequenceTask[], steps: readonly { readonly task: string }[]): number {
  const seen = new Set<string>();
  for (const [index, step] of steps.entries()) {
    const prev = steps[index - 1];
    if (prev && !mayFollow(file, tasks, prev.task, step.task, seen)) return index;
    seen.add(step.task);
  }
  return -1;
}

/** 쓰는 산출물을 뒤의 단계가 만들면 그 문장(10.3, Q-7). 없으면 null */
export function contractProblem(tasks: readonly SequenceTask[], steps: readonly SequenceStep[]): string | null {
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
export function moveProblem(file: RoadmapFile, tasks: readonly SequenceTask[], recipe: SequenceBody, key: string, direction: -1 | 1): string | null {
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

export function moveStep<T extends SequenceBody>(recipe: T, key: string, direction: -1 | 1): T {
  const at = recipe.steps.findIndex((step) => step.key === key);
  if (at < 0 || !recipe.steps[at + direction]) return recipe;
  return { ...recipe, steps: swapped(recipe.steps, at, at + direction) };
}

const omittedWith = <T extends SequenceBody>(recipe: T, change: (list: NonNullable<SequenceBody['omitted']>) => NonNullable<SequenceBody['omitted']>): T => {
  const next = change(recipe.omitted ?? []);
  const { omitted: _old, comparison, ...rest } = recipe;
  // 나머지 칸(id, title 등)은 받은 그대로라 같은 종류입니다.
  return (next.length ? { ...rest, omitted: next, comparison } : { ...rest, comparison }) as unknown as T;
};

/** 단계를 뺍니다. 그 작업을 하는 마지막 단계이고 필수 작업이면 까닭을 함께 적습니다(Q-8). */
export function removeStep<T extends SequenceBody>(recipe: T, tasks: readonly SequenceTask[], key: string, reason: string): T {
  const step = recipe.steps.find((item) => item.key === key);
  if (!step || recipe.steps.length === 1) return recipe;
  const next = withSteps(recipe, recipe.steps.filter((item) => item !== step));
  const task = tasks.find((item) => item.id === step.task);
  if (!task || task.optional || next.steps.some((item) => item.task === step.task)) return next;
  return omittedWith(next, (list) => [...list.filter((item) => item.task !== step.task), { task: step.task, ...(reason.trim() ? { reason: reason.trim() } : {}) }]);
}

/** 레시피에 없는 작업. 까닭은 omitted에 적은 것 */
export function missingTasks(recipe: SequenceBody, tasks: readonly SequenceTask[]): { readonly task: SequenceTask; readonly reason: string | null }[] {
  return tasks.filter((task) => !recipe.steps.some((step) => step.task === task.id)).map((task) => ({ task, reason: recipe.omitted?.find((item) => item.task === task.id)?.reason ?? null }));
}

export function setOmitReason<T extends SequenceBody>(recipe: T, task: string, reason: string): T {
  return omittedWith(recipe, (list) => [...list.filter((item) => item.task !== task), { task, ...(reason.trim() ? { reason: reason.trim() } : {}) }]);
}

const nextKey = (recipe: SequenceBody): string => `s${Math.max(0, ...recipe.steps.map((step) => Number(/^s(\d+)$/.exec(step.key)?.[1] ?? 0))) + 1}`;

/** 뺀 작업을 로드맵의 제자리에 다시 넣습니다. */
export function restoreTask<T extends SequenceBody>(recipe: T, tasks: readonly SequenceTask[], id: string): T {
  const rank = (task: string) => tasks.findIndex((item) => item.id === task);
  const later = recipe.steps.findIndex((step) => rank(step.task) > rank(id));
  const at = later < 0 ? recipe.steps.length : later;
  const steps = [...recipe.steps.slice(0, at), { key: nextKey(recipe), task: id, choices: {} }, ...recipe.steps.slice(at)];
  return omittedWith({ ...recipe, steps }, (list) => list.filter((item) => item.task !== id));
}

/** key 단계 뒤에 되돌아가 다시 할 수 있는 작업 */
export function backTasks(file: RoadmapFile, tasks: readonly SequenceTask[], recipe: SequenceBody, key: string): SequenceTask[] {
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

export function addBack<T extends SequenceBody>(recipe: T, key: string, task: string): T {
  const at = recipe.steps.findIndex((step) => step.key === key);
  const same = recipe.steps.filter((step) => step.task === task).at(-1);
  const step: SequenceStep = { key: nextKey(recipe), task, choices: same ? same.choices : {} };
  return withSteps(recipe, [...recipe.steps.slice(0, at + 1), step, ...recipe.steps.slice(at + 1)]);
}

export function setNote<T extends SequenceBody>(recipe: T, key: string, note: string): T {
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
function withSteps<T extends SequenceBody>(recipe: T, steps: SequenceBody['steps']): T {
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

function withChoice<T extends SequenceBody>(recipe: T, key: string, slot: string, change: (choice: SequenceChoice | null) => SequenceChoice | null): T {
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
export function toggleMethod<T extends SequenceBody>(recipe: T, key: string, slot: RoadmapSlot, method: string): T {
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
export function setMode<T extends SequenceBody>(recipe: T, key: string, slot: string, mode: SlotMode): T {
  return withChoice(recipe, key, slot, (now) => now && { mode, options: mode === 'single' ? now.options.slice(0, 1) : now.options });
}

/** 같은 방법을 다른 값으로 한 번 더 견줍니다(나란히 비교). */
export function duplicateOption<T extends SequenceBody>(recipe: T, key: string, slot: string, index: number): T {
  return withChoice(recipe, key, slot, (now) => now && { mode: 'variants', options: [...now.options.slice(0, index + 1), { ...now.options[index]! }, ...now.options.slice(index + 1)] });
}

export function removeOption<T extends SequenceBody>(recipe: T, key: string, slot: string, index: number): T {
  return withChoice(recipe, key, slot, (now) => now && { ...now, options: now.options.filter((_, at) => at !== index) });
}

/** 파라미터 값. undefined는 적지 않기(방법의 기본값) */
export function setParam<T extends SequenceBody>(recipe: T, key: string, slot: string, index: number, name: string, value: ParamValue | undefined): T {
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

/** 조합 수(10.2): variants로 고른 수의 곱(또는 고른 조합 수) × 시드 수. set은 늘리지 않습니다. */
export function combinationCount(recipe: Pick<SequenceBody, 'steps' | 'comparison'>): number {
  const { strategy, combinations, seeds } = recipe.comparison;
  if (strategy === 'selected') return (combinations?.length ?? 0) * seeds.length;
  let n = seeds.length;
  for (const step of recipe.steps) for (const c of Object.values(step.choices)) if (c.mode === 'variants') n *= Math.max(1, c.options.length);
  return n;
}

export interface ComboAxis {
  /** `{단계 key}.{슬롯 id}` */
  readonly ref: string;
  readonly task: string;
  readonly slot: string;
  readonly options: readonly SequenceOption[];
}

/** 조합을 늘리는 슬롯: 나란히 비교로 둘 이상 고른 것 */
export function comboAxes(recipe: Pick<SequenceBody, 'steps'>): ComboAxis[] {
  return recipe.steps.flatMap((step) =>
    Object.entries(step.choices)
      .filter(([, choice]) => choice.mode === 'variants')
      .map(([slot, choice]) => ({ ref: `${step.key}.${slot}`, task: step.task, slot, options: choice.options })),
  );
}

export function allCombos(recipe: Pick<SequenceBody, 'steps'>): Record<string, number>[] {
  return comboAxes(recipe).reduce<Record<string, number>[]>((list, axis) => list.flatMap((combo) => axis.options.map((_, index) => ({ ...combo, [axis.ref]: index }))), [{}]);
}

export const sameCombo = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);

/** 모든 조합(full)이나 고른 조합(selected). 고르기로 바꾸면 모두 고른 채로 시작합니다. */
export function setStrategy<T extends SequenceBody>(recipe: T, strategy: 'full' | 'selected'): T {
  const { combinations: _old, ...comparison } = recipe.comparison;
  return { ...recipe, comparison: strategy === 'full' ? { ...comparison, strategy } : { ...comparison, strategy, combinations: allCombos(recipe) } };
}

/** 조합 하나를 고르거나 뺍니다. 마지막 하나는 빼지 않습니다. */
export function toggleCombo<T extends SequenceBody>(recipe: T, combo: Readonly<Record<string, number>>): T {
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

export const setSeeds = <T extends SequenceBody>(recipe: T, seeds: number[]): T => ({ ...recipe, comparison: { ...recipe.comparison, seeds } });

export function setMetric<T extends SequenceBody>(recipe: T, method: string | null): T {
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

/** 이 슬롯에서 고를 수 있는 방법(받는 방법군 아래, 역할이 같음). 폐기한 것은 뺌 */
export function methodsFor(slot: RoadmapSlot, methods: ReadonlyMap<string, MethodInfo>): MethodInfo[] {
  return [...methods.values()].filter((method) => method.status !== 'deprecated' && method.data.role === slot.role && method.families.some((family) => slot.accepts.includes(family)));
}

export const fitnessInput = (data: Readonly<Record<string, unknown>>): FitnessMethod => data as FitnessMethod;

/**
 * 단계·슬롯마다, 그 슬롯을 고르기 직전의 데이터 상태(4.2의 "이미 충족"). 키는 `{단계 key}.{슬롯 id}`.
 * 여럿을 함께 쓰면(set) 하나라도, 견주면 모두가 채워야 충족된 것으로 봅니다(checkExtension의 Q-4와 같음).
 */
export function fitnessStates(recipe: SequenceBody, tasks: readonly SequenceTask[], methods: ReadonlyMap<string, MethodInfo>): Map<string, FitnessState> {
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

export function fitnessOf(recipe: SequenceBody, method: MethodInfo, state: FitnessState | undefined): Fitness {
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
export function executionPlan(recipe: SequenceBody, tasks: readonly SequenceTask[], methods: ReadonlyMap<string, MethodInfo>): ExecutionPlan {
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
export function unfilledSlots(recipe: SequenceBody, tasks: readonly SequenceTask[]): string[] {
  const place = byTask(tasks);
  return recipe.steps.flatMap((step) => (place.get(step.task)?.slots ?? []).filter((slot) => slotRange(slot).min > 0 && !step.choices[slot.id]?.options.length).map((slot) => `${step.key}.${slot.id}`));
}

/* ---------------- 시퀀스 만들기와 맞추기(10.5) ---------------- */

/** 필수 작업을 순서대로 담은 새 단계. 선택 작업은 "뺀 작업"에서 넣습니다. */
export const startSteps = (tasks: readonly SequenceTask[]): SequenceBody['steps'] => tasks.filter((task) => !task.optional).map((task, index) => ({ key: `s${index + 1}`, task: task.id, choices: {} }));

const ULID = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 시퀀스 id: seq- 뒤에 ULID(만든 때 10자 + 무작위 16자). random은 0~255의 수 16개 */
export function sequenceId(now: number, random: ArrayLike<number>): string {
  let time = '';
  for (let rest = now, i = 0; i < 10; i += 1, rest = Math.floor(rest / 32)) time = ULID[rest % 32]! + time;
  return `seq-${time}${Array.from({ length: 16 }, (_, i) => ULID[(random[i] ?? 0) % 32]).join('')}`;
}

export interface Refreshed<T> {
  readonly body: T;
  /** 이름이 바뀌어 새 id로 바꾼 방법 */
  readonly renamed: readonly { readonly from: string; readonly to: string }[];
}

/**
 * 저장해 둔 것을 지금 라이브러리에 맞춥니다(10.5): 이름이 바뀐 방법(former_ids)은 새 id로 바꾸고, 기준 판을 지금 판으로 적습니다.
 * 폐기되거나 사라진 방법과 작업은 그대로 두고 검사가 알립니다. 바뀐 것이 없으면 받은 것을 그대로 돌려줍니다.
 */
export function refreshSequence<T extends SequenceBody & Pick<Recipe, 'basedOn'>>(body: T, roadmapVersion: number, former: ReadonlyMap<string, string>): Refreshed<T> {
  const renamed = new Map<string, string>();
  const nameOf = (id: string) => {
    const to = former.get(id);
    if (!to) return id;
    renamed.set(id, to);
    return to;
  };
  const steps = body.steps.map((step) => ({
    ...step,
    choices: Object.fromEntries(Object.entries(step.choices).map(([slot, choice]) => [slot, { ...choice, options: choice.options.map((option) => ({ ...option, method: nameOf(option.method) })) }])),
  }));
  const metric = body.comparison.primaryMetric ? nameOf(body.comparison.primaryMetric) : undefined;
  if (renamed.size === 0 && body.basedOn.roadmapVersion === roadmapVersion) return { body, renamed: [] };
  return {
    body: { ...body, basedOn: { ...body.basedOn, roadmapVersion }, steps, comparison: metric ? { ...body.comparison, primaryMetric: metric } : body.comparison },
    renamed: [...renamed].map(([from, to]) => ({ from, to })),
  };
}
