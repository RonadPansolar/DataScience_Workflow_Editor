import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';

/**
 * 입력을 받는 창(dialog 요소). Esc로 닫히고, Enter는 확인입니다. 확인할 수 없으면 까닭을 버튼 옆에 보입니다.
 * 확인 버튼은 aria-disabled로 두어 눌렀을 때 까닭을 알립니다(로드맵 편집기 정책안 13.5).
 */
export function FormDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = '취소',
  tone = 'primary',
  disabledReason = null,
  wide = false,
  extra,
  onConfirm,
  onCancel,
  testId,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  disabledReason?: string | null;
  wide?: boolean;
  /** 확인 옆의 다른 동작(예: 초안 남기고 버리기) */
  extra?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const reasonId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!disabledReason) onConfirm();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-testid={testId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className={`form-dialog m-auto ${wide ? 'w-[min(46rem,calc(100%-2rem))]' : 'w-[min(34rem,calc(100%-2rem))]'} rounded-lg border border-slate-300 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100`}
    >
      {open ? (
        <form className="p-5" onSubmit={submit}>
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <div className="mt-3 space-y-3 text-sm">{children}</div>
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            {disabledReason ? (
              <p id={reasonId} className="mr-auto text-xs text-amber-800 dark:text-amber-300" data-testid="dialog-reason">
                {disabledReason}
              </p>
            ) : null}
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              {cancelLabel}
            </button>
            {extra}
            <button
              type="submit"
              className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
              aria-disabled={disabledReason ? true : undefined}
              aria-describedby={disabledReason ? reasonId : undefined}
            >
              {confirmLabel}
            </button>
          </div>
        </form>
      ) : null}
    </dialog>
  );
}
