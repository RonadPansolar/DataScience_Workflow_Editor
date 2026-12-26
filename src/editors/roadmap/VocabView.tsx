import { Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { VOCAB_GROUP_LABEL, VOCAB_GROUPS, type Vocab, type VocabGroup, type VocabValue } from '@dsl/schema/extension';
import { FormDialog } from '../../components/FormDialog.tsx';
import { addTerm, deprecateProblem, deprecateTerm, keyProblem, restoreTerm, termKey, updateTerm, withdrawTerm, type TermUse } from '../../core/roadmap/vocab-edit.ts';
import { useHint } from '../shared/Fold.tsx';
import { PanelTabs } from '../shared/PanelTabs.tsx';
import { tidyId, tidyInput } from '../shared/tidy-input.ts';

// 어휘 표(정책안 9절, 15.11): 묶음마다 탭 하나. 지우기는 없고 폐기만 있습니다(9.3). 캔버스 자리를 씁니다(14.5).

export type VocabEdit = (label: string, change: (vocab: Vocab) => Vocab) => void;
type Dialog = { readonly kind: 'add' } | { readonly kind: 'edit' | 'deprecate' | 'uses'; readonly value: VocabValue };

const USE_KIND: Record<TermUse['kind'], string> = { method: '방법', slot: '슬롯', recipe: '레시피' };
const GROUP_HINT: Record<VocabGroup, string> = {
  var_types: '데이터 프로필과 방법의 "받는 설명 변수 유형"에 씁니다.',
  target_kinds: '데이터 프로필과 방법의 "받는 목표 변수 종류"에 씁니다.',
  problems: '방법의 문제 유형에 씁니다.',
  roles: '슬롯과 방법이 하는 일입니다. 슬롯에는 역할이 같은 방법만 들어갑니다.',
  data_conditions: '방법이 필요로 하거나(requires) 만들어 주는(ensures) 데이터의 상태입니다.',
  contexts: '방법과 파라미터의 맥락별 조언, 레시피에 씁니다.',
  artifacts: '슬롯이 받고(consumes) 내는(produces) 것입니다.',
};

function TermDialog({ vocab, group, value, pageIds, onConfirm, onCancel }: { vocab: Vocab; group: VocabGroup; value: VocabValue | null; pageIds: readonly string[]; onConfirm: (value: { key: string; label: string; description: string; page?: string }) => void; onCancel: () => void }) {
  const listId = useId();
  const [key, setKey] = useState(value?.key ?? '');
  const [label, setLabel] = useState(value?.label ?? '');
  const [description, setDescription] = useState(value?.description ?? '');
  const [page, setPage] = useState(value?.page ?? '');
  const reason =
    (value ? null : keyProblem(vocab, group, key)) ??
    (label.trim() ? null : '화면 이름을 적으세요.') ??
    (description.trim() ? null : '설명을 적으세요.') ??
    (page && !pageIds.includes(page) ? '설명 페이지는 지식 베이스에 있는 페이지의 id로 적습니다.' : null);
  return (
    <FormDialog
      open
      title={value ? `어휘 값 고치기 — ${value.label}` : `${VOCAB_GROUP_LABEL[group]} 더하기`}
      confirmLabel={value ? '고치기' : '더하기'}
      disabledReason={reason}
      testId="vocab-dialog"
      onConfirm={() => onConfirm({ key, label: label.trim(), description: description.trim(), ...(page ? { page } : {}) })}
      onCancel={onCancel}
    >
      <label className="grid gap-1">
        <span>
          key <code className="text-xs">key</code> — {value ? '이미 쓰는 곳이 가리키므로 바꾸지 않습니다' : '영문 소문자와 하이픈. 반영한 뒤에는 바꾸거나 지울 수 없습니다'}
        </span>
        <input className="input" value={key} disabled={Boolean(value)} autoCapitalize="off" spellCheck={false} onChange={(event) => setKey(tidyInput(event.target, tidyId))} data-testid="vocab-key" />
      </label>
      <label className="grid gap-1">
        <span>
          화면 이름 <code className="text-xs">label</code>
        </span>
        <input className="input" value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} data-testid="vocab-label" />
      </label>
      <label className="grid gap-1">
        <span>
          설명 <code className="text-xs">description</code> — 다른 값과 어떻게 다른지, 예를 들어 한 줄로
        </span>
        <input className="input" value={description} maxLength={200} onChange={(event) => setDescription(event.target.value)} data-testid="vocab-description" />
      </label>
      <label className="grid gap-1">
        <span>
          설명 페이지 <code className="text-xs">page</code> — 있으면 페이지 id
        </span>
        <input className="input" list={listId} value={page} onChange={(event) => setPage(tidyInput(event.target, (text) => text.trim()))} />
        <datalist id={listId}>
          {pageIds.map((id) => (
            <option key={id} value={id} />
          ))}
        </datalist>
      </label>
    </FormDialog>
  );
}

