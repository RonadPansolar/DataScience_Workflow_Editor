import { Check, OctagonX, Plus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { Vocab } from '@dsl/schema/extension';
import { SLOT_MODE_LABEL, type CoverageRow } from '../../core/roadmap/slots.ts';
import { vocabLabel, type Taxonomy } from '../../core/roadmap/taxonomy.ts';

// 커버리지 표(정책안 7.3, 15.11): 작업 × 슬롯마다 고를 수 있는 방법이 몇 개인지. 캔버스 자리를 씁니다(14.5).

type Filter = 'all' | 'slots' | 'short';
const FILTERS: readonly { readonly id: Filter; readonly label: string }[] = [
  { id: 'all', label: '모든 작업' },
  { id: 'slots', label: '슬롯이 있는 작업' },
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
  const slots = rows.filter((row) => row.slot);
  const short = slots.filter((row) => row.state !== 'ok');
  const shown = filter === 'all' ? rows : filter === 'slots' ? slots : short;
  return (
    <div className="ps-screen-body" data-testid="coverage">
      <h2 className="ps-screen-title">커버리지</h2>
      <p className="ps-note">
        작업마다 둔 슬롯과, 그 슬롯에서 고를 수 있는 방법의 수입니다. 공개 방법이 2개 이상이어야 견줄 수 있습니다. 슬롯 {slots.length}개 가운데 모자란 슬롯 {short.length}개.
      </p>
      <div role="group" aria-label="보일 줄" className="ps-segment my-2">
        {FILTERS.map((item) => (
          <button key={item.id} type="button" className="ps-segment-item" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
            {item.label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? <p className="ps-empty">{filter === 'short' ? '모자란 슬롯이 없습니다.' : '아직 슬롯이 없습니다. "모든 작업"에서 작업을 골라 슬롯을 더하세요.'}</p> : null}
      {shown.length > 0 ? (
        <div className="ps-table-wrap" tabIndex={0} role="region" aria-label="커버리지 표">
          <table className="ps-table">
            <thead>
              <tr>
                <th scope="col">단계</th>
                <th scope="col">작업</th>
                <th scope="col">슬롯</th>
                <th scope="col">역할</th>
                <th scope="col">받는 방법군</th>
                <th scope="col" className="is-number">
                  공개
                </th>
                <th scope="col" className="is-number">
                  작성 중
                </th>
                <th scope="col" className="is-number">
                  실행 가능
                </th>
                <th scope="col">상태</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row, index) => {
                const first = shown[index - 1]?.task !== row.task;
                return (
                  <tr key={`${row.task}.${row.slot?.id ?? ''}`} data-state={row.state} className={selected === row.task ? 'is-selected' : ''}>
                    <td>{shown[index - 1]?.phase !== row.phase ? titleOf(row.phase) : ''}</td>
                    <td>
                      {first ? (
                        <button type="button" className="ps-link" onClick={() => onOpen(row.task, null)}>
                          {titleOf(row.task)}
                        </button>
                      ) : null}
                    </td>
                    {row.slot ? (
                      <>
                        <th scope="row">
                          <button type="button" className="ps-link" onClick={() => onOpen(row.task, row.slot!.id)}>
                            {row.slot.title}
                          </button>
                          <span className="ps-note block">{row.slot.modes.map((mode) => SLOT_MODE_LABEL[mode].label).join(' · ')}</span>
                        </th>
                        <td>{vocabLabel(vocab, 'roles', row.slot.role)}</td>
                        <td>{row.slot.accepts.map((id) => taxonomy.byId.get(id)?.title ?? id).join(', ') || '없음'}</td>
                        <td className="is-number">{row.published}</td>
                        <td className="is-number">{row.drafts}</td>
                        <td className="is-number">{row.runnable}</td>
                        <td>
                          <State state={row.state} />
                        </td>
                      </>
                    ) : (
                      <td colSpan={7}>
                        <button type="button" className="ps-link" disabled={Boolean(editReason)} title={editReason ?? undefined} onClick={() => onAdd(row.task)}>
                          <Plus className="inline size-3.5" aria-hidden="true" /> 슬롯 더하기<span className="sr-only">: {titleOf(row.task)}</span>
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
