import { ArrowLeft, Check, CircleAlert, Plus, TriangleAlert, Upload } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { slotRange, type MethodParam, type ParamValue, type Recipe, type RoadmapSlot, type Vocab } from '@dsl/schema/extension';
import { fitnessReasons, type FitnessState } from '@dsl/validate/fitness';
import { FileDrop } from '../../components/FileDrop.tsx';
import { FormDialog } from '../../components/FormDialog.tsx';
import { MoreMenu } from '../../components/MoreMenu.tsx';
import { useDraftsArrived } from '../../app/workspace.ts';
import type { RecipeEntry, TaxonomyWorkspace } from '../../app/taxonomy-actions.ts';
import type { RoadmapProblem } from '../../core/roadmap/checks.ts';
import type { RoadmapFile } from '../../core/roadmap/schema.ts';
import {
  addBack, adviceFor, applyRecipeChange, backTasks, combinationCount, duplicateOption, explainProblem, fitnessOf, fitnessStates, methodsFor, missingTasks, moveProblem, moveStep, paramFromText, parseRecipe, readSequenceFile, recipeIdProblem, removeOption, removeStep, restoreTask,
  setMode, setNote, setOmitReason, setParam, suggestRecipeId, toggleMethod, unfilledSlots, type MethodInfo, type ProblemReason, type RecipeChange, type RecipeOption, type RecipeSave, type RecipeStep, type RecipeTask,
} from '../../core/roadmap/recipes.ts';
import { SLOT_MODE_LABEL } from '../../core/roadmap/slots.ts';
import { EXAMPLE_PROFILES, vocabLabel, type ExampleProfile } from '../../core/roadmap/taxonomy.ts';
import { Fold, useHint } from '../shared/Fold.tsx';
import { tidyId, tidyInput } from '../shared/tidy-input.ts';
import { Tooltip } from '../shared/Tooltip.tsx';
import { toggled, VocabChecks } from './MethodForm.tsx';
import { usePendingEdits } from './pending-edits.ts';
import { TextField } from './PropsEditor.tsx';

// 레시피 화면(정책안 10절, 14.5, 15.11): 목록과 작성기. 캔버스 자리를 쓰고, 조합 수와 실행 계획은 오른쪽 패널(RecipePanel)이 보입니다.

type RecipeEdit = (label: string, change: RecipeChange, group?: string) => void;

const BADGE = { fit: { mark: '✓', label: '적합' }, prep: { mark: '△', label: '준비 필요' }, unfit: { mark: '✗', label: '부적합' } } as const;

/** 이 레시피 때문에 난 문제 */
export const problemsOf = (problems: readonly RoadmapProblem[], path: string): RoadmapProblem[] => problems.filter((problem) => problem.recipe === path);

/** 상자에 한 번에 보이는 까닭의 수 */
const REASON_LIMIT = 4;

/** 문제 하나의 까닭과 할 일 */
export function ReasonLines({ reason }: { reason: ProblemReason }) {
  return (
    <>
      <span>{reason.what}</span>
      {reason.todo ? <span className="ps-why-todo">{reason.todo}</span> : null}
    </>
  );
}

/** 반영할 수 있는지. 고칠 것이 있으면 커서를 0.5초 올리거나 누를 때, 키보드로는 옮겨 가면 바로 아래에 까닭을 보입니다(20.2). */
function RecipeState({ problems, explain }: { problems: readonly RoadmapProblem[]; explain: (problem: RoadmapProblem) => ProblemReason }) {
  const errors = problems.filter((problem) => problem.level === 'error');
  const shown = errors.length ? errors : problems.filter((problem) => problem.level === 'warning');
  if (shown.length === 0)
    return (
      <span className="ps-cover-ok">
        <Check className="size-4" aria-hidden="true" /> 반영할 수 있음
      </span>
    );
  const Icon = errors.length ? CircleAlert : TriangleAlert;
  return (
    <Tooltip
      label={errors.length ? '이것을 고치면 반영할 수 있습니다' : '반영할 수 있지만 확인해 보세요'}
      content={
        <ul className="ps-why">
          {shown.slice(0, REASON_LIMIT).map((problem) => (
            <li key={problem.message}>
              <ReasonLines reason={explain(problem)} />
            </li>
          ))}
          {shown.length > REASON_LIMIT ? <li className="ps-why-todo">그 밖에 {shown.length - REASON_LIMIT}개는 레시피를 열면 오른쪽 "이 레시피의 문제"에 있습니다.</li> : null}
        </ul>
      }
    >
      {(trigger, showNow) => (
        <button type="button" className={`ps-state-why ${errors.length ? 'ps-cover-none' : 'ps-cover-few'}`} data-testid="recipe-state" onClick={(event) => showNow(event.currentTarget)} {...trigger}>
          <Icon className="size-4" aria-hidden="true" /> {errors.length ? '고칠 것' : '확인할 것'} {shown.length}
        </button>
      )}
    </Tooltip>
  );
}

