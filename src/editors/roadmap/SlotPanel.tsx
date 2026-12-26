import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Lock, Plus, Trash2 } from 'lucide-react';
import { useId, useState, type KeyboardEvent } from 'react';
import { SLOT_MODES, slotRange, type RoadmapSlot, type SlotMode, type Vocab } from '@dsl/schema/extension';
import type { Catalog } from '@dsl/validate/extension';
import { FormDialog } from '../../components/FormDialog.tsx';
import type { TaxonomyWorkspace } from '../../app/taxonomy-actions.ts';
import type { RoadmapFile } from '../../core/roadmap/schema.ts';
import { DEFAULT_MANY, familyChoices, moveSlot, SLOT_IDEAS, SLOT_MODE_LABEL, slotIdProblem, slotKey, slotsOf, TEST_DESIGN_TASK, toggleMode, updateSlot, type SlotIdea, type SlotPatch } from '../../core/roadmap/slots.ts';
import { vocabLabel, type Taxonomy } from '../../core/roadmap/taxonomy.ts';
import { Fold } from '../shared/Fold.tsx';
import { Group, toggled, VocabChecks } from './MethodForm.tsx';
import { TextField } from './PropsEditor.tsx';

// 작업 노드의 "슬롯" 탭(정책안 7절, 15.11): 더하기, 고치기, 차례, 지우기. 고친 값은 로드맵 초안으로 바로 저장합니다.

export type SlotEdit = (label: string, op: (file: RoadmapFile) => RoadmapFile, group?: string) => Promise<boolean>;

const list = (value: readonly string[] | undefined): readonly string[] => value ?? [];
const toggle = (now: readonly string[], key: string, on: boolean) => (on ? [...now.filter((item) => item !== key), key] : now.filter((item) => item !== key));

/** 받는 방법군 고르기: 역할이 다른 방법이 든 방법군은 까닭과 함께 흐리게 보입니다(S-3). */
function FamilyChecks({ taxonomy, role, value, onToggle }: { taxonomy: Taxonomy; role: string; value: readonly string[]; onToggle: (id: string, on: boolean) => void }) {
  const choices = familyChoices(taxonomy, role);
  const missing = value.filter((id) => !taxonomy.byId.has(id));
  if (choices.length === 0 && missing.length === 0) return <p className="ps-empty">방법군이 아직 없습니다. 왼쪽 "분류 체계" 탭에서 먼저 만드세요.</p>;
  return (
    <div className="ps-slot-families">
      {choices.map(({ node, methods, problem }) => {
        const on = value.includes(node.id);
        return (
          <label key={node.id} className="ps-check" style={{ paddingLeft: `${node.depth * 14}px` }} title={problem ?? node.id}>
            <input type="checkbox" checked={on} disabled={Boolean(problem) && !on} onChange={(event) => onToggle(node.id, event.target.checked)} />
            <span>
              {node.title} <span className="ps-note">{problem ? '역할이 다른 방법이 있음(S-3)' : `방법 ${methods}개`}</span>
            </span>
          </label>
        );
      })}
      {missing.map((id) => (
        <label key={id} className="ps-check">
          <input type="checkbox" checked onChange={() => onToggle(id, false)} />
          <span className="ps-form-missing">{id} — 없는 방법군(S-2)</span>
        </label>
      ))}
    </div>
  );
}

function ModeChecks({ task, value, onToggle }: { task: string; value: readonly SlotMode[]; onToggle: (mode: SlotMode, on: boolean) => void }) {
  const only = task === TEST_DESIGN_TASK;
  return (
    <div className="ps-slot-families">
      {SLOT_MODES.map((mode) => (
        <label key={mode} className="ps-check">
          <input type="checkbox" checked={value.includes(mode)} disabled={only && mode !== 'single' && !value.includes(mode)} onChange={(event) => onToggle(mode, event.target.checked)} />
          <span>
            {SLOT_MODE_LABEL[mode].label} <code>{mode}</code> <span className="ps-note">{SLOT_MODE_LABEL[mode].hint}</span>
          </span>
        </label>
      ))}
      {only ? <p className="ps-field-hint">검증 설계는 모든 조합을 같은 분할에서 견주도록 하나만 고릅니다(S-5).</p> : null}
    </div>
  );
}

