import { useEffect, useId, useState } from 'react';
import { formatDateTime } from '../../app/format.ts';
import { appStore } from '../../app/store.ts';
import { FormDialog } from '../../components/FormDialog.tsx';
import type { Snapshot } from '../../core/edit/types.ts';

// 지난 상태(정책 12.2 "5분마다", Obsidian 파일 복구): 이 브라우저에 7일 동안 남는 스냅숏을 보고 되돌립니다.

export function SnapshotDialog({ open, bundleId, path, current, onRestore, onClose }: { open: boolean; bundleId: string; path: string; current: string; onRestore: (source: string) => void; onClose: () => void }) {
  const base = useId();
  const [items, setItems] = useState<readonly Snapshot[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void appStore.snapshots(bundleId, path).then((list) => {
      if (cancelled) return;
      setItems(list);
      setChosen(list[0]?.id ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [open, bundleId, path]);
  const snapshot = items?.find((item) => item.id === chosen) ?? null;
  return (
    <FormDialog
      open={open}
      title="지난 상태"
      confirmLabel="이 상태로 되돌리기"
      wide
      testId="snapshot-dialog"
      disabledReason={!items ? '스냅숏을 읽는 중입니다.' : items.length === 0 ? '아직 스냅숏이 없습니다. 고치는 동안 5분마다 남깁니다.' : snapshot?.source === current ? '지금 글과 같은 상태입니다.' : null}
      onConfirm={() => {
        if (snapshot) onRestore(snapshot.source);
      }}
      onCancel={onClose}
    >
      <p className="muted text-xs">고치는 동안 5분마다 이 브라우저에 남기고 7일 동안 둡니다. 되돌리면 지금 글은 새 스냅숏으로 남습니다.</p>
      {items && items.length > 0 ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          <fieldset className="sm:w-56">
            <legend className="sr-only">스냅숏 고르기</legend>
            <ul className="max-h-64 space-y-1 overflow-auto">
              {items.map((item) => (
                <li key={item.id}>
                  <label className="flex items-center gap-2">
                    <input type="radio" name={`${base}-snapshot`} checked={chosen === item.id} onChange={() => setChosen(item.id)} />
                    <span>
                      {formatDateTime(item.at)} · {item.source.length.toLocaleString('ko-KR')}자
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <pre className="max-h-64 min-w-0 flex-1 overflow-auto rounded border border-slate-300 p-2 text-xs whitespace-pre-wrap dark:border-slate-600" tabIndex={0} aria-label="고른 스냅숏의 글">
            {snapshot?.source ?? ''}
          </pre>
        </div>
      ) : null}
    </FormDialog>
  );
}
