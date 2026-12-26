import { useId, useState } from 'react';
import { appStore } from '../app/store.ts';
import { SUMMARY_PATTERN } from '../core/bundle/summary.ts';
import { tidyInput } from '../editors/shared/tidy-input.ts';

// 새 편집 묶음 만들기(데이터베이스 편집기 정책 12.1: 한국어 이름 + 영문 요약, 브랜치 content/<날짜>-<요약>).

const STYLE = {
  app: {
    input: 'input w-full max-w-md',
    label: 'mb-1 block text-sm font-medium',
    button: 'btn btn-primary',
    hint: 'muted mt-1 text-xs',
    error: 'mt-1 text-xs text-red-800 dark:text-red-200',
  },
  obs: { input: 'obs-input', label: 'obs-field-label', button: 'obs-button obs-button-primary', hint: 'obs-hint', error: 'obs-hint obs-error' },
} as const;

export function BundleCreateForm({ variant = 'app', disabledReason = null, onCreated }: { variant?: 'app' | 'obs'; disabledReason?: string | null; onCreated?: () => void }) {
  const id = useId();
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const style = STYLE[variant];
  const nameError = name.trim() === '' ? '이름을 적으세요(예: 데이터 탐색 다듬기).' : name.trim().length > 80 ? '이름은 80자까지 씁니다.' : null;
  const summaryError =
    summary === ''
      ? '영문 요약을 적으세요(예: explore-data).'
      : !SUMMARY_PATTERN.test(summary)
        ? '영문 소문자·숫자·하이픈만 씁니다(예: explore-data). 브랜치 이름에 들어갑니다.'
        : summary.length > 40
          ? '영문 요약은 40자까지 씁니다.'
          : null;

  async function submit() {
    setTouched(true);
    if (nameError || summaryError || disabledReason) return;
    setBusy(true);
    const created = await appStore.createEditBundle(name, summary);
    setBusy(false);
    if (created) {
      setName('');
      setSummary('');
      setTouched(false);
      onCreated?.();
    }
  }

  return (
    <form
      className="grid gap-3"
      data-testid="bundle-create"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      noValidate
    >
      <div>
        <label className={style.label} htmlFor={`${id}-name`}>
          편집 묶음 이름
        </label>
        <input
          id={`${id}-name`}
          className={style.input}
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={touched && nameError ? true : undefined}
          aria-describedby={`${id}-name-hint`}
        />
        <p id={`${id}-name-hint`} className={touched && nameError ? style.error : style.hint}>
          {touched && nameError ? nameError : '이 묶음에서 하는 일을 한국어로 적습니다. Pull Request 본문에 들어갑니다.'}
        </p>
      </div>
      <div>
        <label className={style.label} htmlFor={`${id}-summary`}>
          영문 요약
        </label>
        <input
          id={`${id}-summary`}
          className={style.input}
          value={summary}
          maxLength={40}
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => setSummary(tidyInput(event.target, (text) => text.toLowerCase().replace(/[\s_]+/g, '-')))}
          aria-invalid={touched && summaryError ? true : undefined}
          aria-describedby={`${id}-summary-hint`}
        />
        <p id={`${id}-summary-hint`} className={touched && summaryError ? style.error : style.hint}>
          {touched && summaryError ? summaryError : '브랜치 content/<날짜>-<영문 요약>과 커밋 제목에 씁니다(예: explore-data).'}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={style.button} aria-disabled={busy || disabledReason ? true : undefined} disabled={busy}>
          편집 묶음 만들기
        </button>
        {disabledReason ? <span className={style.hint}>{disabledReason}</span> : null}
      </div>
    </form>
  );
}
