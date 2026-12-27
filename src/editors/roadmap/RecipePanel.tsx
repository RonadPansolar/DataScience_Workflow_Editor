import { useId, useState } from 'react';
import { COMBINATION_LIMITS, type Recipe } from '@dsl/schema/extension';
import type { TaxonomyWorkspace } from '../../app/taxonomy-actions.ts';
import { useDraftsArrived } from '../../app/workspace.ts';
import type { RoadmapProblem } from '../../core/roadmap/checks.ts';
import { allCombos, applyRecipeChange, combinationCount, comboAxes, executionPlan, explainProblem, parseSeeds, sameCombo, setMetric, setSeeds, setStrategy, toggleCombo, type MethodInfo, type PlanItem, type RecipeOption, type RecipeSave, type RecipeTask } from '../../core/roadmap/recipes.ts';
import { TextField } from './PropsEditor.tsx';
import { usePendingEdits } from './pending-edits.ts';
import { ReasonLines } from './RecipeView.tsx';

// 레시피 요약(정책안 10.4, 14.5): 견줄 조합의 수, 실행할 차례, 이 레시피의 문제. 작성 화면의 오른쪽 패널에 보입니다.

/** 고를 조합을 하나씩 보이는 한도. 넘으면 "모든 조합"만 씀 */
const LIST_LIMIT = COMBINATION_LIMITS.max;

function optionName(option: RecipeOption, methods: ReadonlyMap<string, MethodInfo>): string {
  const params = Object.entries(option.params ?? {});
  return `${methods.get(option.method)?.title ?? option.method}${params.length ? ` (${params.map(([name, value]) => `${name} = ${String(value)}`).join(', ')})` : ''}`;
}