function DeprecateDialog({ vocab, group, value, uses, onConfirm, onCancel }: { vocab: Vocab; group: VocabGroup; value: VocabValue; uses: number; onConfirm: (replacedBy: string | null) => void; onCancel: () => void }) {
  const [next, setNext] = useState('');
  return (
    <FormDialog open title={`"${value.label}"을(를) 폐기할까요?`} confirmLabel="폐기하기" disabledReason={deprecateProblem(vocab, group, value.key, next || null)} testId="vocab-deprecate" onConfirm={() => onConfirm(next || null)} onCancel={onCancel}>
      <p>폐기한 값은 새로 쓸 수 없고(K-3), 이미 쓴 곳 {uses}곳에는 경고(K-4)가 보입니다. 나중에 폐기를 풀 수 있습니다.</p>
      <label className="grid gap-1">
        <span>
          대신 쓸 값 <code className="text-xs">replaced_by</code>
        </span>
        <select className="input" value={next} onChange={(event) => setNext(event.target.value)}>
          <option value="">없음</option>
          {vocab[group]
            .filter((item) => item.key !== value.key && !item.deprecated)
            .map((item) => (
              <option key={item.key} value={item.key}>
                {item.label} ({item.key})
              </option>
            ))}
        </select>
      </label>
    </FormDialog>
  );
}

