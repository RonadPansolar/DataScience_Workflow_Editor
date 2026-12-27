import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Recipe, RoadmapSlot } from '@dsl/schema/extension';
import { describe, expect, it } from 'vitest';
import { buildKbIndex } from '../../src/core/kb/kb-index.ts';
import { checkExtensionRules, writeRecipe } from '../../src/core/roadmap/extension.ts';
import {
  adoptRecipe, addBack, adviceFor, allCombos, backTasks, combinationCount, comboAxes, duplicateOption, executionPlan, fitnessOf, fitnessStates, mayFollow, methodInfos, methodsFor, missingTasks, moveProblem, moveStep,
  explainProblem, newRecipe, paramFromText, parseRecipe, parseSeeds, readableProblem, readSequenceFile, recipeIdProblem, recipePath, recipeTasks, removeOption, removeStep, restoreTask, setMetric, setMode, setNote, setParam, setStrategy, suggestRecipeId, toggleCombo, toggleMethod, unfilledSlots,
} from '../../src/core/roadmap/recipes.ts';
import { formatIssue } from '../../src/core/roadmap/rules.ts';
import { addSlot } from '../../src/core/roadmap/slots.ts';
import { buildTaxonomy } from '../../src/core/roadmap/taxonomy.ts';
import { buildRoadmapView } from '../../src/core/roadmap/view.ts';
import { pageInfo } from '../../src/core/library/load.ts';
import { BASE, fixtureTexts } from '../helpers/roadmap-fixture.ts';

// 레시피(정책안 10절, 15.11, 구축 6-2의 넷째)
const DIR = new URL('../../samples/extension/', import.meta.url).pathname;
const read = (name: string) => readFileSync(path.join(DIR, name), 'utf8');
const files = (dir: string, prefix: string) =>
  readdirSync(path.join(DIR, dir), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.mdx$/.test(name))
    .map((name) => ({ path: `${prefix}/${name}`, text: read(`${dir}/${name}`) }));
const GUIDE = { path: 'content/kb/guides/guide-customer-churn-eda.mdx', text: '---\nid: guide-customer-churn-eda\ntitle: 고객 이탈\ntype: guide\nstatus: published\n---\n\n본문\n' };
const kb = buildKbIndex([...fixtureTexts(), GUIDE, ...files('base/templates', 'templates'), ...files('content/kb/methods', 'content/kb/methods')]);
const baseKb = buildKbIndex([...fixtureTexts(), GUIDE, ...files('base/templates', 'templates')]);
const slot = (JSON.parse(read('slots.json')) as Record<string, RoadmapSlot[]>)['mo-build-model']![0]!;
const prepSlot: RoadmapSlot = { id: 'format', title: '인코딩·척도 맞춤', role: 'transform', accepts: ['fam-preprocessing'], modes: ['set'], min: 0, max: 3, consumes: ['dataset'], produces: ['dataset'] };
const FILE = addSlot(BASE, 'mo-build-model', slot);
const TASKS = recipeTasks(FILE, buildRoadmapView(FILE, (id) => (kb.byId.get(id) ? pageInfo(kb.byId.get(id)!) : null)));
const METHODS = methodInfos(buildTaxonomy(kb, () => null));
const SAMPLE = (parseRecipe(JSON.parse(read('content/roadmap/recipes/recipe-churn-baseline.json'))) as { recipe: Recipe }).recipe;
const RECIPE: Recipe = { ...SAMPLE, basedOn: { ...SAMPLE.basedOn, roadmapVersion: FILE.version } };
const vocab = read('base/vocab.json');
const check = (recipe: Recipe, file = FILE) =>
  checkExtensionRules({ roadmap: file, baseRoadmap: BASE, kb, baseKb, base: { vocab, recipes: [] }, head: { vocab, recipes: [{ path: recipePath(recipe.id), text: writeRecipe(recipe) }] } }).issues.filter((issue) => issue.rule.startsWith('Q'));
const rules = (recipe: Recipe) => check(recipe).filter((issue) => issue.level === 'error').map((issue) => issue.rule);
const KEY = RECIPE.steps.find((step) => step.task === 'mo-build-model')!.key;
const choice = (recipe: Recipe) => recipe.steps.find((step) => step.key === KEY)!.choices.algorithm;

