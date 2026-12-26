import { Check, OctagonX, Plus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { Vocab } from '@dsl/schema/extension';
import { SLOT_IDEAS, SLOT_MODE_LABEL, type CoverageRow } from '../../core/roadmap/slots.ts';
import { vocabLabel, type Taxonomy } from '../../core/roadmap/taxonomy.ts';
import { useHint } from '../shared/Fold.tsx';

// 커버리지 표(정책안 7.3, 15.11): 작업 × 슬롯마다 고를 수 있는 방법이 몇 개인지. 캔버스 자리를 씁니다(14.5).

type Filter = 'all' | 'slots' | 'short';
const FILTERS: readonly { readonly id: Filter; readonly label: string }[] = [
  { id: 'all', label: '모든 작업' },
  { id: 'slots', label: '만든 슬롯' },
  { id: 'short', label: '방법이 모자란 슬롯' },
];

function State({ state }: { state: CoverageRow['state'] }) {
  if (state === 'empty') return null;
  if (state === 'none')
    return (
      <span className="ps-cover-none">
        <OctagonX className="size-4" aria-hidden="true" /> 공개 방법 없음
      </span>
    );
  if (state === 'few')
    return (
      <span className="ps-cover-few">
        <TriangleAlert className="size-4" aria-hidden="true" /> 1개뿐
      </span>
    );
  return (
    <span className="ps-cover-ok">
      <Check className="size-4" aria-hidden="true" /> 고를 수 있음
    </span>
  );
}

export function CoverageView({
  rows,
  taxonomy,
  vocab,
  titleOf,
  selected,
  editReason,
  onOpen,
  onAdd,
}: {
  rows: readonly CoverageRow[];
  taxonomy: Taxonomy;
  vocab: Vocab | null;
  titleOf: (id: string) => string;
  /** 지금 고른 작업 */
  selected: string | null;
  editReason: string | null;
  onOpen: (task: string, slot: string | null) => void;
  onAdd: (task: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const help = useHint('커버리지', 'coverage-hint', '작업마다 둔 슬롯과, 그 슬롯에서 고를 수 있는 방법의 수입니다. 공개 방법이 2개 이상이어야 견줄 수 있습니다.');
  const slots = rows.filter((row) => row.slot);
  const short = slots.filter((row) => row.state !== 'ok');
  const shown = filter === 'all' ? rows : filter === 'slots' ? slots : short;
  const counts: Record<Filter, number> = { all: new Set(rows.map((row) => row.task)).size, slots: slots.length, short: short.length };
  const phases = [...new Set(shown.map((row) => row.phase))];
  return (
    <div className="ps-screen-body" data-testid="coverage">
      <div className="ps-screen-head">
        <h2 className="ps-screen-title">커버리지</h2>
        {help.button}
        <div role="group" aria-label="보일 줄" className="ps-segment">
          {FILTERS.map((item) => (
            <button key={item.id} type="button" className="ps-segment-item" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
              {item.label} {counts[item.id]}
            </button>
          ))}
        </div>
      </div>
      {help.text}
      {editReason ? <p className="ps-readonly mt-2">{editReason}</p> : null}
      {shown.length === 0 ? <p className="ps-empty mt-3">{filter === 'short' ? '모자란 슬롯이 없습니다.' : '아직 슬롯이 없습니다. "모든 작업"에서 작업을 골라 슬롯을 더하세요.'}</p> : null}
      {shown.length > 0 ? (
        <div className="ps-table-wrap" tabIndex={0} role="region" aria-label="커버리지 표">
          <table className="ps-table ps-coverage">
            <thead>
              <tr>
                <th scope="col">작업</th>
                <th scope="col">슬롯</th>
                <th scope="col">고를 수 있는 방법</th>
                <th scope="col">상태</th>
              </tr>
            </thead>
            {phases.map((phase) => (
              <tbody key={phase}>
                <tr className="ps-table-phase">
                  <th scope="rowgroup" colSpan={4}>
                    {titleOf(phase)}
                  </th>
                </tr>
                {shown
                  .filter((row) => row.phase === phase)
                  .map((row, index, list) => {
                    const task = titleOf(row.task);
                    const ideas = SLOT_IDEAS.filter((idea) => idea.task === row.task).map((idea) => idea.title);
                    return (
                      <tr key={`${row.task}.${row.slot?.id ?? ''}`} data-state={row.state} className={selected === row.task ? 'is-selected' : ''}>
                        <td>
                          {list[index - 1]?.task !== row.task ? (
                            <button type="button" className="ps-link" title="이 작업의 슬롯을 오른쪽 패널에 엽니다." onClick={() => onOpen(row.task, null)}>
                              {task}
                            </button>
                          ) : null}
                        </td>
                        {row.slot ? (
                          <>
                            <th scope="row">
                              <button type="button" className="ps-link" title="이 슬롯을 오른쪽 패널에서 고칩니다." onClick={() => onOpen(row.task, row.slot!.id)}>
                                {row.slot.title}
                              </button>
                              <span className="ps-note block">
                                {vocabLabel(vocab, 'roles', row.slot.role)} · {row.slot.accepts.map((id) => taxonomy.byId.get(id)?.title ?? id).join(', ') || '받는 방법군 없음'} ·{' '}
                                {row.slot.modes.map((mode) => SLOT_MODE_LABEL[mode].label).join(', ')}
                              </span>
                            </th>
                            <td>
                              공개 {row.published}
                              {row.drafts || row.runnable ? (
                                <span className="ps-note block">
                                  작성 중 {row.drafts} · 실행 가능 {row.runnable}
                                </span>
                              ) : null}
                            </td>
                            <td>
                              <State state={row.state} />
                            </td>
                          </>
                        ) : (
                          <td colSpan={3}>
                            <div className="ps-coverage-add">
                              <button type="button" className="ps-button ps-button-sm" disabled={Boolean(editReason)} title={editReason ?? `${task}에 슬롯을 더하는 창을 엽니다.`} onClick={() => onAdd(row.task)}>
                                <Plus className="size-3.5" aria-hidden="true" /> 슬롯 더하기<span className="sr-only">: {task}</span>
                              </button>
                              {ideas.length ? <span className="ps-note">권장안: {ideas.join(', ')}</span> : null}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
              </tbody>
            ))}
          </table>
        </div>
      ) : null}
    </div>
  );
}