const profileNote = (recipe: Recipe, vocab: Vocab | null) =>
  `${vocabLabel(vocab, 'target_kinds', recipe.dataProfile.target.kind)} · 변수 ${Object.values(recipe.dataProfile.features).reduce((sum, n) => sum + n, 0)}개`;

/* ---------------- 만들기·가져오기 창 ---------------- */

export type NewRecipe = { readonly id: string; readonly title: string } & (
  | { readonly from: 'profile'; readonly profile: ExampleProfile }
  | { readonly from: 'copy'; readonly recipe: Recipe }
  | { readonly from: 'file'; readonly recipe: Recipe }
);
export type RecipeDialogKind = { readonly kind: 'new' } | { readonly kind: 'copy'; readonly recipe: Recipe } | { readonly kind: 'import' };

export function RecipeDialog({ kind, taken, onConfirm, onCancel }: { kind: RecipeDialogKind; taken: readonly string[]; onConfirm: (input: NewRecipe) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(kind.kind === 'copy' ? `${kind.recipe.title} 사본` : '');
  /** 관리자가 직접 적은 id. 적기 전에는 제안을 보입니다. */
  const [typed, setTyped] = useState<string | null>(null);
  const [profile, setProfile] = useState(EXAMPLE_PROFILES[0]!.id);
  const [file, setFile] = useState<{ readonly name: string; readonly source: Recipe; readonly origin: string | undefined } | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const suggested =
    kind.kind === 'copy'
      ? suggestRecipeId({ origin: kind.recipe.id }, taken)
      : kind.kind === 'new'
        ? suggestRecipeId({ title }, taken)
        : file
          ? suggestRecipeId({ origin: file.origin, title, target: file.source.dataProfile.target.name }, taken)
          : null;
  const id = typed ?? suggested ?? 'recipe-';
  const reason = (kind.kind === 'import' && !file ? '시퀀스 파일을 고르세요.' : null) ?? (title.trim() ? null : '제목을 적으세요.') ?? recipeIdProblem(id === 'recipe-' ? '' : id, taken);
  const confirm = () => {
    const base = { id, title: title.trim() };
    if (kind.kind === 'copy') onConfirm({ ...base, from: 'copy', recipe: kind.recipe });
    else if (kind.kind === 'import') onConfirm({ ...base, from: 'file', recipe: file!.source });
    else onConfirm({ ...base, from: 'profile', profile: EXAMPLE_PROFILES.find((item) => item.id === profile)! });
  };
  return (
    <FormDialog open title={kind.kind === 'copy' ? '레시피 복제' : kind.kind === 'import' ? '시퀀스 파일 가져오기' : '레시피 만들기'} confirmLabel={kind.kind === 'copy' ? '복제하기' : kind.kind === 'import' ? '레시피로 가져오기' : '레시피 만들기'} disabledReason={reason} testId="recipe-dialog" onConfirm={confirm} onCancel={onCancel}>
      {kind.kind === 'import' ? (
        <>
          <FileDrop
            label="시퀀스 파일 고르기"
            accept=".json,application/json"
            hint="작업자가 라이브러리에서 내보낸 *.dsl-sequence.json입니다. 판과 바뀐 방법 이름은 지금 로드맵에 맞춥니다."
            testId="sequence-drop"
            onFile={(picked) =>
              void picked.text().then((text) => {
                const opened = readSequenceFile(text);
                if ('problem' in opened) {
                  setFile(null);
                  setWrong(opened.problem);
                  return;
                }
                setWrong(null);
                setFile({ name: picked.name, source: opened.source, origin: opened.origin });
                if (!title.trim()) setTitle(opened.title);
              })
            }
          />
          {file ? <p role="status">{file.name} — 단계 {file.source.steps.length}개</p> : null}
          {wrong ? <p role="alert">{wrong}</p> : null}
        </>
      ) : null}
      <label className="grid gap-1">
        <span>제목 — 작업자에게 보이는 이름. 예: 고객 이탈 예측 기본 실험</span>
        <input className="input" value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} data-testid="recipe-title" />
      </label>
      <label className="grid gap-1">
        <span>id — recipe-데이터-목표. {suggested && typed === null ? '제안한 이름입니다. 고칠 수 있지만 ' : ''}만든 뒤에는 바꾸지 않습니다</span>
        <input className="input" value={id} autoCapitalize="off" spellCheck={false} onChange={(event) => setTyped(tidyInput(event.target, tidyId))} data-testid="recipe-id" />
      </label>
      {kind.kind === 'new' ? (
        <label className="grid gap-1">
          <span>데이터 — 가까운 것을 고릅니다. 만든 뒤에 고칠 수 있습니다</span>
          <select className="input" value={profile} onChange={(event) => setProfile(event.target.value)}>
            {EXAMPLE_PROFILES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </FormDialog>
  );
}

/* ---------------- 목록 ---------------- */

export function RecipeList({
  recipes, unreadable, problems, vocab, tasks, methods, titleOf, editReason, onOpen, onCreate, onDelete,
}: {
  recipes: readonly RecipeEntry[];
  /** 연 레시피를 읽지 못한 까닭 */
  unreadable: string | null;
  problems: readonly RoadmapProblem[];
  vocab: Vocab | null;
  tasks: readonly RecipeTask[];
  methods: ReadonlyMap<string, MethodInfo>;
  titleOf: (id: string) => string;
  editReason: string | null;
  onOpen: (path: string) => void;
  onCreate: (kind: RecipeDialogKind) => void;
  onDelete: (entry: RecipeEntry) => void;
}) {
  const help = useHint('레시피', 'recipe-hint', '슬롯마다 방법을 골라 하나의 분석 절차로 묶은 견본입니다. 작업자는 레시피를 복제해 자기 실험을 시작합니다. 공개한 방법만으로 만든 레시피를 반영할 수 있습니다.');
  return (
    <div className="ps-screen-body" data-testid="recipes">
      <div className="ps-screen-head">
        <h2 className="ps-screen-title">레시피</h2>
        {help.button}
        <span className="flex-1" />
        <button type="button" className="ps-button" disabled={Boolean(editReason)} title={editReason ?? undefined} onClick={() => onCreate({ kind: 'import' })}>
          <Upload className="size-3.5" aria-hidden="true" /> 시퀀스 파일 가져오기
        </button>
        <button type="button" className="ps-button" disabled={Boolean(editReason)} title={editReason ?? undefined} onClick={() => onCreate({ kind: 'new' })}>
          <Plus className="size-3.5" aria-hidden="true" /> 레시피 만들기
        </button>
      </div>
      {help.text}
      {editReason ? <p className="ps-readonly mt-2">{editReason}</p> : null}
      {unreadable ? (
        <p className="ps-form-missing mt-2" role="alert">
          레시피 파일의 모양이 맞지 않아 열 수 없습니다: {unreadable}
        </p>
      ) : null}
      {recipes.length === 0 ? (
        <p className="ps-empty mt-3">
          아직 레시피가 없습니다.{tasks.every((task) => task.slots.length === 0) ? ' 커버리지 화면에서 슬롯을 먼저 만드세요. 슬롯이 있어야 방법을 고를 수 있습니다.' : ''}
        </p>
      ) : (
        <div className="ps-table-wrap" tabIndex={0} role="region" aria-label="레시피 표">
          <table className="ps-table">
            <thead>
              <tr>
                <th scope="col">레시피</th>
                <th scope="col">데이터</th>
                <th scope="col">실행</th>
                <th scope="col">상태</th>
                <th scope="col">
                  <span className="sr-only">더 보기</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {recipes.map((entry) => {
                const parsed = parseRecipe(entry.data);
                const recipe = 'recipe' in parsed ? parsed.recipe : null;
                return (
                  <tr key={entry.path} data-recipe={entry.path}>
                    <th scope="row">
                      <button type="button" className="ps-link" onClick={() => onOpen(entry.path)}>
                        {entry.name}
                      </button>
                    </th>
                    <td>{recipe ? profileNote(recipe, vocab) : '읽지 못함'}</td>
                    <td>{recipe ? `${combinationCount(recipe)}번` : '–'}</td>
                    <td>
                      <RecipeState problems={problemsOf(problems, entry.path)} explain={(problem) => (recipe ? explainProblem(problem, recipe, tasks, methods, titleOf) : { what: problem.message, todo: null })} />
                    </td>
                    <td>
                      <MoreMenu label="더 보기" className="ps-button ps-button-sm">
                        <button type="button" disabled={Boolean(editReason) || !recipe} onClick={() => recipe && onCreate({ kind: 'copy', recipe })}>
                          복제…<span className="sr-only">: {entry.name}</span>
                        </button>
                        <button type="button" disabled={Boolean(editReason)} onClick={() => onDelete(entry)}>
                          지우기<span className="sr-only">: {entry.name}</span>
                        </button>
                      </MoreMenu>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ---------------- 작성기 ---------------- */

/** 숫자 하나를 적는 칸. 비우면 적지 않음 */
function CountField({ id, label, code, value, min = 0, max, scale = 1, integer = true, required = false, onCommit }: { id: string; label: string; code: string; value: number | undefined; min?: number; max?: number; scale?: number; integer?: boolean; required?: boolean; onCommit: (value: number | undefined, group: string) => void }) {
  const [wrong, setWrong] = useState<string | null>(null);
  return (
    <div>
      <TextField
        id={id}
        label={label}
        code={code}
        value={value === undefined ? '' : String(Math.round(value * scale * 1000) / 1000)}
        onCommit={(text, group) => {
          const raw = text.trim();
          if (raw === '' && !required) {
            setWrong(null);
            return onCommit(undefined, group);
          }
          const n = Number(raw);
          const bad = raw === '' || !Number.isFinite(n) || (integer && !Number.isInteger(n)) || n < min || (max !== undefined && n > max);
          setWrong(bad ? `${min}${max === undefined ? ' 이상' : `~${max}`}의 ${integer ? '정수' : '숫자'}로 적습니다.` : null);
          if (!bad) onCommit(n / scale, group);
        }}
      />
      {wrong ? (
        <p className="ps-form-missing" role="alert">
          {wrong}
        </p>
      ) : null}
    </div>
  );
}

function Basics({ recipe, vocab, guides, onEdit }: { recipe: Recipe; vocab: Vocab; guides: readonly { readonly id: string; readonly title: string }[]; onEdit: RecipeEdit }) {
  const base = useId();
  const profile = recipe.dataProfile;
  const data = (label: string, change: (now: Recipe['dataProfile']) => Recipe['dataProfile'], group?: string) => onEdit(label, (now) => ({ ...now, dataProfile: change(now.dataProfile) }), group);
  const without = <T extends object>(value: T, key: keyof T): T => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)) as T;
  return (
    <div className="ps-form ps-recipe-basics">
      <TextField id={`${base}-title`} label="제목" code="title" value={recipe.title} hint="비우면 저장하지 않습니다." onCommit={(text, group) => (text.trim() ? onEdit('레시피 제목 고치기', (now) => ({ ...now, title: text.trim() }), group) : undefined)} />
      <TextField id={`${base}-description`} label="설명" code="description" value={recipe.description ?? ''} multiline onCommit={(text, group) => onEdit('레시피 설명 고치기', (now) => (text.trim() ? { ...now, description: text.trim() } : without(now, 'description')), group)} />
      <div className="ps-field">
        <label htmlFor={`${base}-guide`}>
          함께 볼 튜토리얼 <code>guide</code>
        </label>
        <select id={`${base}-guide`} className="ps-input" value={recipe.guide ?? ''} onChange={(event) => { const next = event.target.value; onEdit('튜토리얼 바꾸기', (now) => (next ? { ...now, guide: next } : without(now, 'guide'))); }}>
          <option value="">없음</option>
          {recipe.guide && !guides.some((guide) => guide.id === recipe.guide) ? <option value={recipe.guide}>{recipe.guide} (없는 페이지)</option> : null}
          {guides.map((guide) => (
            <option key={guide.id} value={guide.id}>
              {guide.title}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="ps-form-group">
        <legend>
          <span>
            비즈니스 맥락 <code>contexts</code>
          </span>
        </legend>
        <VocabChecks vocab={vocab} group="contexts" value={recipe.contexts} onToggle={(key, on) => onEdit('맥락 고치기', (now) => ({ ...now, contexts: toggled(vocab.contexts, now.contexts, key, on) }))} />
      </fieldset>
      <fieldset className="ps-form-group">
        <legend>
          <span>
            데이터 <code>dataProfile</code>
          </span>
        </legend>
        <div className="ps-recipe-grid">
          <div className="ps-field">
            <label htmlFor={`${base}-kind`}>
              맞힐 값의 종류 <code>target.kind</code>
            </label>
            <select id={`${base}-kind`} className="ps-input" value={profile.target.kind} onChange={(event) => { const kind = event.target.value; data('맞힐 값의 종류 바꾸기', (now) => ({ ...now, target: { ...(kind === 'binary' ? now.target : without(now.target, 'positiveRate')), kind } })); }}>
              {vocab.target_kinds
                .filter((item) => !item.deprecated || item.key === profile.target.kind)
                .map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
            </select>
          </div>
          {profile.target.kind === 'none' ? null : <TextField id={`${base}-target`} label="맞힐 변수 이름" code="target.name" value={profile.target.name ?? ''} onCommit={(text, group) => data('맞힐 변수 이름 고치기', (now) => ({ ...now, target: text.trim() ? { ...now.target, name: text.trim() } : without(now.target, 'name') }), group)} />}
          {profile.target.kind === 'binary' ? <CountField id={`${base}-rate`} label="맞힐 쪽의 비율(%)" code="target.positiveRate" value={profile.target.positiveRate} max={100} scale={100} integer={false} onCommit={(value, group) => data('비율 고치기', (now) => ({ ...now, target: value === undefined ? without(now.target, 'positiveRate') : { ...now.target, positiveRate: value } }), group)} /> : null}
          <CountField id={`${base}-rows`} label="행 수" code="rows" value={profile.rows} onCommit={(value, group) => data('행 수 고치기', (now) => (value === undefined ? without(now, 'rows') : { ...now, rows: value }), group)} />
          <CountField id={`${base}-missing`} label="결측 비율(%)" code="missingRate" value={profile.missingRate} max={100} scale={100} integer={false} onCommit={(value, group) => data('결측 비율 고치기', (now) => (value === undefined ? without(now, 'missingRate') : { ...now, missingRate: value }), group)} />
          {vocab.var_types.map((type) => (
            <CountField key={type.key} id={`${base}-${type.key}`} label={`${type.label} 변수`} code={`features.${type.key}`} value={profile.features[type.key] ?? 0} required onCommit={(value, group) => data(`${type.label} 변수의 수 고치기`, (now) => ({ ...now, features: { ...now.features, [type.key]: value ?? 0 } }), group)} />
          ))}
        </div>
      </fieldset>
    </div>
  );
}

const showParam = (value: ParamValue | undefined) => (value === undefined ? '정하지 않음' : value === null ? '없음' : value === true ? '예' : value === false ? '아니오' : String(value));

function ParamField({ param, value, onChange }: { param: MethodParam; value: ParamValue | undefined; onChange: (value: ParamValue | undefined, group?: string) => void }) {
  const id = useId();
  const [wrong, setWrong] = useState<string | null>(null);
  const label = param.label ?? param.name;
  const choices = param.type === 'bool' ? [true, false] : param.type === 'enum' ? (param.options ?? []) : null;
  if (choices)
    return (
      <div className="ps-field">
        <label htmlFor={id}>
          {label} <code>{param.name}</code>
        </label>
        <select id={id} className="ps-input" value={value === undefined ? '' : JSON.stringify(value)} onChange={(event) => onChange(event.target.value === '' ? undefined : (JSON.parse(event.target.value) as ParamValue))}>
          <option value="">기본값({showParam(param.default)})</option>
          {choices.map((option) => (
            <option key={JSON.stringify(option)} value={JSON.stringify(option)}>
              {showParam(option)}
            </option>
          ))}
        </select>
      </div>
    );
  return (
    <div>
      <TextField
        id={id}
        label={`${label}(비우면 ${showParam(param.default)})`}
        code={param.name}
        value={value === undefined ? '' : String(value)}
        onCommit={(text, group) => {
          const parsed = paramFromText(param, text);
          setWrong('problem' in parsed ? parsed.problem : null);
          if (!('problem' in parsed)) onChange(parsed.value, group);
        }}
      />
      {wrong ? (
        <p className="ps-form-missing" role="alert">
          {wrong}
        </p>
      ) : null}
    </div>
  );
}

function OptionCard({ option, index, step, slot, method, recipe, vocab, repeated, canRepeat, onEdit }: { option: RecipeOption; index: number; step: RecipeStep; slot: RoadmapSlot; method: MethodInfo | undefined; recipe: Recipe; vocab: Vocab; repeated: boolean; canRepeat: boolean; onEdit: RecipeEdit }) {
  const params = (Array.isArray(method?.data.params) ? method.data.params : []) as MethodParam[];
  // 고칠 값이 없으면 같은 것을 두 번 견주게 되므로 단추를 두지 않습니다.
  const canCompare = canRepeat && params.length > 0;
  const now = option.params ?? {};
  const title = method?.title ?? option.method;
  const advice = adviceFor(params, recipe.contexts, now);
  const change = (name: string, value: ParamValue | undefined, group?: string) => onEdit(`${title}의 ${name} 고치기`, (current) => setParam(current, step.key, slot.id, index, name, value), group);
  const note = Object.keys(now).length ? Object.entries(now).map(([name, value]) => `${name} = ${showParam(value)}`).join(', ') : '기본값 그대로';
  return (
    <Fold id={`recipe-option:${recipe.id}:${step.key}.${slot.id}.${index}`} title={title} note={advice.length ? `${note} · 권하는 값 ${advice.length}` : note}>
      {params.length === 0 ? <p className="ps-note">고칠 파라미터가 없습니다.</p> : null}
      <div className="ps-recipe-grid">
        {params.map((param) => (
          <ParamField key={param.name} param={param} value={now[param.name]} onChange={(value, group) => change(param.name, value, group)} />
        ))}
      </div>
      {advice.length ? (
        <ul className="ps-recipe-advice">
          {advice.map((item) => (
            <li key={`${item.param.name}:${item.context}`}>
              <span>
                <strong>{vocabLabel(vocab, 'contexts', item.context)}</strong>: {item.reason}
              </span>
              {item.value === undefined ? null : (
                <button type="button" className="ps-button ps-button-sm" onClick={() => change(item.param.name, item.value)}>
                  {item.param.name}에 {showParam(item.value)} 넣기
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {canCompare || repeated ? (
        <div className="mt-2 flex gap-1.5">
          {canCompare ? (
            <button type="button" className="ps-button ps-button-sm" onClick={() => onEdit(`${title}을(를) 다른 값으로 하나 더`, (current) => duplicateOption(current, step.key, slot.id, index))}>
              <Plus className="size-3.5" aria-hidden="true" /> 다른 값으로 하나 더 견주기
            </button>
          ) : null}
          {repeated ? (
            <button type="button" className="ps-button ps-button-sm" onClick={() => onEdit(`${title} 하나 빼기`, (current) => removeOption(current, step.key, slot.id, index))}>
              이것 빼기
            </button>
          ) : null}
        </div>
      ) : null}
    </Fold>
  );
}

function SlotPicker({ step, slot, recipe, methods, state, vocab, familyTitle, onEdit }: { step: RecipeStep; slot: RoadmapSlot; recipe: Recipe; methods: ReadonlyMap<string, MethodInfo>; state: FitnessState | undefined; vocab: Vocab; familyTitle: (id: string) => string; onEdit: RecipeEdit }) {
  const choice = step.choices[slot.id];
  const picked = choice?.options ?? [];
  const { min, max } = slotRange(slot);
  const available = methodsFor(slot, methods);
  const gone = picked.filter((option) => !available.some((method) => method.id === option.method));
  const many = slot.modes.some((mode) => mode !== 'single');
  const full = picked.length >= max && many;
  const range = min === max ? `${min}개` : min === 0 ? `${max}개까지` : `${min}~${max}개`;
  const label = (method: MethodInfo) => {
    const fit = fitnessOf(recipe, method, state);
    const why = fitnessReasons(fit, (group, key) => vocabLabel(vocab, group, key), familyTitle);
    return { fit, why };
  };
  return (
    <fieldset className="ps-recipe-slot" data-slot={`${step.key}.${slot.id}`}>
      <legend>
        {slot.title} <span className="ps-note">{range}</span>
      </legend>
      {slot.description ? <p className="ps-note">{slot.description}</p> : null}
      {available.length === 0 && gone.length === 0 ? <p className="ps-form-missing">고를 수 있는 방법이 없습니다. 이 슬롯이 받는 방법군에 방법을 먼저 만드세요.</p> : null}
      <div className="ps-slot-families mt-1">
        {available.map((method) => {
          const on = picked.some((option) => option.method === method.id);
          const { fit, why } = label(method);
          const blocked = !on && (fit.badge === 'unfit' || full);
          return (
            <label key={method.id} className="ps-check">
              <input type="checkbox" checked={on} disabled={blocked} onChange={() => onEdit(on ? `${method.title} 빼기` : `${method.title} 고르기`, (now) => toggleMethod(now, step.key, slot, method.id))} />
              <span>
                {method.title} <span className={`ps-fitness-${fit.badge}`}>{BADGE[fit.badge].mark} {BADGE[fit.badge].label}</span>
                {method.status === 'published' ? null : <span className="ps-mark">공개 전</span>}
                {why.length ? <span className="ps-note block">{why.join(' · ')}</span> : null}
              </span>
            </label>
          );
        })}
        {gone.map((option) => (
          <label key={option.method} className="ps-check">
            <input type="checkbox" checked onChange={() => onEdit(`${option.method} 빼기`, (now) => toggleMethod(now, step.key, slot, option.method))} />
            <span className="ps-form-missing">{methods.get(option.method)?.title ?? option.method} — 이 슬롯에서 고를 수 없음</span>
          </label>
        ))}
      </div>
      {picked.some((option) => methods.has(option.method) && methods.get(option.method)!.status !== 'published') ? <p className="ps-form-missing mt-1">공개 전 방법이 든 레시피는 아직 반영할 수 없습니다. 그 방법을 먼저 공개하거나 빼세요.</p> : null}
      {full && available.length > max ? <p className="ps-note mt-1">{max}개까지 고릅니다. 다른 것을 고르려면 하나를 빼세요.</p> : null}
      {choice && picked.length > 1 && slot.modes.length > 1 ? (
        <div role="group" aria-label={`${slot.title}의 고르는 방식`} className="ps-segment mt-2">
          {slot.modes
            .filter((mode) => mode !== 'single' || choice.mode === 'single')
            .concat(slot.modes.includes('single') && choice.mode !== 'single' ? ['single'] : [])
            .map((mode) => (
              <button key={mode} type="button" className="ps-segment-item" aria-pressed={choice.mode === mode} title={SLOT_MODE_LABEL[mode].hint} onClick={() => choice.mode !== mode && onEdit('고르는 방식 바꾸기', (now) => setMode(now, step.key, slot.id, mode))}>
                {mode === 'single' ? '첫째만 남기기' : SLOT_MODE_LABEL[mode].label}
              </button>
            ))}
        </div>
      ) : null}
      {picked.map((option, index) => (
        <OptionCard
          key={index}
          option={option}
          index={index}
          step={step}
          slot={slot}
          method={methods.get(option.method)}
          recipe={recipe}
          vocab={vocab}
          repeated={picked.filter((other) => other.method === option.method).length > 1}
          canRepeat={slot.modes.includes('variants') && picked.length < max && choice?.mode !== 'set'}
          onEdit={onEdit}
        />
      ))}
    </fieldset>
  );
}

type StepDialog = { readonly kind: 'note' | 'back' | 'remove'; readonly step: RecipeStep };

export function RecipeComposer({
  recipe: stored, file, tasks, methods, data, problems, guides, titleOf, familyTitle, editReason, onSave, onBack, onCreate, onDelete, onDisabled,
}: {
  recipe: Recipe;
  file: RoadmapFile;
  tasks: readonly RecipeTask[];
  methods: ReadonlyMap<string, MethodInfo>;
  data: TaxonomyWorkspace;
  problems: readonly RoadmapProblem[];
  guides: readonly { readonly id: string; readonly title: string }[];
  titleOf: (id: string) => string;
  familyTitle: (id: string) => string;
  editReason: string | null;
  onSave: RecipeSave;
  onBack: () => void;
  onCreate: (kind: RecipeDialogKind) => void;
  onDelete: () => void;
  onDisabled: (label: string, reason: string) => void;
}) {
  const { value: recipe, edit: onEdit } = usePendingEdits(stored, useDraftsArrived(data.bundleId, data.loadedStamp), applyRecipeChange, onSave);
  const [dialog, setDialog] = useState<StepDialog | null>(null);
  const vocab = data.vocab!;
  const place = new Map(tasks.map((task) => [task.id, task]));
  const states = fitnessStates(recipe, tasks, methods);
  const unfilled = new Set(unfilledSlots(recipe, tasks));
  const missing = missingTasks(recipe, tasks);
  const required = missing.filter((item) => !item.task.optional);
  // 이어진 같은 단계끼리 묶습니다. 되돌아가면 그 자리에 단계가 한 번 더 나옵니다.
  const groups: { readonly phase: string; readonly steps: RecipeStep[] }[] = [];
  for (const step of recipe.steps) {
    const phase = place.get(step.task)?.phase ?? '';
    if (groups.at(-1)?.phase === phase) groups.at(-1)!.steps.push(step);
    else groups.push({ phase, steps: [step] });
  }
  const taskTitle = (id: string) => place.get(id)?.title ?? id;
  const move = (step: RecipeStep, direction: -1 | 1) => {
    const problem = moveProblem(file, tasks, recipe, step.key, direction);
    if (problem) return onDisabled(`${taskTitle(step.task)} ${direction < 0 ? '위로' : '아래로'}`, problem);
    onEdit(`${taskTitle(step.task)} ${direction < 0 ? '위로' : '아래로'}`, (now) => moveStep(now, step.key, direction));
  };
  const stepRow = (step: RecipeStep): ReactNode => {
    const task = place.get(step.task);
    const again = recipe.steps.findIndex((item) => item.task === step.task) < recipe.steps.indexOf(step);
    const back = backTasks(file, tasks, recipe, step.key);
    return (
      <li key={step.key} data-step={step.key} className="ps-recipe-step">
        <div className="ps-recipe-step-head">
          <h4>
            {taskTitle(step.task)}
            {again ? <span className="ps-mark">다시</span> : null}
            {task?.slots.some((slot) => unfilled.has(`${step.key}.${slot.id}`)) ? <span className="ps-form-missing"> · 고를 것 있음</span> : null}
          </h4>
          <MoreMenu label="순서·메모" className="ps-button ps-button-sm">
            <button type="button" onClick={() => move(step, -1)}>위로</button>
            <button type="button" onClick={() => move(step, 1)}>아래로</button>
            <button type="button" onClick={() => (back.length ? setDialog({ kind: 'back', step }) : onDisabled('되돌아가 다시 하기', '여기서 되돌아가는 길이 로드맵에 없습니다.'))}>되돌아가 다시 하기…</button>
            <button type="button" onClick={() => setDialog({ kind: 'note', step })}>메모…</button>
            <button type="button" onClick={() => (task?.optional || again ? onEdit(`${taskTitle(step.task)} 빼기`, (now) => removeStep(now, tasks, step.key, '')) : setDialog({ kind: 'remove', step }))}>빼기{task?.optional || again ? '' : '…'}</button>
          </MoreMenu>
        </div>
        {step.note ? <p className="ps-note">메모: {step.note}</p> : null}
        {task?.slots.map((slot) => (
          <SlotPicker key={slot.id} step={step} slot={slot} recipe={recipe} methods={methods} state={states.get(`${step.key}.${slot.id}`)} vocab={vocab} familyTitle={familyTitle} onEdit={onEdit} />
        ))}
      </li>
    );
  };
  return (
    <div className="ps-screen-body" data-testid="recipe-composer">
      <div className="ps-screen-head">
        <button type="button" className="ps-button" onClick={onBack}>
          <ArrowLeft className="size-3.5" aria-hidden="true" /> 목록
        </button>
        <h2 className="ps-screen-title">{recipe.title}</h2>
        <RecipeState problems={problems} explain={(problem) => explainProblem(problem, recipe, tasks, methods, titleOf)} />
        <span className="flex-1" />
        <MoreMenu className="ps-button">
          <button type="button" disabled={Boolean(editReason)} onClick={() => onCreate({ kind: 'copy', recipe })}>복제…</button>
          <button type="button" disabled={Boolean(editReason)} onClick={onDelete}>지우기</button>
        </MoreMenu>
      </div>
      {editReason ? <p className="ps-readonly mt-2">{editReason}</p> : null}
      <fieldset className="ps-recipe" disabled={Boolean(editReason)}>
        <legend className="sr-only">{recipe.title}의 값</legend>
        <Fold id={`recipe-basics:${recipe.id}`} title="기본 정보와 데이터" note={`${profileNote(recipe, vocab)}${recipe.contexts.length ? ` · ${recipe.contexts.map((key) => vocabLabel(vocab, 'contexts', key)).join(', ')}` : ''}`}>
          <Basics key={recipe.id} recipe={recipe} vocab={vocab} guides={guides} onEdit={onEdit} />
        </Fold>
        <h3 className="ps-recipe-title">단계</h3>
        {groups.map((group) => {
          const slots = group.steps.flatMap((step) => place.get(step.task)?.slots ?? []).length;
          const waiting = group.steps.filter((step) => place.get(step.task)?.slots.some((slot) => unfilled.has(`${step.key}.${slot.id}`))).length;
          return (
            <Fold key={group.steps[0]!.key} id={`recipe-phase:${recipe.id}:${group.steps[0]!.key}`} title={titleOf(group.phase)} note={`작업 ${group.steps.length}개 · ${slots === 0 ? '고를 것 없음' : waiting ? `고를 것 ${waiting}` : '모두 고름'}`} defaultOpen={slots > 0}>
              <ol className="ps-recipe-steps">{group.steps.map(stepRow)}</ol>
            </Fold>
          );
        })}
        {missing.length ? (
          <Fold id={`recipe-missing:${recipe.id}`} title="뺀 작업" note={`${missing.length}개${required.some((item) => !item.reason) ? ' · 까닭을 적을 것 있음' : ''}`} defaultOpen={required.some((item) => !item.reason)}>
            <ul className="ps-recipe-steps">
              {missing.map(({ task, reason }) => (
                <li key={task.id} className="ps-recipe-step">
                  <div className="ps-recipe-step-head">
                    <h4>
                      {task.title} {task.optional ? <span className="ps-note">선택 작업</span> : null}
                    </h4>
                    <button type="button" className="ps-button ps-button-sm" onClick={() => onEdit(`${task.title} 넣기`, (now) => restoreTask(now, tasks, task.id))}>
                      넣기<span className="sr-only">: {task.title}</span>
                    </button>
                  </div>
                  {task.optional ? null : <TextField id={`omit-${task.id}`} label={`${task.title}을(를) 뺀 까닭`} code="omitted" value={reason ?? ''} onCommit={(text, field) => onEdit(`${task.title}을(를) 뺀 까닭`, (now) => setOmitReason(now, task.id, text), field)} />}
                </li>
              ))}
            </ul>
          </Fold>
        ) : null}
      </fieldset>
      {dialog ? (
        <StepDialogs
          key={`${dialog.kind}:${dialog.step.key}`}
          dialog={dialog}
          title={taskTitle(dialog.step.task)}
          back={dialog.kind === 'back' ? backTasks(file, tasks, recipe, dialog.step.key) : []}
          titleOf={titleOf}
          onCancel={() => setDialog(null)}
          onConfirm={(value) => {
            setDialog(null);
            const { step, kind } = dialog;
            if (kind === 'note') onEdit(`${taskTitle(step.task)}의 메모`, (now) => setNote(now, step.key, value));
            else if (kind === 'remove') onEdit(`${taskTitle(step.task)} 빼기`, (now) => removeStep(now, tasks, step.key, value));
            else onEdit(`${taskTitle(value)} 다시 하기`, (now) => addBack(now, step.key, value));
          }}
        />
      ) : null}
    </div>
  );
}

function StepDialogs({ dialog, title, back, titleOf, onConfirm, onCancel }: { dialog: StepDialog; title: string; back: readonly RecipeTask[]; titleOf: (id: string) => string; onConfirm: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(dialog.kind === 'note' ? (dialog.step.note ?? '') : dialog.kind === 'back' ? (back[0]?.id ?? '') : '');
  if (dialog.kind === 'back')
    return (
      <FormDialog open title="되돌아가 다시 하기" confirmLabel="다시 하기 넣기" testId="recipe-step-dialog" onConfirm={() => onConfirm(value)} onCancel={onCancel}>
        <p>"{title}" 다음에 한 번 더 할 작업입니다. 로드맵에 되돌아가는 길이 있는 작업만 보입니다.</p>
        <label className="grid gap-1">
          <span>다시 할 작업</span>
          <select className="input" value={value} onChange={(event) => setValue(event.target.value)}>
            {back.map((task) => (
              <option key={task.id} value={task.id}>
                {titleOf(task.phase)} › {task.title}
              </option>
            ))}
          </select>
        </label>
      </FormDialog>
    );
  const remove = dialog.kind === 'remove';
  return (
    <FormDialog open title={remove ? `"${title}"을(를) 뺄까요?` : `${title}의 메모`} confirmLabel={remove ? '빼기' : '저장'} disabledReason={remove && !value.trim() ? '필수 작업이라 까닭을 적습니다.' : null} testId="recipe-step-dialog" onConfirm={() => onConfirm(value)} onCancel={onCancel}>
      <label className="grid gap-1">
        <span>{remove ? '뺀 까닭 — 작업자에게 보입니다. 예: 예시 데이터가 이미 정제되어 있음' : '이 단계에서 할 일이나 주의할 점'}</span>
        <textarea className="input" rows={3} value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
    </FormDialog>
  );
}