describe('레시피 만들기', () => {
  it('새 레시피는 필수 작업을 순서대로 담고, 고를 것만 남깁니다(Q-3)', () => {
    const recipe = newRecipe({ id: 'recipe-new-one', title: '새 실험', roadmap: FILE, profile: { target: { kind: 'binary' }, features: { continuous: 3 }, missingRate: 0 }, tasks: TASKS });
    expect(parseRecipe(JSON.parse(writeRecipe(recipe)))).toHaveProperty('recipe');
    expect(recipe.steps).toHaveLength(TASKS.filter((task) => !task.optional).length);
    expect(unfilledSlots(recipe, TASKS)).toHaveLength(1);
    expect(new Set(rules(recipe))).toEqual(new Set(['Q-3']));
    expect(rules(toggleMethod(recipe, recipe.steps.find((step) => step.task === 'mo-build-model')!.key, slot, 'logistic-regression'))).toEqual([]);
  });

  it('id는 모양이 틀리거나 겹치면 막습니다', () => {
    expect(recipeIdProblem('churn', [])).toMatch(/recipe-/);
    expect(recipeIdProblem(RECIPE.id, [RECIPE.id])).toMatch(/이미/);
    expect(recipeIdProblem('recipe-a', [RECIPE.id])).toBeNull();
  });

  it('새 id를 제안합니다: 복제한 레시피에 번호, 없으면 영문 제목이나 맞힐 변수(8.1, 32-1)', () => {
    const taken = ['recipe-churn-baseline', 'recipe-churn-baseline-2'];
    expect(suggestRecipeId({ origin: 'recipe-churn-baseline' }, [])).toBe('recipe-churn-baseline-2');
    expect(suggestRecipeId({ origin: 'recipe-churn-baseline' }, taken)).toBe('recipe-churn-baseline-3');
    expect(suggestRecipeId({ origin: 'recipe-churn-baseline-2' }, taken)).toBe('recipe-churn-baseline-3');
    expect(suggestRecipeId({ origin: 'recipe-2' }, ['recipe-2'])).toBe('recipe-2-2');
    expect(suggestRecipeId({ title: 'Churn Baseline' }, taken)).toBe('recipe-churn-baseline-3');
    expect(suggestRecipeId({ title: '이탈 실험 A', target: 'churned' }, taken)).toBe('recipe-churned');
    expect(suggestRecipeId({ title: '이탈 실험 A' }, taken)).toBeNull();
    for (const id of [suggestRecipeId({ title: '  Sales: 2026!  ' }, [])!, suggestRecipeId({ origin: 'recipe-a' }, [])!]) expect(recipeIdProblem(id, [])).toBeNull();
  });

  it('시퀀스 파일을 레시피로 가져오고, 모양이 틀리면 거부합니다(10.1, 12.5)', () => {
    const { kind: _kind, id: _id, ...rest } = RECIPE;
    const file = { ...rest, kind: 'dsl.sequence', id: 'seq-01JF8K2T6Y3Q', createdAt: '2026-12-27', basedOn: { ...RECIPE.basedOn, roadmapVersion: 1, catalogRef: 'abc', recipe: 'recipe-x' } };
    const opened = readSequenceFile(JSON.stringify(file));
    if (!('source' in opened)) throw new Error(opened.problem);
    expect(opened.origin).toBe('recipe-x');
    const recipe = adoptRecipe(opened.source, { id: 'recipe-from-worker', title: '작업자 실험', roadmap: FILE, renamed: new Map([['knn-classifier', 'random-forest-classifier']]) });
    expect(recipe).toMatchObject({ kind: 'dsl.recipe', id: 'recipe-from-worker', basedOn: { roadmap: 'crisp-dm', roadmapVersion: FILE.version } });
    expect(recipe.basedOn).not.toHaveProperty('catalogRef');
    expect(choice(recipe)!.options.map((option) => option.method)).toEqual(['logistic-regression', 'random-forest-classifier']);
    expect(parseRecipe(JSON.parse(writeRecipe(recipe)))).toHaveProperty('recipe');
    expect(readSequenceFile('{')).toHaveProperty('problem');
    expect(readSequenceFile('{"kind":"dsl.roadmap-edit"}')).toHaveProperty('problem');
    expect(readSequenceFile(JSON.stringify({ ...file, steps: [] }))).toHaveProperty('problem');
  });
});