/** 누른 값이 저장을 기다리지 않고 바로 보이게, 저장 중인 고침을 슬롯 위에 얹습니다. */
function usePendingSlot(slot: RoadmapSlot, save: (label: string, patch: SlotPatch, group?: string) => Promise<boolean>) {
  const [pending, setPending] = useState<readonly { readonly patch: SlotPatch; readonly done: boolean }[]>([]);
  const [seen, setSeen] = useState(slot);
  if (seen !== slot) {
    setSeen(slot);
    setPending((now) => now.filter((item) => !item.done));
  }
  const value = pending.reduce<RoadmapSlot>((current, { patch }) => ({ ...current, ...patch(current) }) as RoadmapSlot, slot);
  const edit = (label: string, patch: SlotPatch, group?: string) => {
    setPending((now) => [...now, { patch, done: false }]);
    void save(label, patch, group).then((ok) => setPending((now) => (ok ? now.map((item) => (item.patch === patch ? { ...item, done: true } : item)) : now.filter((item) => item.patch !== patch))));
  };
  return { value, edit };
}

function SlotForm({ task, slot, data, vocab, catalog, onEdit }: { task: string; slot: RoadmapSlot; data: TaxonomyWorkspace; vocab: Vocab; catalog: Catalog | null; onEdit: SlotEdit }) {
  const base = useId();
  const { value, edit } = usePendingSlot(slot, (label, patch, group) => onEdit(`${slot.title}: ${label}`, (file) => updateSlot(file, task, slot.id, patch), group));
  const { min, max } = slotRange(value);
  const many = value.modes.some((mode) => mode !== 'single');
  const found = catalog?.slots.find((item) => item.id === slotKey(task, slot.id));
  const number = (key: 'min' | 'max', label: string, now: number, low: number, disabled: boolean) => (
    <label className="ps-field-number">
      <span>
        {label} <code>{key}</code>
      </span>
      <input
        type="number"
        className="ps-input"
        min={low}
        max={20}
        value={now}
        disabled={disabled}
        onChange={(event) => {
          const next = Number.parseInt(event.target.value, 10);
          if (Number.isInteger(next) && next >= low) edit(`${label} 고치기`, () => ({ [key]: next }), `${base}-${key}`);
        }}
      />
    </label>
  );
  return (
    <div className="ps-form">
      <TextField id={`${base}-title`} label="제목" code="title" value={value.title} onCommit={(text, group) => (text.trim() ? edit('제목 고치기', () => ({ title: text.trim() }), group) : undefined)} hint="비우면 저장하지 않습니다." />
      <TextField id={`${base}-description`} label="설명" code="description" value={value.description ?? ''} multiline onCommit={(text, group) => edit('설명 고치기', () => ({ description: text.trim() || undefined }), group)} hint="작업자가 무엇을 고르는지 한두 문장으로 적습니다." />
      <Group label="역할" code="role" hint="받는 방법의 역할입니다. 바꾸면 맞지 않는 방법군은 다시 골라야 합니다.">
        <select className="ps-input" aria-label="역할" value={value.role} onChange={(event) => edit('역할 바꾸기', () => ({ role: event.target.value }))}>
          {vocab.roles
            .filter((item) => !item.deprecated || item.key === value.role)
            .map((item) => (
              <option key={item.key} value={item.key} title={item.description}>
                {item.label}
                {item.deprecated ? '(폐기)' : ''}
              </option>
            ))}
        </select>
      </Group>
      <Group label="받는 방법군" code="accepts" required missing={value.accepts.length === 0} hint="고른 방법군 아래의 방법이 모두 선택지가 됩니다.">
        <FamilyChecks taxonomy={data.taxonomy} role={value.role} value={value.accepts} onToggle={(id, on) => edit('받는 방법군 고치기', (current) => ({ accepts: toggle(current.accepts, id, on) }))} />
      </Group>
      <Group label="고르는 방식" code="modes" required missing={value.modes.length === 0}>
        <ModeChecks task={task} value={value.modes} onToggle={(mode, on) => edit('고르는 방식 고치기', (current) => toggleMode(current, mode, on))} />
      </Group>
      <Fold id="slot-more" title="고르는 개수와 산출물" note={`${min}~${max}개${list(value.consumes).length + list(value.produces).length ? ` · 산출물 ${list(value.consumes).length + list(value.produces).length}` : ''}`}>
      <Group label="고르는 개수" code="min · max" hint={many ? '최소 0이면 건너뛸 수 있는 결정입니다.' : '하나만 고르는 슬롯이라 최대는 1입니다(S-4).'}>
        <div className="ps-field-row">
          {number('min', '최소', min, 0, false)}
          {number('max', '최대', max, 1, !many && max === 1)}
        </div>
      </Group>
      <Group label="받는 산출물" code="consumes" hint="앞 작업에서 무엇을 받는지. 작업 상세 보기에서 단계 사이를 잇는 데 씁니다.">
        <VocabChecks vocab={vocab} group="artifacts" value={list(value.consumes)} onToggle={(key, on) => edit('받는 산출물 고치기', (current) => ({ consumes: toggled(vocab.artifacts, list(current.consumes), key, on) }))} />
      </Group>
      <Group label="내는 산출물" code="produces">
        <VocabChecks vocab={vocab} group="artifacts" value={list(value.produces)} onToggle={(key, on) => edit('내는 산출물 고치기', (current) => ({ produces: toggled(vocab.artifacts, list(current.produces), key, on) }))} />
      </Group>
      </Fold>
      <Fold id="slot-methods" title="고를 수 있는 방법" note={`공개 ${found?.published.length ?? 0} · 작성 중 ${found?.drafts.length ?? 0}`}>
        {found && found.published.length + found.drafts.length > 0 ? <p>{[...found.published, ...found.drafts].map((id) => data.taxonomy.byId.get(id)?.title ?? id).join(', ')}</p> : <p>아직 없습니다.</p>}
        <p className="ps-field-hint">공개 방법이 2개 이상이 되기 전까지 S-7 경고가 보입니다. 반영을 막지는 않습니다.</p>
      </Fold>
    </div>
  );
}

