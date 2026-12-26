import { useId, useRef, useState, type ReactNode } from 'react';
import { Fold } from '../editors/shared/Fold.tsx';

export function ScreenHeader({ title, description }: { title: string; description?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 id="main-heading" tabIndex={-1} className="text-2xl font-bold tracking-tight">
        {title}
      </h1>
      {description ? <p className="muted mt-1 max-w-3xl text-sm">{description}</p> : null}
    </header>
  );
}

export function Card({
  title,
  children,
  actions,
  headingLevel = 2,
  labelledBy,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  headingLevel?: 2 | 3;
  labelledBy?: string;
}) {
  const generated = useId();
  const headingId = labelledBy ?? `card-${generated}`;
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className="card" aria-labelledby={headingId}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <Heading id={headingId} className="text-lg font-semibold">
          {title}
        </Heading>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** 제목 줄을 눌러 펴는 카드. 늘 볼 필요가 없는 것에 씁니다. */
export function FoldCard({ id, title, note, defaultOpen, children }: { id: string; title: string; note?: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <section className="card py-3" aria-label={title}>
      <Fold id={id} className="fold" title={<h2 className="text-base font-semibold">{title}</h2>} note={note} {...(defaultOpen ? { defaultOpen } : {})}>
        {children}
      </Fold>
    </section>
  );
}

export type Tone = 'ok' | 'warn' | 'error' | 'info' | 'plain';

const TONE_ICON: Record<Tone, string> = { ok: '✓', warn: '▲', error: '⊗', info: 'ⓘ', plain: '' };

export function StatusChip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`chip chip-${tone}`}>
      {TONE_ICON[tone] ? <span aria-hidden="true">{TONE_ICON[tone]}</span> : null}
      {children}
    </span>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="btn-link" href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="sr-only">(새 탭에서 열림)</span>
    </a>
  );
}

export function CopyButton({ text, label = '복사' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={() => {
        void navigator.clipboard
          .writeText(text)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => setCopied(false));
      }}
    >
      {copied ? '복사함' : label}
    </button>
  );
}

/** 숨긴 파일 입력을 여는 단추. 고른 파일 하나를 onFile로 넘깁니다. */
export function FilePickerButton({
  label,
  accept,
  onFile,
  disabled,
  variant = 'secondary',
  describedBy,
}: {
  label: string;
  accept: string;
  onFile: (file: File) => void;
  disabled?: boolean;
  variant?: 'primary' | 'secondary';
  describedBy?: string | undefined;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={`btn btn-${variant}`} disabled={disabled} aria-describedby={describedBy} onClick={() => inputRef.current?.click()}>
        {label}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onFile(file);
        }}
      />
    </>
  );
}

export function DetailList({ items, max = 10 }: { items: readonly string[]; max?: number }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, max);
  return (
    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm break-all">
      {shown.map((item, index) => (
        <li key={`${index}-${item}`}>{item}</li>
      ))}
      {items.length > max ? <li>…그 밖에 {items.length - max}개</li> : null}
    </ul>
  );
}