describe('단계 순서(10.3)', () => {
  it('되돌아가기 판정이 저장소 검사(Q-7)와 모든 작업 쌍에서 같습니다', () => {
    const wrong: string[] = [];
    for (const a of TASKS)
      for (const b of TASKS) {
        const steps = [
          { key: 's1', task: a.id, choices: {} },
          { key: 's2', task: b.id, choices: {} },
        ];
        const shared = !check({ ...RECIPE, guide: undefined, steps }).some((issue) => issue.rule === 'Q-7');
        if (mayFollow(FILE, TASKS, a.id, b.id, new Set([a.id])) !== shared) wrong.push(`${a.id} → ${b.id}`);
      }
    expect(wrong).toEqual([]);
  });

  it('같은 단계 안에서만 옮기고, 앞 단계로는 로드맵에 길이 있을 때만 돌아갑니다', () => {
    const first = RECIPE.steps.find((step) => step.task === 'dp-select-data')!.key;
    expect(moveProblem(FILE, TASKS, RECIPE, first, 1)).toBeNull();
    expect(moveProblem(FILE, TASKS, RECIPE, first, -1)).toMatch(/되돌아가 다시 하기/);
    expect(moveProblem(FILE, TASKS, RECIPE, RECIPE.steps[0]!.key, -1)).toMatch(/첫째/);
    expect(rules(moveStep(RECIPE, first, 1))).toEqual([]);

    const assess = RECIPE.steps.find((step) => step.task === 'mo-assess-model')!.key;
    const back = backTasks(FILE, TASKS, RECIPE, assess).map((task) => task.id);
    expect(back).toContain('dp-clean-data');
    expect(back).not.toContain('bu-assess-situation');
    for (const task of back) expect(rules(addBack(RECIPE, assess, task))).toEqual([]);
    expect(backTasks(FILE, TASKS, RECIPE, RECIPE.steps[1]!.key)).toEqual([]);
  });

  it('필수 작업을 빼면 까닭을 적고, 다시 넣으면 제자리로 갑니다(Q-8)', () => {
    const key = RECIPE.steps.find((step) => step.task === 'dp-clean-data')!.key;
    const bare = removeStep(RECIPE, TASKS, key, ' ');
    expect(check(bare).map((issue) => issue.rule)).toContain('Q-8');
    const told = removeStep(RECIPE, TASKS, key, '이미 정제한 데이터');
    expect(check(told).map((issue) => issue.rule)).not.toContain('Q-8');
    expect(missingTasks(told, TASKS)).toContainEqual({ task: TASKS.find((task) => task.id === 'dp-clean-data'), reason: '이미 정제한 데이터' });
    const again = restoreTask(told, TASKS, 'dp-clean-data');
    expect(again.steps.map((step) => step.task)).toEqual(RECIPE.steps.map((step) => step.task));
    expect(again).not.toHaveProperty('omitted');
    expect(new Set(again.steps.map((step) => step.key)).size).toBe(again.steps.length);
    expect(setNote(RECIPE, key, ' 메모 ').steps.find((step) => step.key === key)!.note).toBe('메모');
  });
});