export interface SlotPanelProps {
  readonly file: RoadmapFile;
  readonly task: string;
  readonly data: TaxonomyWorkspace | null;
  readonly catalog: Catalog | null;
  /** 펼친 슬롯 */
  readonly open: string | null;
  readonly onOpen: (slot: string | null) => void;
  /** 고칠 수 없는 까닭 */
  readonly editReason: string | null;
  readonly onEdit: SlotEdit;
  readonly onAdd: () => void;
  readonly onDelete: (slot: RoadmapSlot) => void;
  readonly onDisabled: (label: string, reason: string) => void;
}

export function SlotPanel({ file, task, data, catalog, open, onOpen, editReason, onEdit, onAdd, onDelete, onDisabled }: SlotPanelProps) {
  const [drag, setDrag] = useState<string | null>(null);
  if (!data) return <p className="ps-empty">라이브러리를 읽는 중입니다.</p>;
  if (data.blocked) return <p className="ps-empty">{data.blocked}</p>;
  if (!data.vocab) return <p className="ps-empty">통제 어휘(content/roadmap/vocab.json)를 읽지 못했습니다. 문제 목록의 K-1을 보세요.</p>;
  const slots = slotsOf(file, task);
  const move = (slot: RoadmapSlot, index: number) => {
    if (editReason) return onDisabled('슬롯 차례 바꾸기', editReason);
    if (index < 0 || index >= slots.length) return onDisabled('슬롯 차례 바꾸기', index < 0 ? '이미 첫째입니다.' : '이미 마지막입니다.');
    void onEdit(`${slot.title}: 차례 바꾸기`, (current) => moveSlot(current, task, slot.id, index));
  };
  const onKey = (event: KeyboardEvent, slot: RoadmapSlot, at: number) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    move(slot, at + (event.key === 'ArrowUp' ? -1 : 1));
  };
  return (
    <div className="ps-props" data-testid="slot-panel">
      {editReason ? (
        <p className="ps-readonly">
          <Lock className="size-3.5 shrink-0" aria-hidden="true" /> {editReason}
        </p>
      ) : null}
      {slots.length === 0 ? <p className="ps-empty">아직 슬롯이 없습니다. 슬롯은 이 작업에서 작업자가 방법을 고르는 자리이고, 모든 작업에 있을 필요는 없습니다.</p> : null}
      <ul className="ps-slots">
        {slots.map((slot, at) => {
          const expanded = open === slot.id;
          const count = catalog?.slots.find((item) => item.id === slotKey(task, slot.id))?.published.length ?? 0;
          return (
            <li
              key={slot.id}
              data-slot={slot.id}
              className={`ps-slot ${drag && drag !== slot.id ? 'is-target' : ''}`}
              onDragOver={(event) => drag && event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const moved = slots.find((item) => item.id === drag);
                setDrag(null);
                if (moved && moved.id !== slot.id) move(moved, at);
              }}
            >
              <div className="ps-slot-head" draggable={!editReason} onDragStart={() => setDrag(slot.id)} onDragEnd={() => setDrag(null)}>
                <button type="button" className="ps-slot-title" title={slot.id} aria-expanded={expanded} onClick={() => onOpen(expanded ? null : slot.id)} onKeyDown={(event) => onKey(event, slot, at)}>
                  {expanded ? <ChevronDown className="size-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="size-4 shrink-0" aria-hidden="true" />}
                  <span>
                    {slot.title} <span className="ps-note">{vocabLabel(data.vocab, 'roles', slot.role)} · 공개 {count}개</span>
                  </span>
                </button>
                <button type="button" className="ps-tax-icon" aria-label={`${slot.title} 위로`} disabled={Boolean(editReason) || at === 0} onClick={() => move(slot, at - 1)}>
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                </button>
                <button type="button" className="ps-tax-icon" aria-label={`${slot.title} 아래로`} disabled={Boolean(editReason) || at === slots.length - 1} onClick={() => move(slot, at + 1)}>
                  <ArrowDown className="size-3.5" aria-hidden="true" />
                </button>
                <button type="button" className="ps-tax-icon" aria-label={`${slot.title} 지우기`} disabled={Boolean(editReason)} onClick={() => onDelete(slot)}>
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </button>
              </div>
              {expanded ? (
                <fieldset className="ps-slot-form" disabled={Boolean(editReason)}>
                  <legend className="sr-only">{slot.title}의 값</legend>
                  <SlotForm task={task} slot={slot} data={data} vocab={data.vocab!} catalog={catalog} onEdit={onEdit} />
                </fieldset>
              ) : null}
            </li>
          );
        })}
      </ul>
      <button type="button" className="ps-button mt-2" aria-disabled={editReason ? true : undefined} onClick={() => (editReason ? onDisabled('슬롯 더하기', editReason) : onAdd())}>
        <Plus className="size-3.5" aria-hidden="true" /> 슬롯 더하기
      </button>
    </div>
  );
}

