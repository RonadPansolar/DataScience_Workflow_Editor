import { useEffect, useState } from 'react';
import { appStore, useAppState, type Toast } from '../app/store.ts';
import { DetailList } from './ui.tsx';

const TONE_CLASS: Record<Toast['tone'], string> = {
  info: 'border-sky-300 dark:border-sky-700',
  success: 'border-emerald-300 dark:border-emerald-700',
  warning: 'border-amber-300 dark:border-amber-700',
  error: 'border-red-400 dark:border-red-700',
};
const TONE_ICON: Record<Toast['tone'], string> = { info: 'ⓘ', success: '✓', warning: '▲', error: '⊗' };
const TONE_LABEL: Record<Toast['tone'], string> = { info: '알림', success: '완료', warning: '주의', error: '오류' };

function ToastItem({ toast }: { toast: Toast }) {
  const [paused, setPaused] = useState(false);
  // 정보는 5초, 동작이 있으면 8초 뒤에 사라지고, 오류는 닫을 때까지 남습니다(로드맵 편집기 정책안 18.5).
  useEffect(() => {
    if (toast.tone === 'error' || paused) return undefined;
    const timer = setTimeout(() => appStore.dismissToast(toast.id), toast.action ? 8000 : 5000);
    return () => clearTimeout(timer);
  }, [toast, paused]);

  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      className={`card pointer-events-auto border-l-4 p-3 text-sm ${TONE_CLASS[toast.tone]}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="flex items-start gap-2">
        <span aria-hidden="true" className="mt-0.5">
          {TONE_ICON[toast.tone]}
        </span>
        <div className="min-w-0 flex-1">
          <span className="sr-only">{TONE_LABEL[toast.tone]}: </span>
          {toast.text}
          <DetailList items={toast.details} max={5} />
          {toast.action ? (
            <button
              type="button"
              className="btn btn-secondary mt-2"
              onClick={() => {
                toast.action?.run();
                appStore.dismissToast(toast.id);
              }}
            >
              {toast.action.label}
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn-secondary min-h-6 px-1.5 py-0 text-xs"
          aria-label="알림 닫기"
          onClick={() => appStore.dismissToast(toast.id)}
        >
          ✕
        </button>
      </div>
    </div>
  );
}

export function Toasts() {
  const { toasts } = useAppState();
  return (
    <div
      role="region"
      aria-label="알림"
      className="pointer-events-none fixed right-4 bottom-20 z-50 sm:bottom-12 flex w-[min(28rem,calc(100%-2rem))] flex-col gap-2"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