describe('고르기와 조합(10.2)', () => {
  it('하나만 고르다 둘째를 고르면 나란히 비교가 되고, 하나로 줄면 돌아옵니다', () => {
    const one = toggleMethod(RECIPE, KEY, slot, 'knn-classifier');
    expect(choice(one)).toMatchObject({ mode: 'single', options: [{ method: 'logistic-regression' }] });
    expect(combinationCount(one)).toBe(1);
    expect(choice(toggleMethod(one, KEY, slot, 'knn-classifier'))).toMatchObject({ mode: 'variants' });
    expect(choice(toggleMethod(one, KEY, slot, 'logistic-regression'))).toBeUndefined();
    expect(choice(toggleMethod(one, KEY, { ...slot, modes: ['single'] }, 'knn-classifier'))!.options).toEqual([{ method: 'knn-classifier' }]);
    expect(choice(setMode(RECIPE, KEY, 'algorithm', 'single'))!.options).toHaveLength(1);
  });

  it('고른 조합은 방법을 빼고 더해도 같은 방법을 가리킵니다', () => {
    const three = toggleMethod(RECIPE, KEY, slot, 'random-forest-classifier');
    expect(combinationCount(three)).toBe(3);
    const picked = toggleCombo(setStrategy(three, 'selected'), { [`${KEY}.algorithm`]: 1 });
    expect(picked.comparison.combinations).toEqual([{ [`${KEY}.algorithm`]: 0 }, { [`${KEY}.algorithm`]: 2 }]);
    const fewer = toggleMethod(picked, KEY, slot, 'knn-classifier');
    expect(fewer.comparison.combinations).toEqual([{ [`${KEY}.algorithm`]: 0 }, { [`${KEY}.algorithm`]: 1 }]);
    expect(rules(fewer)).not.toContain('Q-1');
    const kept = setParam(fewer, KEY, 'algorithm', 1, 'n_estimators', 300);
    expect(kept.comparison.combinations).toHaveLength(2);
    expect(setMode(fewer, KEY, 'algorithm', 'single').comparison).toEqual({ strategy: 'full', seeds: [42] });
    const last = toggleCombo(fewer, { [`${KEY}.algorithm`]: 0 });
    expect(toggleCombo(last, { [`${KEY}.algorithm`]: 1 })).toBe(last);
  });

  it('같은 방법을 다른 값으로 견주고, 축마다 곱해 셉니다', () => {
    const twice = setParam(duplicateOption(RECIPE, KEY, 'algorithm', 1), KEY, 'algorithm', 2, 'n_neighbors', 5);
    expect(choice(twice)!.options.map((option) => option.params?.n_neighbors)).toEqual([undefined, 15, 5]);
    expect(comboAxes(twice)).toHaveLength(1);
    expect(allCombos(twice)).toHaveLength(3);
    expect(choice(removeOption(twice, KEY, 'algorithm', 0))!.options).toHaveLength(2);
    expect(choice(setParam(RECIPE, KEY, 'algorithm', 1, 'n_neighbors', undefined))!.options[1]).toEqual({ method: 'knn-classifier' });
    expect(parseSeeds('42, 7 42')).toEqual({ seeds: [42, 7] });
    expect(parseSeeds('1.5')).toHaveProperty('problem');
    expect(setMetric(setMetric(RECIPE, 'x'), null).comparison).not.toHaveProperty('primaryMetric');
  });

  it('파라미터 값은 형식과 범위를 보고, 맥락의 조언은 지금 값과 다를 때만 권합니다', () => {
    const int = { name: 'k', type: 'int', default: 5, range: [1, 50] } as const;
    const param = { ...int, range: [1, 50] as [number, number], advice: { imbalanced: { value: 15, reason: '소수 범주' } } };
    expect(paramFromText(param, '15')).toEqual({ value: 15 });
    expect(paramFromText(param, '')).toEqual({ value: undefined });
    expect(paramFromText(param, '1.5')).toHaveProperty('problem');
    expect(paramFromText(param, '99')).toHaveProperty('problem');
    expect(adviceFor([param], ['imbalanced'], {})).toHaveLength(1);
    expect(adviceFor([param], ['imbalanced'], { k: 15 })).toHaveLength(0);
    expect(adviceFor([param], ['fn-costly'], {})).toHaveLength(0);
  });
});