/** 새 슬롯의 값. 작업에 맞는 첫 슬롯 안(설계 초안 4.1)이 있으면 한 번에 채웁니다. */
export function NewSlotDialog({ file, task, taskTitle, taxonomy, vocab, onConfirm, onCancel }: { file: RoadmapFile; task: string; taskTitle: string; taxonomy: Taxonomy; vocab: Vocab; onConfirm: (slot: RoadmapSlot) => void; onCancel: () => void }) {
  const ideas = SLOT_IDEAS.filter((idea) => idea.task === task && !slotsOf(file, task).some((slot) => slot.id === idea.id));
  const [slot, setSlot] = useState<RoadmapSlot>({ id: '', title: '', role: ideas[0]?.role ?? 'model', accepts: [], modes: ['single'] });
  const set = (patch: Partial<RoadmapSlot>) => setSlot((now) => ({ ...now, ...patch }) as RoadmapSlot);
  const setRole = (role: string) => {
    const allowed = new Set(familyChoices(taxonomy, role).filter((choice) => !choice.problem).map((choice) => choice.node.id));
    set({ role, accepts: slot.accepts.filter((id) => allowed.has(id)) });
  };
  const known = (keys: readonly string[] | undefined) => keys?.filter((key) => vocab.artifacts.some((item) => item.key === key && !item.deprecated));
  const fill = (idea: SlotIdea) =>
    setSlot({
      id: idea.id,
      title: idea.title,
      role: idea.role,
      accepts: [],
      modes: idea.mode === 'variants' ? ['single', 'variants'] : [idea.mode],
      ...(idea.mode === 'single' ? {} : { max: DEFAULT_MANY }),
      ...(idea.consumes ? { consumes: known(idea.consumes) } : {}),
      ...(idea.produces ? { produces: known(idea.produces) } : {}),
    });
  const reason =
    (slot.title.trim() ? null : '제목을 적으세요.') ??
    slotIdProblem(file, task, slot.id) ??
    (slot.accepts.length ? null : '받는 방법군을 하나 이상 고르세요.') ??
    (slot.modes.length ? null : '고르는 방식을 하나 이상 고르세요.');
  return (
    <FormDialog open wide title={`슬롯 더하기 — ${taskTitle}`} confirmLabel="슬롯 더하기" disabledReason={reason} testId="slot-new-dialog" onConfirm={() => onConfirm({ ...slot, title: slot.title.trim() })} onCancel={onCancel}>
      {ideas.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>이 작업의 권장안:</span>
          {ideas.map((idea) => (
            <button key={idea.id} type="button" className="btn btn-secondary" onClick={() => fill(idea)}>
              {idea.title}
              <span className="muted ml-1 text-xs">({idea.families})</span>
            </button>
          ))}
        </div>
      ) : null}
      <label className="grid gap-1">
        <span>
          제목 <code className="text-xs">title</code> — 작업자에게 보이는 이름. 예: 학습 알고리즘
        </span>
        <input className="input" value={slot.title} maxLength={60} onChange={(event) => set({ title: event.target.value })} data-testid="slot-title" />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          <span>
            id — 영문 소문자와 하이픈. 만든 뒤에는 바꾸지 않습니다
          </span>
          <input className="input" value={slot.id} autoCapitalize="off" spellCheck={false} onChange={(event) => set({ id: event.target.value.trim().toLowerCase() })} data-testid="slot-id" />
        </label>
        <label className="grid gap-1">
          <span>
            역할 <code className="text-xs">role</code>
          </span>
          <select className="input" value={slot.role} onChange={(event) => setRole(event.target.value)} data-testid="slot-role">
            {vocab.roles
              .filter((item) => !item.deprecated)
              .map((item) => (
                <option key={item.key} value={item.key} title={item.description}>
                  {item.label}
                </option>
              ))}
          </select>
        </label>
      </div>
      <fieldset className="grid gap-1">
        <legend>
          받는 방법군 <code className="text-xs">accepts</code>
        </legend>
        <FamilyChecks taxonomy={taxonomy} role={slot.role} value={slot.accepts} onToggle={(id, on) => set({ accepts: toggle(slot.accepts, id, on) })} />
      </fieldset>
      <fieldset className="grid gap-1">
        <legend>
          고르는 방식 <code className="text-xs">modes</code>
        </legend>
        <ModeChecks task={task} value={slot.modes} onToggle={(mode, on) => set(toggleMode(slot, mode, on))} />
      </fieldset>
    </FormDialog>
  );
}
