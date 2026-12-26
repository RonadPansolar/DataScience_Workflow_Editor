import { ArrowDown, ArrowUp, BookOpen, CircleAlert, CircleCheck, Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { CONTEXT_FITS, methodFields, methodParamSchema, PARAM_TYPES, type MethodParam, type ParamValue, type Vocab } from '@dsl/schema/extension';
import { FITNESS_LABEL, initialConditions, methodFitness, type FitnessMethod } from '@dsl/validate/fitness';
import { FormDialog } from '../../components/FormDialog.tsx';
import { useEditLock } from '../../app/edit-lock.ts';
import type { StructurePatch, TaxonomyWorkspace } from '../../app/taxonomy-actions.ts';
import { STATUS_LABEL } from '../../core/kb/summary.ts';
import { publishGapsOf } from '../../core/roadmap/extension.ts';
import type { RoadmapFile } from '../../core/roadmap/schema.ts';
import { ancestry, descendants, EXAMPLE_PROFILES, fieldsForRole, METHOD_FIELDS, methodPlaceProblem, publishChecklist, siblingsOf, slotsAccepting, vocabLabel, type MethodField, type TaxonomyNode } from '../../core/roadmap/taxonomy.ts';
import { Fold, useHint } from '../shared/Fold.tsx';
import { TextField } from './PropsEditor.tsx';

// 오른쪽 패널의 방법 속성 폼(정책안 8.3, 15.11). 칸은 방법 스키마(@dsl/schema의 methodFields)의 속성마다 하나씩이고,
// 역할이 쓰지 않는 속성은 숨깁니다. 어휘 값은 고르기만 합니다. 제목·설명·상태·출처와 본문은 데이터베이스 편집기가 맡습니다(2.2).

export type StructureEdit = (label: string, patch: StructurePatch, group?: string) => void;

/** 누른 값이 저장을 기다리지 않고 바로 보이게, 저장 중인 고침을 페이지의 값 위에 얹습니다. */
function useStructure(node: TaxonomyNode, save: TaxonomyFormProps['onEdit']): { values: Data; onEdit: StructureEdit } {
  const [pending, setPending] = useState<readonly { readonly patch: StructurePatch; readonly done: boolean }[]>([]);
  const [seen, setSeen] = useState(node.page);
  if (seen !== node.page) {
    setSeen(node.page);
    setPending((now) => now.filter((item) => !item.done));
  }
  const values = pending.reduce<Data>((data, item) => ({ ...data, ...item.patch(data) }), node.page.data ?? {});
  const onEdit: StructureEdit = (label, patch, group) => {
    setPending((now) => [...now, { patch, done: false }]);
    void save(label, patch, group).then((saved) => setPending((now) => (saved ? now.map((item) => (item.patch === patch ? { ...item, done: true } : item)) : now.filter((item) => item.patch !== patch))));
  };
  return { values, onEdit };
}

const FIT_LABEL: Record<(typeof CONTEXT_FITS)[number], string> = { prefer: '권함', caution: '주의', avoid: '피함' };
const TYPE_LABEL: Record<(typeof PARAM_TYPES)[number], string> = { int: '정수', float: '실수', bool: '참·거짓', str: '글자', enum: '선택지' };

type Data = Readonly<Record<string, unknown>>;

const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
const params = (value: unknown): MethodParam[] => (Array.isArray(value) ? value.filter((item): item is MethodParam => Boolean(item) && typeof item === 'object') : []);

/** 어휘 순서대로 켜고 끕니다. */
export function toggled(values: readonly { readonly key: string }[], now: readonly string[], key: string, on: boolean): string[] {
  const next = new Set(now);
  if (on) next.add(key);
  else next.delete(key);
  return [...values.map((value) => value.key).filter((item) => next.has(item)), ...[...next].filter((item) => !values.some((value) => value.key === item))];
}

export function Group({ label, code, required, missing, hint, children }: { label: string; code: string; required?: boolean; missing?: boolean; hint?: ReactNode; children: ReactNode }) {
  const id = useId();
  const help = useHint(label, `${id}-hint`, hint);
  // 채운 칸에는 표시가 없고, 꼭 채워야 하는데 빈 칸만 알립니다(화면 규칙 2: 예외만 표시).
  return (
    <fieldset className="ps-form-group" data-field={code} aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined}>
      <legend>
        <span id={`${id}-label`}>
          {label} <code>{code}</code>
          {required && missing ? <span className="ps-form-missing"> · 비어 있음</span> : null}
        </span>
        {help.button}
      </legend>
      {help.text}
      {children}
    </fieldset>
  );
}

