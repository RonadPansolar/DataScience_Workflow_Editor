import type { LoadStep } from '../core/source/types.ts';
import type { Task } from '../app/store.ts';

const STEPS: Record<'github' | 'zip', { step: LoadStep; label: string }[]> = {
  github: [
    { step: 'commit', label: '기준 커밋 확인' },
    { step: 'tree', label: '파일 목록 받기' },
    { step: 'files', label: '파일 받고 해시 대조' },
  ],
  zip: [
    { step: 'read-zip', label: 'zip 목록 검사' },
    { step: 'hash', label: '파일 풀고 해시 계산' },
  ],
};

/** 오래 걸리는 불러오기·내보내기의 단계와 진행률, 취소(로드맵 편집기 정책안 18.6). 일이 단계 목록을 넘기면 그것을 씁니다. */
export function ProgressPanel({ task, onCancel }: { task: Task; onCancel: () => void }) {
  const kind = task.kind === 'github' || task.kind === 'zip' ? task.kind : null;
  const steps: readonly { step: string; label: string }[] = task.progress?.steps ?? (kind ? STEPS[kind] : []);
  const currentIndex = task.progress?.step === 'done' ? steps.length : steps.findIndex((item) => item.step === task.progress?.step);
  const done = task.progress?.done;
  const total = task.progress?.total;

  return (
    <section aria-labelledby="progress-title" aria-busy="true" className="card border-teal-300 dark:border-teal-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="progress-title" className="text-lg font-semibold">
          {task.label} 중
        </h2>
        {task.cancel && task.progress?.step !== 'save' && task.progress?.step !== 'done' ? (
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            취소
          </button>
        ) : null}
      </div>
      {steps.length > 0 ? (
        <ol className="mt-3 space-y-1 text-sm">
          {steps.map((item, index) => {
            const state = currentIndex < 0 ? 'wait' : index < currentIndex ? 'done' : index === currentIndex ? 'run' : 'wait';
            return (
              <li key={item.step} className="flex items-center gap-2">
                <span aria-hidden="true" className="w-4 text-center">
                  {state === 'done' ? '✓' : state === 'run' ? '…' : '·'}
                </span>
                <span className={state === 'wait' ? 'muted' : ''}>
                  {item.label}
                  <span className="sr-only">{state === 'done' ? ' (끝)' : state === 'run' ? ' (진행 중)' : ' (기다림)'}</span>
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
      {typeof done === 'number' && typeof total === 'number' && total > 0 ? (
        <div className="mt-3">
          <progress className="h-2 w-full accent-teal-700" max={total} value={done} aria-label={`${task.label} 진행률`} />
          <p className="muted mt-1 text-sm">
            {done} / {total}
          </p>
        </div>
      ) : null}
    </section>
  );
}