export function VocabView({
  vocab,
  base,
  uses,
  pageIds,
  group,
  onGroup,
  marked,
  editReason,
  onEdit,
  onOpenUse,
}: {
  vocab: Vocab;
  /** 불러온 main의 어휘. 여기 없는 값은 이 묶음에서 더한 것 */
  base: Vocab | null;
  uses: ReadonlyMap<string, readonly TermUse[]>;
  pageIds: readonly string[];
  group: VocabGroup;
  onGroup: (group: VocabGroup) => void;
  /** 문제 목록에서 온 값 `{묶음}.{값}` */
  marked: string | null;
  editReason: string | null;
  onEdit: VocabEdit;
  onOpenUse: (item: TermUse) => void;
}) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => setDialog(null);
  const usesOf = (key: string) => uses.get(termKey(group, key)) ?? [];
  const isNew = (key: string) => base !== null && !base[group].some((item) => item.key === key);
  const blocked = Boolean(editReason);
  const name = (key: string) => `${VOCAB_GROUP_LABEL[group]} ${key}`;
  const help = useHint('어휘', 'vocab-hint', '방법, 슬롯, 레시피가 함께 쓰는 낱말입니다. 값은 지우거나 key를 바꾸지 않고, 더 쓰지 않을 값은 폐기합니다. 어휘를 바꿔도 로드맵 판은 오르지 않습니다.');
  const table = (
    <>
      <div className="ps-screen-head">
        <p className="ps-note flex-1">{GROUP_HINT[group]}</p>
        <button type="button" className="ps-button" disabled={blocked} title={editReason ?? undefined} onClick={() => setDialog({ kind: 'add' })}>
          <Plus className="size-3.5" aria-hidden="true" /> {VOCAB_GROUP_LABEL[group]} 더하기
        </button>
      </div>
      <div className="ps-table-wrap" tabIndex={0} role="region" aria-label={`${VOCAB_GROUP_LABEL[group]} 표`}>
        <table className="ps-table">
          <thead>
            <tr>
              <th scope="col">이름</th>
              <th scope="col">설명</th>
              <th scope="col">쓰는 곳</th>
              <th scope="col">고치기</th>
            </tr>
          </thead>
          <tbody>
            {vocab[group].map((value) => {
              const count = usesOf(value.key).length;
              const mark = value.deprecated ? `폐기${value.replaced_by ? ` → ${value.replaced_by}` : ''}` : isNew(value.key) ? '새 값' : null;
              return (
                <tr key={value.key} data-term={value.key} className={marked === termKey(group, value.key) ? 'is-selected' : ''}>
                  <th scope="row">
                    {value.label}
                    {mark ? <span className="ps-mark">{mark}</span> : null}
                    <code className="ps-note block">{value.key}</code>
                  </th>
                  <td>
                    {value.description}
                    {value.page ? <span className="ps-note block">설명 페이지 {value.page}</span> : null}
                  </td>
                  <td>
                    {count ? (
                      <button type="button" className="ps-button ps-button-sm" onClick={() => setDialog({ kind: 'uses', value })}>
                        {count}곳<span className="sr-only"> 보기: {value.label}</span>
                      </button>
                    ) : (
                      <span className="ps-note">0곳</span>
                    )}
                  </td>
                  <td>
                    <div className="flex gap-1.5">
                      <button type="button" className="ps-button ps-button-sm" disabled={blocked} title={editReason ?? undefined} onClick={() => setDialog({ kind: 'edit', value })}>
                        고치기<span className="sr-only">: {value.label}</span>
                      </button>
                      {isNew(value.key) ? (
                        <button type="button" className="ps-button ps-button-sm" disabled={blocked || count > 0} title={count > 0 ? '쓰는 곳이 있어 거둘 수 없습니다.' : undefined} onClick={() => onEdit(`${name(value.key)} 더하기 거두기`, (now) => withdrawTerm(now, base, group, value.key))}>
                          더하기 거두기<span className="sr-only">: {value.label}</span>
                        </button>
                      ) : value.deprecated ? (
                        <button type="button" className="ps-button ps-button-sm" disabled={blocked} onClick={() => onEdit(`${name(value.key)} 폐기 풀기`, (now) => restoreTerm(now, group, value.key))}>
                          폐기 풀기<span className="sr-only">: {value.label}</span>
                        </button>
                      ) : (
                        <button type="button" className="ps-button ps-button-sm" disabled={blocked} title={editReason ?? undefined} onClick={() => setDialog({ kind: 'deprecate', value })}>
                          폐기<span className="sr-only">: {value.label}</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
  return (
    <div className="ps-screen-body" data-testid="vocab">
      <div className="ps-screen-head">
        <h2 className="ps-screen-title">어휘</h2>
        {help.button}
      </div>
      {help.text}
      {editReason ? <p className="ps-readonly mt-2">{editReason}</p> : null}
      <PanelTabs
        label="어휘 묶음"
        active={group}
        onChange={(id) => onGroup(id as VocabGroup)}
        className="ps-vocab-tabs"
        tabListClassName="ps-tabs"
        tabClassName="ps-tab"
        panelClassName="ps-vocab-panel"
        tabs={VOCAB_GROUPS.map((id) => ({ id, label: `${VOCAB_GROUP_LABEL[id]} ${vocab[id].length}`, content: id === group ? table : null }))}
      />
      {dialog?.kind === 'add' || dialog?.kind === 'edit' ? (
        <TermDialog
          vocab={vocab}
          group={group}
          value={dialog.kind === 'edit' ? dialog.value : null}
          pageIds={pageIds}
          onCancel={close}
          onConfirm={(next) => {
            close();
            if (dialog.kind === 'add') onEdit(`${name(next.key)} 더하기`, (now) => addTerm(now, group, next));
            else onEdit(`${name(next.key)} 고치기`, (now) => updateTerm(now, group, next.key, next));
          }}
        />
      ) : null}
      {dialog?.kind === 'deprecate' ? (
        <DeprecateDialog
          vocab={vocab}
          group={group}
          value={dialog.value}
          uses={usesOf(dialog.value.key).length}
          onCancel={close}
          onConfirm={(next) => {
            close();
            onEdit(`${name(dialog.value.key)} 폐기`, (now) => deprecateTerm(now, group, dialog.value.key, next));
          }}
        />
      ) : null}
      {dialog?.kind === 'uses' ? (
        <FormDialog open title={`"${dialog.value.label}"을(를) 쓰는 곳`} confirmLabel="닫기" cancelLabel="취소" testId="vocab-uses" onConfirm={close} onCancel={close}>
          <ul className="list-disc space-y-1 pl-5">
            {usesOf(dialog.value.key).map((item) => (
              <li key={`${item.id}|${item.at}`}>
                {USE_KIND[item.kind]}{' '}
                {item.kind === 'recipe' ? (
                  item.title
                ) : (
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      close();
                      onOpenUse(item);
                    }}
                  >
                    {item.title}
                  </button>
                )}{' '}
                <code className="text-xs">{item.at}</code>
              </li>
            ))}
          </ul>
        </FormDialog>
      ) : null}
    </div>
  );
}