describe('적합성과 실행 계획(8.7, 10.4)', () => {
  const file = addSlot(FILE, 'dp-construct-data', prepSlot);
  const tasks = recipeTasks(file, buildRoadmapView(file, (id) => (kb.byId.get(id) ? pageInfo(kb.byId.get(id)!) : null)));

  it('슬롯이 받는 방법군의 같은 역할만 고르고, 적합성이 저장소 검사(Q-4)와 같습니다', () => {
    expect(methodsFor(slot, METHODS).map((method) => method.id).sort()).toEqual(['knn-classifier', 'logistic-regression', 'random-forest-classifier']);
    expect(methodsFor({ ...slot, role: 'metric' }, METHODS)).toEqual([]);
    for (const kind of ['binary', 'continuous', 'none']) {
      const recipe: Recipe = { ...RECIPE, dataProfile: { ...RECIPE.dataProfile, target: { kind } } };
      const state = fitnessStates(recipe, TASKS, METHODS).get(`${KEY}.algorithm`);
      const unfit = choice(recipe)!.options.filter((option) => fitnessOf(recipe, METHODS.get(option.method)!, state).badge === 'unfit').length;
      expect(check(recipe).filter((issue) => issue.rule === 'Q-4')).toHaveLength(unfit);
    }
  });

  it('데이터에서 값을 배우는 준비 방법은 모델 파이프라인 안으로 옮기고, 고를 것이 없는 단계는 사람이 합니다', () => {
    const info = { id: 'median', title: '중앙값 대체', status: 'published', families: ['fam-preprocessing'] };
    const methods = new Map([...METHODS, ['median', { ...info, data: { role: 'transform', fit: true, ensures: ['no-missing'] } }], ['drop', { ...info, id: 'drop', data: { role: 'transform', fit: false } }]] as [string, typeof info & { data: Record<string, unknown> }][]);
    const at = RECIPE.steps.find((step) => step.task === 'dp-construct-data')!.key;
    const recipe = toggleMethod(toggleMethod(RECIPE, at, prepSlot, 'median'), at, prepSlot, 'drop');
    const plan = executionPlan(recipe, tasks, methods);
    expect(plan.before).toMatchObject([{ methods: ['drop'], moved: false }]);
    expect(plan.pipeline).toMatchObject([{ methods: ['median'], moved: true }, { slot: 'algorithm', moved: false }]);
    expect(plan.after).toEqual([]);
    expect(plan.manual).toHaveLength(recipe.steps.length - 2);
    expect(fitnessStates(recipe, tasks, methods).get(`${KEY}.algorithm`)!.satisfied.has('no-missing')).toBe(true);
  });
});

describe('검사 문장을 화면의 이름으로(화면 규칙 5)', () => {
  it('단계 key, 작업, 방법, 슬롯의 id가 보이지 않습니다', () => {
    const slotless = { ...RECIPE, steps: RECIPE.steps.map((step) => ({ ...step, choices: {} })) };
    const shown = (recipe: Recipe) => check(recipe).map((issue) => readableProblem(formatIssue({ ...issue, fix: '그 슬롯 열기' }), recipe, TASKS, METHODS));
    const title = TASKS.find((task) => task.id === 'mo-build-model')!.title;
    expect(shown(slotless)).toContain(`"${title}": 슬롯 "${slot.title}"에서 1개 이상 골라야 합니다`);
    const reversed = { ...RECIPE, steps: [...RECIPE.steps].reverse() };
    for (const text of [...shown(slotless), ...shown(reversed), ...shown({ ...RECIPE, omitted: [] })]) expect(text).not.toMatch(/단계 s\d|\bs\d+\(|^\[|recipes\//);
  });

  it('까닭과 함께 어디에서 무엇을 할지 알립니다', () => {
    const slot = TASKS.find((task) => task.id === 'mo-build-model')!.slots[0]!;
    const title = TASKS.find((task) => task.id === 'mo-build-model')!.title;
    const explain = (recipe: Recipe, methods = METHODS) => check(recipe).map((issue) => explainProblem({ rule: issue.rule, message: formatIssue({ ...issue, fix: '고치기' }) }, recipe, TASKS, methods, () => '모델링'));
    const empty = { ...RECIPE, steps: RECIPE.steps.map((step) => ({ ...step, choices: {} })) };
    expect(explain(empty)).toContainEqual({ what: `"${slot.title}"에 쓸 방법을 아직 고르지 않았습니다.`, todo: `"모델링" 단계의 "${title}"에서 "${slot.title}" 아래의 방법을 1개 이상 켜세요.` });
    // 고를 방법이 하나도 없으면 방법부터 만들게 합니다.
    expect(explain(empty, new Map()).find((item) => item.what.includes(slot.title))!.todo).toContain('방법을 먼저 만드세요');
    const back = explain({ ...RECIPE, steps: [...RECIPE.steps].reverse() });
    expect(back.some((item) => item.todo?.includes('순서·메모'))).toBe(true);
    const less = explain({ ...RECIPE, steps: RECIPE.steps.filter((step) => step.task !== 'dp-clean-data'), omitted: [] });
    expect(less.some((item) => item.todo?.includes('뺀 작업'))).toBe(true);
  });
});