export function RecipePanel({ recipe: stored, tasks, methods, data, problems, titleOf, editReason, onSave }: { recipe: Recipe; tasks: readonly RecipeTask[]; methods: ReadonlyMap<string, MethodInfo>; data: TaxonomyWorkspace; problems: readonly RoadmapProblem[]; titleOf: (id: string) => string; editReason: string | null; onSave: RecipeSave }) {
  const { value: recipe, edit: onEdit } = usePendingEdits(stored, useDraftsArrived(data.bundleId, data.loadedStamp), applyRecipeChange, onSave);
  const id = useId();
  const [wrong, setWrong] = useState<string | null>(null);
  const place = new Map(tasks.map((task) => [task.id, task]));
  const axes = comboAxes(recipe);
  const { strategy, seeds, combinations } = recipe.comparison;
  const total = combinationCount(recipe);
  const each = total / Math.max(1, seeds.length);
  const possible = axes.reduce((n, axis) => n * axis.options.length, 1);
  const slotTitle = (task: string, slot: string) => place.get(task)?.slots.find((item) => item.id === slot)?.title ?? slot;
  const metrics = data.vocab?.roles.some((role) => role.key === 'metric') ? [...methods.values()].filter((method) => method.data.role === 'metric' && method.status !== 'deprecated') : [];
  const plan = executionPlan(recipe, tasks, methods);
  const taskOf = (key: string) => place.get(recipe.steps.find((step) => step.key === key)?.task ?? '')?.title ?? key;
  const line = (item: PlanItem) => (
    <li key={`${item.key}.${item.slot}.${item.moved}`}>
      {slotTitle(item.task, item.slot)}: {item.methods.map((method) => methods.get(method)?.title ?? method).join(item.mode === 'set' ? ' + ' : ', ')}
      {item.moved ? <span className="ps-mark" title="데이터에서 값을 배우므로, 평가용 데이터가 섞이지 않게 학습할 때마다 다시 맞춥니다.">옮김</span> : null}
    </li>
  );
  const groups = [
    { title: '먼저 한 번', hint: '데이터를 나누기 전에 합니다.', items: plan.before },
    { title: '조합마다', hint: '학습용 데이터에만 맞추고, 나눈 데이터마다 다시 합니다.', items: plan.pipeline },
    { title: '모델 뒤', hint: '학습을 마친 뒤에 합니다.', items: plan.after },
  ].filter((group) => group.items.length > 0);
  const listed = problems.filter((problem) => problem.level !== 'notice');
  return (
    <div data-testid="recipe-panel">
      <h3 className="ps-props-title">견줄 조합</h3>
      <p className="ps-recipe-count" data-testid="recipe-count">
        <strong>{total}</strong>번 실행
        <span className="ps-note">
          {' '}
          조합 {each}개 × 시드 {seeds.length}개
        </span>
      </p>
      {total > COMBINATION_LIMITS.max ? (
        <p className="ps-form-missing" role="alert">
          {COMBINATION_LIMITS.max}번까지 반영할 수 있습니다. 방법이나 시드를 줄이세요.
        </p>
      ) : total > COMBINATION_LIMITS.warn ? (
        <p className="ps-note">{COMBINATION_LIMITS.warn}번을 넘으면 오래 걸립니다.</p>
      ) : null}
      {axes.length ? (
        <ul className="ps-recipe-plan">
          {axes.map((axis) => (
            <li key={axis.ref}>
              {slotTitle(axis.task, axis.slot)}: {axis.options.length}가지
            </li>
          ))}
        </ul>
      ) : (
        <p className="ps-note">견줄 것이 없어 한 가지로만 합니다. 슬롯에서 방법을 둘 이상 고르면 조합이 늘어납니다.</p>
      )}
      <fieldset className="ps-recipe" disabled={Boolean(editReason)}>
        <legend className="sr-only">견줄 조합의 설정</legend>
        {possible > 1 ? (
          <div role="group" aria-label="견줄 조합" className="ps-segment mt-2">
            <button type="button" className="ps-segment-item" aria-pressed={strategy === 'full'} onClick={() => strategy !== 'full' && onEdit('모든 조합 견주기', (now) => setStrategy(now, 'full'))}>
              모든 조합
            </button>
            <button
              type="button"
              className="ps-segment-item"
              aria-pressed={strategy === 'selected'}
              disabled={strategy !== 'selected' && possible > LIST_LIMIT}
              title={possible > LIST_LIMIT ? `조합이 ${LIST_LIMIT}개를 넘어 하나씩 고를 수 없습니다.` : undefined}
              onClick={() => strategy !== 'selected' && onEdit('조합 골라 견주기', (now) => setStrategy(now, 'selected'))}
            >
              골라서 견주기
            </button>
          </div>
        ) : null}
        {strategy === 'selected' && possible <= LIST_LIMIT ? (
          <div role="group" aria-label="고른 조합" className="ps-slot-families mt-2">
            {allCombos(recipe).map((combo) => {
              const on = (combinations ?? []).some((item) => sameCombo(item, combo));
              return (
                <label key={JSON.stringify(combo)} className="ps-check">
                  <input type="checkbox" checked={on} disabled={on && combinations?.length === 1} onChange={() => onEdit('견줄 조합 바꾸기', (now) => toggleCombo(now, combo))} />
                  <span>{axes.map((axis) => optionName(axis.options[combo[axis.ref]!]!, methods)).join(' · ')}</span>
                </label>
              );
            })}
          </div>
        ) : null}
        <div className="mt-3">
          <TextField
            id={`${id}-seeds`}
            label="시드"
            code="seeds"
            value={seeds.join(', ')}
            hint="무작위를 정하는 정수. 여러 개를 쉼표로 적으면 그만큼 되풀이해 결과가 흔들리는지 봅니다."
            onCommit={(text, group) => {
              const parsed = parseSeeds(text);
              setWrong('problem' in parsed ? parsed.problem : null);
              if (!('problem' in parsed)) onEdit('시드 고치기', (now) => setSeeds(now, parsed.seeds), group);
            }}
          />
          {wrong ? (
            <p className="ps-form-missing" role="alert">
              {wrong}
            </p>
          ) : null}
        </div>
        {metrics.length || recipe.comparison.primaryMetric ? (
          <div className="ps-field">
            <label htmlFor={`${id}-metric`}>
              순위를 정하는 지표 <code>primaryMetric</code>
            </label>
            <select id={`${id}-metric`} className="ps-input" value={recipe.comparison.primaryMetric ?? ''} onChange={(event) => { const next = event.target.value; onEdit('주 지표 바꾸기', (now) => setMetric(now, next || null)); }}>
              <option value="">정하지 않음</option>
              {recipe.comparison.primaryMetric && !metrics.some((method) => method.id === recipe.comparison.primaryMetric) ? <option value={recipe.comparison.primaryMetric}>{recipe.comparison.primaryMetric} (없는 방법)</option> : null}
              {metrics.map((method) => (
                <option key={method.id} value={method.id}>
                  {method.title}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </fieldset>
      <h3 className="ps-subhead">실행할 차례</h3>
      {groups.length === 0 ? <p className="ps-note">고른 방법이 아직 없습니다.</p> : null}
      {groups.map((group) => (
        <div key={group.title} className="ps-recipe-group">
          <h4 title={group.hint}>{group.title}</h4>
          <ul className="ps-recipe-plan">{group.items.map(line)}</ul>
        </div>
      ))}
      {plan.manual.length ? (
        <p className="ps-note mt-2" title={plan.manual.map(taskOf).join(', ')}>
          나머지 작업 {plan.manual.length}개는 사람이 합니다.
        </p>
      ) : null}
      {listed.length ? (
        <>
          <h3 className="ps-subhead">이 레시피의 문제</h3>
          <ul className="ps-recipe-problems">
            {listed.map((problem) => (
              <li key={problem.message} className={problem.level === 'error' ? 'ps-form-missing' : undefined}>
                <span className="sr-only">{problem.level === 'error' ? '오류: ' : '경고: '}</span>
                <ReasonLines reason={explainProblem(problem, recipe, tasks, methods, titleOf)} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