export function VocabChecks({ vocab, group, value, onToggle }: { vocab: Vocab; group: keyof Vocab; value: readonly string[]; onToggle: (key: string, on: boolean) => void }) {
  return (
    <div className="ps-form-checks">
      {vocab[group]
        .filter((item) => !item.deprecated || value.includes(item.key))
        .map((item) => (
          <label key={item.key} className="ps-check" title={item.description}>
            <input type="checkbox" checked={value.includes(item.key)} onChange={(event) => onToggle(item.key, event.target.checked)} />
            {item.label}
            {item.deprecated ? '(폐기)' : ''}
          </label>
        ))}
    </div>
  );
}

/** "null", 숫자, 참·거짓을 알아보고, 따옴표로 감싸면 글자로 봅니다. */
export function parseValue(text: string): ParamValue | undefined {
  const value = text.trim();
  if (value === '') return undefined;
  const quoted = /^(["'])(.*)\1$/.exec(value);
  if (quoted) return quoted[2]!;
  if (value === 'null') return null;
  if (value === 'true' || value === 'false') return value === 'true';
  return Number.isFinite(Number(value)) ? Number(value) : value;
}

export function showValue(value: ParamValue | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'string' && typeof parseValue(value) !== 'string') return `"${value}"`;
  return String(value);
}

interface ParamText {
  readonly name: string;
  readonly label: string;
  readonly type: MethodParam['type'];
  readonly default: string;
  readonly min: string;
  readonly max: string;
  readonly options: string;
  readonly advice: readonly { readonly context: string; readonly value: string; readonly reason: string }[];
}

function toText(param: MethodParam | null): ParamText {
  return {
    name: param?.name ?? '',
    label: param?.label ?? '',
    type: param?.type ?? 'float',
    default: showValue(param?.default),
    min: param?.range && param.range[0] !== null ? String(param.range[0]) : '',
    max: param?.range && param.range[1] !== null ? String(param.range[1]) : '',
    options: (param?.options ?? []).map(showValue).join(', '),
    advice: Object.entries(param?.advice ?? {}).map(([context, item]) => ({ context, value: showValue(item.value), reason: item.reason })),
  };
}

/** 창의 글자를 params 한 항목으로. 비운 칸은 적지 않습니다. */
export function fromText(text: ParamText): Record<string, unknown> {
  const numeric = text.type === 'int' || text.type === 'float';
  const bound = (value: string) => (value.trim() === '' ? null : Number(value));
  const value = text.type === 'str' && text.default.trim() !== '' && text.default.trim() !== 'null' ? text.default.trim().replace(/^(["'])(.*)\1$/, '$2') : parseValue(text.default);
  const options = text.options.split(',').map(parseValue).filter((item) => item !== undefined);
  const advice = text.advice.filter((item) => item.context);
  return {
    name: text.name.trim(),
    ...(text.label.trim() ? { label: text.label.trim() } : {}),
    type: text.type,
    ...(value === undefined ? {} : { default: value }),
    ...(numeric && (text.min.trim() || text.max.trim()) ? { range: [bound(text.min), bound(text.max)] } : {}),
    ...(!numeric && options.length ? { options } : {}),
    ...(advice.length ? { advice: Object.fromEntries(advice.map((item) => [item.context, { ...(parseValue(item.value) === undefined ? {} : { value: parseValue(item.value) }), reason: item.reason.trim() }])) } : {}),
  };
}

function ParamDialog({ param, taken, vocab, onSave, onClose }: { param: MethodParam | null; taken: readonly string[]; vocab: Vocab; onSave: (param: MethodParam) => void; onClose: () => void }) {
  const [text, setText] = useState(() => toText(param));
  const set = (patch: Partial<ParamText>) => setText((now) => ({ ...now, ...patch }));
  const setAdvice = (index: number, patch: Partial<ParamText['advice'][number]>) => set({ advice: text.advice.map((item, at) => (at === index ? { ...item, ...patch } : item)) });
  const parsed = methodParamSchema.safeParse(fromText(text));
  const contexts = text.advice.map((item) => item.context).filter(Boolean);
  const reason = !text.name.trim()
    ? '이름을 적으세요.'
    : taken.includes(text.name.trim())
      ? `파라미터 ${text.name.trim()}가 이미 있습니다.`
      : new Set(contexts).size !== contexts.length
        ? '맥락 하나에는 조언을 하나만 적습니다.'
        : text.advice.some((item) => item.context && !item.reason.trim())
          ? '조언마다 까닭을 적으세요.'
          : parsed.success
            ? null
            : parsed.error.issues[0]!.message;
  const numeric = text.type === 'int' || text.type === 'float';
  const field = (label: string, control: ReactNode, wide = false) => (
    <label className={`grid gap-1${wide ? ' sm:col-span-2' : ''}`}>
      <span>{label}</span>
      {control}
    </label>
  );
  return (
    <FormDialog open wide title={param ? `파라미터 고치기 — ${param.name}` : '파라미터 더하기'} confirmLabel={param ? '고치기' : '더하기'} disabledReason={reason} testId="param-dialog" onConfirm={() => parsed.success && onSave(parsed.data)} onCancel={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        {field('이름 name (코드에서 쓰는 이름)', <input className="input" value={text.name} onChange={(event) => set({ name: event.target.value })} />)}
        {field('보이는 이름 label', <input className="input" value={text.label} onChange={(event) => set({ label: event.target.value })} />)}
        {field(
          '형식 type',
          <select className="input" value={text.type} onChange={(event) => set({ type: event.target.value as ParamText['type'] })}>
            {PARAM_TYPES.map((type) => (
              <option key={type} value={type}>
                {TYPE_LABEL[type]}({type})
              </option>
            ))}
          </select>,
        )}
        {field('기본값 default (정하지 않음이 기본이면 null)', <input className="input" value={text.default} onChange={(event) => set({ default: event.target.value })} />)}
        {numeric ? (
          <>
            {field('가장 작은 값 (없으면 비움)', <input className="input" inputMode="decimal" value={text.min} onChange={(event) => set({ min: event.target.value })} />)}
            {field('가장 큰 값 (없으면 비움)', <input className="input" inputMode="decimal" value={text.max} onChange={(event) => set({ max: event.target.value })} />)}
          </>
        ) : text.type === 'bool' ? null : (
          field('선택지 options (쉼표로 나눔)', <input className="input" value={text.options} placeholder="예: null, balanced" onChange={(event) => set({ options: event.target.value })} />, true)
        )}
      </div>
      <div className="grid gap-2">
        <p className="font-medium">맥락별 조언 advice</p>
        {text.advice.map((item, index) => (
          <div key={index} className="grid items-end gap-2 sm:grid-cols-[1fr_6rem_2fr_auto]">
            {field(
              '맥락',
              <select className="input" value={item.context} onChange={(event) => setAdvice(index, { context: event.target.value })}>
                <option value="">고르기</option>
                {vocab.contexts.map((value) => (
                  <option key={value.key} value={value.key}>
                    {value.label}
                  </option>
                ))}
              </select>,
            )}
            {field('권하는 값', <input className="input" value={item.value} onChange={(event) => setAdvice(index, { value: event.target.value })} />)}
            {field('까닭', <input className="input" value={item.reason} onChange={(event) => setAdvice(index, { reason: event.target.value })} />)}
            <button type="button" className="btn btn-secondary" aria-label={`조언 ${index + 1} 지우기`} onClick={() => set({ advice: text.advice.filter((_, at) => at !== index) })}>
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-secondary justify-self-start" onClick={() => set({ advice: [...text.advice, { context: '', value: '', reason: '' }] })}>
          <Plus className="size-4" aria-hidden="true" /> 조언 더하기
        </button>
      </div>
    </FormDialog>
  );
}

function bounds(param: MethodParam): string {
  if (param.options) return param.options.map(showValue).join(', ');
  if (param.range) return `${param.range[0] ?? '끝없음'} ~ ${param.range[1] ?? '끝없음'}`;
  return '–';
}

function FitnessPreview({ data, vocab, profiles, familyTitle }: { data: Data; vocab: Vocab; profiles: TaxonomyWorkspace['profiles']; familyTitle: (id: string) => string }) {
  const all = [...EXAMPLE_PROFILES, ...profiles];
  const [picked, setPicked] = useState(all[0]!.id);
  const id = useId();
  const profile = all.find((item) => item.id === picked) ?? all[0]!;
  const method: FitnessMethod = {
    role: typeof data.role === 'string' ? data.role : undefined,
    target: Array.isArray(data.target) ? list(data.target) : undefined,
    features: data.features ? { native: list(record(data.features).native), with_prep: record(record(data.features).with_prep) as Record<string, string> } : undefined,
    requires: list(data.requires),
  };
  const result = methodFitness(method, profile, { satisfied: initialConditions(profile), families: new Set() });
  const name = (group: keyof Vocab) => (key: string) => vocabLabel(vocab, group, key);
  const why = [
    ...(result.target ? [`목표 변수 종류 "${vocabLabel(vocab, 'target_kinds', result.target)}"을(를) 받지 않습니다.`] : []),
    ...(result.unsupported.length ? [`받지 않는 변수 유형: ${result.unsupported.map(name('var_types')).join(', ')}`] : []),
    ...Object.entries(result.prep).map(([type, family]) => `${vocabLabel(vocab, 'var_types', type)} 변수는 먼저 전처리합니다(방법군 "${familyTitle(family)}").`),
    ...(result.missing.length ? [`아직 충족되지 않은 조건: ${result.missing.map(name('data_conditions')).join(', ')}`] : []),
  ];
  return (
    <div className="ps-field" data-testid="fitness-preview">
      <label htmlFor={id}>예시 데이터</label>
      <select id={id} className="ps-input" value={profile.id} onChange={(event) => setPicked(event.target.value)}>
        {all.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
          </option>
        ))}
      </select>
      <p className={`ps-fitness ps-fitness-${result.badge}`} role="status">
        {result.badge === 'fit' ? '✓' : result.badge === 'prep' ? '△' : '✗'} {FITNESS_LABEL[result.badge]}
      </p>
      {why.length ? (
        <ul className="ps-list">
          {why.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Head({ node, onOpenBody }: { node: TaxonomyNode; onOpenBody: () => void }) {
  return (
    <>
      <p className="ps-props-kind">
        {node.kind === 'family' ? '방법군' : '방법'} · {STATUS_LABEL[node.status as keyof typeof STATUS_LABEL] ?? node.status} · <code>{node.id}</code>
      </p>
      <h3 className="ps-props-title">{node.title}</h3>
      <button type="button" className="ps-button mb-3" title="데이터베이스 편집기에서 엽니다." onClick={onOpenBody}>
        <BookOpen className="size-3.5" aria-hidden="true" /> 제목·상태·본문 고치기
      </button>
    </>
  );
}

/** 속성 폼의 묶음: 첫 묶음만 펴 두고, 나머지는 빈 필수 칸 수만 보입니다. */
const FORM_SECTIONS: readonly { readonly id: string; readonly title: string; readonly fields: readonly MethodField[] }[] = [
  { id: 'basics', title: '쓰임', fields: ['role', 'problem', 'direction', 'range'] },
  { id: 'data', title: '받는 데이터와 조건', fields: ['target', 'features', 'requires', 'ensures', 'fit'] },
  { id: 'params', title: '파라미터', fields: ['params', 'params_note'] },
  { id: 'advice', title: '맥락과 실행', fields: ['contexts', 'impl'] },
];

export interface TaxonomyFormProps {
  readonly node: TaxonomyNode;
  readonly data: TaxonomyWorkspace;
  readonly roadmap: RoadmapFile | null;
  /** 초안 key(탭 잠금). 편집 묶음이 없으면 null */
  readonly lockKey: string | null;
  readonly editReason: string | null;
  /** 저장하고, 저장했으면 true */
  readonly onEdit: (label: string, patch: StructurePatch, group?: string) => Promise<boolean>;
  readonly onOpenBody: () => void;
  readonly onStep: (direction: -1 | 1) => void;
  readonly onPick: (id: string) => void;
}

export function TaxonomyForm(props: TaxonomyFormProps) {
  return props.node.kind === 'family' ? <FamilyForm {...props} /> : <MethodForm {...props} />;
}

function ReadOnlyNote({ reason }: { reason: string }) {
  return (
    <p className="ps-readonly mt-3">
      <Lock className="size-3.5 shrink-0" aria-hidden="true" /> {reason}
    </p>
  );
}

function FamilyForm({ node, data, roadmap, editReason, onOpenBody, onStep, onPick }: TaxonomyFormProps) {
  const siblings = siblingsOf(data.taxonomy, node);
  const at = siblings.findIndex((item) => item.id === node.id);
  const inside = descendants(node).filter((item) => item.kind === 'method');
  const slots = slotsAccepting(roadmap, ancestry(data.taxonomy, node.id));
  return (
    <div className="ps-props" data-testid="family-form">
      <Head node={node} onOpenBody={onOpenBody} />
      {editReason ? <ReadOnlyNote reason={editReason} /> : null}
      <h4 className="ps-subhead">차례</h4>
      <div className="flex items-center gap-2">
        <span>
          {siblings.length}개 가운데 {at + 1}번째
        </span>
        <button type="button" className="ps-button" disabled={Boolean(editReason) || at <= 0} onClick={() => onStep(-1)}>
          <ArrowUp className="size-3.5" aria-hidden="true" /> 위로
        </button>
        <button type="button" className="ps-button" disabled={Boolean(editReason) || at >= siblings.length - 1} onClick={() => onStep(1)}>
          <ArrowDown className="size-3.5" aria-hidden="true" /> 아래로
        </button>
      </div>
      <h4 className="ps-subhead">든 방법 {inside.length}개</h4>
      {inside.length ? (
        <ul className="ps-list">
          {inside.map((item) => (
            <li key={item.id}>
              <button type="button" className="ps-link" onClick={() => onPick(item.id)}>
                {item.title}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ps-empty">아직 방법이 없습니다. 공개 방법이 생길 때까지 라이브러리 목록에서는 숨겨집니다(M-9).</p>
      )}
      <h4 className="ps-subhead">받는 슬롯</h4>
      {slots.length ? (
        <ul className="ps-list">
          {slots.map((slot) => (
            <li key={slot.id}>
              {slot.title} <code>{slot.id}</code> · 역할 {vocabLabel(data.vocab, 'roles', slot.role)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ps-empty">이 방법군을 받는 작업 슬롯이 아직 없습니다. 캔버스에서 작업을 고르고 오른쪽 "슬롯" 탭에서 만듭니다.</p>
      )}
    </div>
  );
}

function MethodForm({ node, data, roadmap, lockKey, editReason, onEdit: save, onOpenBody }: TaxonomyFormProps) {
  const base = useId();
  const lock = useEditLock(lockKey ?? node.page.path, lockKey !== null, () => undefined);
  const [param, setParam] = useState<{ readonly index: number | null } | null>(null);
  const vocab = data.vocab;
  const { values, onEdit } = useStructure(node, save);
  const role = typeof values.role === 'string' ? values.role : null;
  if (!vocab) return <p className="ps-empty">통제 어휘(content/roadmap/vocab.json)를 읽지 못해 속성 폼을 열 수 없습니다. 문제 목록의 K-1을 보세요.</p>;
  const uses = fieldsForRole(role);
  const locked = lock.state === 'other';
  const reason = editReason ?? (locked ? '다른 탭에서 이 방법의 본문이나 속성을 고치고 있습니다.' : null);
  const missing = (field: MethodField) => values[field] === undefined;
  const set = (label: string, field: MethodField, value: unknown) => onEdit(label, () => ({ [field]: value }));
  const families = [...data.taxonomy.byId.values()].filter((item) => item.kind === 'family');
  const native = list(record(values.features).native);
  const prep = record(record(values.features).with_prep);
  const checks = publishChecklist(publishGapsOf(node.page, vocab, data.templates));
  const items = params(values.params);
  const saveParams = (label: string, change: (now: MethodParam[]) => MethodParam[]) =>
    onEdit(label, (now) => {
      const next = change(params(now.params));
      return { params: next.length ? next : undefined };
    });
  const move = (index: number, direction: -1 | 1) =>
    saveParams('파라미터 차례', (now) => {
      const next = [...now];
      const [item] = next.splice(index, 1);
      next.splice(index + direction, 0, item!);
      return next;
    });

  const controls: Record<MethodField, () => ReactNode> = {
    role: () => (
      <select
        id={`${base}-role`}
        aria-label="역할"
        className="ps-input"
        value={role ?? ''}
        onChange={(event) => set('역할 고치기', 'role', event.target.value)}
      >
        {role && vocab.roles.some((item) => item.key === role) ? null : <option value={role ?? ''}>{role ?? '고르기'}</option>}
        {vocab.roles.map((item) => {
          const problem = methodPlaceProblem(data.taxonomy, roadmap, node.parent, item.key);
          return (
            <option key={item.key} value={item.key} disabled={problem !== null && item.key !== role} title={problem ?? item.description}>
              {item.label}
            </option>
          );
        })}
      </select>
    ),
    problem: () => (
      <select aria-label="문제 유형" className="ps-input" value={String(values.problem ?? '')} onChange={(event) => set('문제 유형 고치기', 'problem', event.target.value || undefined)}>
        <option value="">비어 있음</option>
        {vocab.problems.map((item) => (
          <option key={item.key} value={item.key}>
            {item.label}
          </option>
        ))}
      </select>
    ),
    target: () => (
      <VocabChecks
        vocab={vocab}
        group="target_kinds"
        value={list(values.target)}
        onToggle={(key, on) =>
          onEdit('목표 변수 종류 고치기', (now) => {
            const next = toggled(vocab.target_kinds, list(now.target), key, on);
            return { target: next.length ? next : undefined };
          })
        }
      />
    ),
    features: () => (
      <div className="ps-form-rows">
        {vocab.var_types.map((item) => {
          const value = native.includes(item.key) ? 'native' : typeof prep[item.key] === 'string' ? `prep:${String(prep[item.key])}` : '';
          return (
            <label key={item.key} title={item.description}>
              <span>{item.label}</span>
              <select
                className="ps-input"
                value={value}
                onChange={(event) =>
                  onEdit('받는 변수 유형 고치기', (now) => {
                    const features = record(now.features);
                    const nextNative = toggled(vocab.var_types, list(features.native), item.key, event.target.value === 'native');
                    const nextPrep = without(record(features.with_prep), item.key);
                    if (event.target.value.startsWith('prep:')) nextPrep[item.key] = event.target.value.slice(5);
                    if (nextNative.length === 0 && Object.keys(nextPrep).length === 0) return { features: undefined };
                    return { features: { native: nextNative, ...(Object.keys(nextPrep).length ? { with_prep: nextPrep } : {}) } };
                  })
                }
              >
                <option value="">받지 않음</option>
                <option value="native">그대로 받음</option>
                {families.map((family) => (
                  <option key={family.id} value={`prep:${family.id}`}>
                    전처리 뒤: {family.title}
                  </option>
                ))}
                {value.startsWith('prep:') && !families.some((family) => `prep:${family.id}` === value) ? <option value={value}>전처리 뒤: {value.slice(5)}(없는 방법군)</option> : null}
              </select>
            </label>
          );
        })}
      </div>
    ),
    requires: () => (
      <>
        <VocabChecks vocab={vocab} group="data_conditions" value={list(values.requires)} onToggle={(key, on) => onEdit('필요한 조건 고치기', (now) => ({ requires: toggled(vocab.data_conditions, list(now.requires), key, on) }))} />
        <label className="ps-check">
          <input type="checkbox" checked={Array.isArray(values.requires) && values.requires.length === 0} onChange={(event) => set('필요한 조건 고치기', 'requires', event.target.checked ? [] : undefined)} />
          필요한 조건 없음
        </label>
      </>
    ),
    ensures: () => (
      <VocabChecks
        vocab={vocab}
        group="data_conditions"
        value={list(values.ensures)}
        onToggle={(key, on) =>
          onEdit('만드는 조건 고치기', (now) => {
            const next = toggled(vocab.data_conditions, list(now.ensures), key, on);
            return { ensures: next.length ? next : undefined };
          })
        }
      />
    ),
    fit: () => (
      <select aria-label="데이터에서 값을 배움" className="ps-input" value={values.fit === undefined ? '' : String(values.fit)} onChange={(event) => set('학습 여부 고치기', 'fit', event.target.value === '' ? undefined : event.target.value === 'true')}>
        <option value="">비어 있음</option>
        <option value="true">예: 학습 데이터에서 값을 배움</option>
        <option value="false">아니오: 정해진 규칙만 씀</option>
      </select>
    ),
    params: () => (
      <>
        {items.length ? (
          <div className="ps-form-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">이름</th>
                  <th scope="col">기본값</th>
                  <th scope="col">범위·선택지</th>
                  <th scope="col">조언</th>
                  <th scope="col">
                    <span className="sr-only">고치기</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, index) => (
                  <tr key={index}>
                    <th scope="row">
                      <code>{item.name}</code>
                      {item.label ? <span className="ps-note block">{item.label}</span> : null}
                    </th>
                    <td>{showValue(item.default) || '–'}</td>
                    <td>{bounds(item)}</td>
                    <td>{Object.keys(item.advice ?? {}).length}</td>
                    <td className="ps-form-row-tools">
                      <button type="button" className="ps-tax-icon" aria-label={`${item.name} 위로`} disabled={index === 0} onClick={() => move(index, -1)}>
                        <ArrowUp className="size-3.5" aria-hidden="true" />
                      </button>
                      <button type="button" className="ps-tax-icon" aria-label={`${item.name} 고치기`} onClick={() => setParam({ index })}>
                        <Pencil className="size-3.5" aria-hidden="true" />
                      </button>
                      <button type="button" className="ps-tax-icon" aria-label={`${item.name} 지우기`} onClick={() => saveParams('파라미터 지우기', (now) => now.filter((_, at) => at !== index))}>
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <button type="button" className="ps-button" onClick={() => setParam({ index: null })}>
          <Plus className="size-3.5" aria-hidden="true" /> 파라미터 더하기
        </button>
      </>
    ),
    params_note: () => (
      <TextField id={`${base}-note`} label="까닭" code="params_note" value={String(values.params_note ?? '')} onCommit={(value, group) => onEdit('파라미터 까닭 고치기', () => ({ params_note: value.trim() || undefined }), group)} />
    ),
    contexts: () => (
      <div className="ps-form-rows">
        {vocab.contexts.map((item) => (
          <label key={item.key} title={item.description}>
            <span>{item.label}</span>
            <select
              className="ps-input"
              value={String(record(values.contexts)[item.key] ?? '')}
              onChange={(event) =>
                onEdit('맥락별 적합도 고치기', (now) => {
                  const next = without(record(now.contexts), item.key);
                  if (event.target.value) next[item.key] = event.target.value;
                  return { contexts: Object.keys(next).length ? next : undefined };
                })
              }
            >
              <option value="">–</option>
              {CONTEXT_FITS.map((fit) => (
                <option key={fit} value={fit}>
                  {FIT_LABEL[fit]}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    ),
    impl: () => <ImplField id={`${base}-impl`} value={String(record(values.impl).python ?? '')} onEdit={onEdit} />,
    direction: () => (
      <select aria-label="좋은 방향" className="ps-input" value={String(values.direction ?? '')} onChange={(event) => set('좋은 방향 고치기', 'direction', event.target.value || undefined)}>
        <option value="">비어 있음</option>
        <option value="higher">높을수록 좋음</option>
        <option value="lower">낮을수록 좋음</option>
      </select>
    ),
    range: () => <RangeField id={`${base}-range`} value={values.range} onEdit={onEdit} />,
  };
  const labels: Record<MethodField, { label: string; hint?: string }> = {
    role: { label: '역할', hint: '받는 슬롯이 정한 역할과 달라지는 것은 고를 수 없습니다(S-3).' },
    problem: { label: '문제 유형' },
    target: { label: '받는 목표 변수 종류' },
    features: { label: '받는 설명 변수 유형' },
    requires: { label: '필요한 데이터 조건' },
    ensures: { label: '거치면 충족되는 조건' },
    fit: { label: '데이터에서 값을 배움', hint: '배우는 방법은 데이터를 나눈 뒤 학습용에서만 맞춥니다(누수 방지).' },
    params: { label: '주요 파라미터' },
    params_note: { label: '파라미터가 3개보다 적은 까닭' },
    contexts: { label: '맥락별 적합도' },
    impl: { label: '실행 구현' },
    direction: { label: '좋은 방향' },
    range: { label: '값의 범위' },
  };
  const shown = METHOD_FIELDS.filter((field) => uses[field] !== 'unused' && (field !== 'params_note' || items.length < 3 || !missing('params_note')));
  const leftover = METHOD_FIELDS.filter((field) => uses[field] === 'unused' && !missing(field));
  return (
    <div className="ps-props" data-testid="method-form">
      <Head node={node} onOpenBody={onOpenBody} />
      {reason ? <ReadOnlyNote reason={reason} /> : null}
      {locked ? (
        <button type="button" className="ps-button" onClick={lock.takeOver}>
          여기서 편집
        </button>
      ) : null}
      <fieldset className="ps-form" disabled={Boolean(reason)}>
        <legend className="sr-only">{node.title}의 구조 속성</legend>
        {FORM_SECTIONS.map((section, index) => {
          const fields = section.fields.filter((field) => shown.includes(field));
          if (fields.length === 0) return null;
          const empty = fields.filter((field) => uses[field] === 'required' && missing(field)).length;
          return (
            <Fold key={section.id} id={`method-${section.id}`} title={section.title} defaultOpen={index === 0} note={empty ? <span className="ps-form-missing">빈 필수 칸 {empty}</span> : null}>
              {fields.map((field) => (
                <Group key={field} label={labels[field].label} code={field} required={uses[field] === 'required'} missing={missing(field)} hint={labels[field].hint}>
                  {controls[field]()}
                </Group>
              ))}
            </Fold>
          );
        })}
        {leftover.length ? (
          <div className="ps-readonly">
            <span>
              이 역할에는 쓰지 않는 속성이 남아 있습니다: {leftover.map((field) => labels[field].label).join(', ')}
              <button type="button" className="ps-button ps-button-sm ml-2" onClick={() => onEdit('쓰지 않는 속성 지우기', () => Object.fromEntries(leftover.map((field) => [field, undefined])))}>
                지우기
              </button>
            </span>
          </div>
        ) : null}
      </fieldset>
      <Fold id="method-fitness" title="적합성 미리보기">
        <FitnessPreview data={values} vocab={vocab} profiles={data.profiles} familyTitle={(id) => data.taxonomy.byId.get(id)?.title ?? id} />
      </Fold>
      <Fold id="method-checklist" title="공개 기준 점검표" note={`${checks.length}가지 가운데 ${checks.filter((item) => item.gaps.length === 0).length}가지 채움`}>
      <p className="ps-field-hint">모두 채우면 데이터베이스 편집기에서 상태를 "공개"로 바꿀 수 있습니다.</p>
      <ul className="ps-checklist" data-testid="publish-checklist">
        {checks.map((item) => (
          <li key={item.label}>
            {item.gaps.length === 0 ? <CircleCheck className="size-4 shrink-0 ps-ok" aria-label="채움" /> : <CircleAlert className="size-4 shrink-0 ps-warn" aria-label="빠짐" />}
            <span>
              {item.label}
              {item.gaps.length ? (
                <span className="ps-note block">
                  {item.gaps.join(', ')}
                  {item.where === 'page' ? ' — 본문에서' : ''}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      </Fold>
      {param ? (
        <ParamDialog
          param={param.index === null ? null : (items[param.index] ?? null)}
          taken={items.filter((_, index) => index !== param.index).map((item) => item.name)}
          vocab={vocab}
          onClose={() => setParam(null)}
          onSave={(next) => {
            const index = param.index;
            setParam(null);
            saveParams(index === null ? '파라미터 더하기' : '파라미터 고치기', (now) => (index === null ? [...now, next] : now.map((item, at) => (at === index ? next : item))));
          }}
        />
      ) : null}
    </div>
  );
}

function ImplField({ id, value, onEdit }: { id: string; value: string; onEdit: StructureEdit }) {
  const [wrong, setWrong] = useState<string | null>(null);
  return (
    <>
      <TextField
        id={id}
        label="파이썬 경로"
        code="python"
        value={value}
        hint="예: sklearn.linear_model.LogisticRegression. 적으면 '실행 가능'이 되고, 공개할 때 노트북 셀이 필요합니다."
        onCommit={(text, group) => {
          const python = text.trim();
          const parsed = methodFields.impl.safeParse(python ? { python } : undefined);
          setWrong(parsed.success ? null : parsed.error.issues[0]!.message);
          if (parsed.success) onEdit('실행 구현 고치기', () => ({ impl: python ? { python } : undefined }), group);
        }}
      />
      {wrong ? (
        <p className="ps-form-missing" role="alert">
          {wrong}. 저장하지 않았습니다.
        </p>
      ) : null}
    </>
  );
}

function RangeField({ id, value, onEdit }: { id: string; value: unknown; onEdit: StructureEdit }) {
  const [wrong, setWrong] = useState<string | null>(null);
  const now = Array.isArray(value) ? (value as (number | null)[]) : null;
  const commit = (index: 0 | 1) => (text: string, group: string) => {
    const next = text.trim() === '' ? null : Number(text);
    const range = [now?.[0] ?? null, now?.[1] ?? null];
    range[index] = next;
    const parsed = methodFields.range.safeParse(range);
    setWrong(parsed.success ? null : Number.isNaN(next) ? '숫자로 적습니다' : parsed.error.issues[0]!.message);
    if (parsed.success) onEdit('값의 범위 고치기', () => ({ range: range[0] === null && range[1] === null ? undefined : range }), group);
  };
  return (
    <>
      <div className="ps-field-row">
        <TextField id={`${id}-min`} label="가장 작은 값" code="min" value={now?.[0] === null || now?.[0] === undefined ? '' : String(now[0])} onCommit={commit(0)} />
        <TextField id={`${id}-max`} label="가장 큰 값" code="max" value={now?.[1] === null || now?.[1] === undefined ? '' : String(now[1])} onCommit={commit(1)} />
      </div>
      <p className="ps-field-hint">끝이 없으면 비웁니다. 둘 다 비우면 적지 않은 것이 됩니다.</p>
      {wrong ? (
        <p className="ps-form-missing" role="alert">
          {wrong}. 저장하지 않았습니다.
        </p>
      ) : null}
    </>
  );
}
