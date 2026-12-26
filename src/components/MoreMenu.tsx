import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

// 가끔 쓰는 일을 모아 두는 "더 보기"(화면 규칙 4). 안에는 보통 단추와 링크를 그대로 넣습니다.
// 고르거나, Esc를 누르거나, 바깥을 누르거나, 포커스가 나가면 닫힙니다.

export function MoreMenu({ label = '더 보기', className = 'btn btn-secondary', align = 'right', children, testId }: { label?: string; className?: string; align?: 'left' | 'right'; children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return (
    <div
      ref={root}
      className="more"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button ref={button} type="button" className={className} aria-expanded={open} aria-controls={open ? panelId : undefined} data-testid={testId} onClick={() => setOpen(!open)}>
        {label}
        <ChevronDown className="size-3.5" aria-hidden="true" />
      </button>
      {open ? (
        <div id={panelId} className={`more-panel ${align === 'left' ? 'is-left' : ''}`} onClick={(event) => (event.target as HTMLElement).closest('a, button') && setOpen(false)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
