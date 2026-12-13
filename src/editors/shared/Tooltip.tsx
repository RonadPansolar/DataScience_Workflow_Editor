import { useEffect, useId, useState, type CSSProperties, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import { formatKeys } from './keys.ts';

// 툴팁(로드맵 편집기 정책안 20.2): 포인터는 0.5초 뒤, 키보드 포커스는 바로 뜹니다.
// Esc로 닫고, 툴팁 위로 포인터를 옮겨도 사라지지 않으며, 떠나기 전에는 스스로 사라지지 않습니다(WCAG 1.4.13).

export interface TriggerProps {
  'aria-describedby': string;
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: () => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
}

export interface TooltipProps {
  readonly label: string;
  readonly keys?: string | undefined;
  readonly description?: string | undefined;
  readonly reason?: string | null | undefined;
  readonly side?: 'right' | 'bottom' | 'top';
  readonly theme?: 'dark' | 'light';
  readonly children: (trigger: TriggerProps) => ReactNode;
}

// 툴팁마다 하나씩 쓰는 타이머(렌더와 상관없는 값이라 모듈 안에 둡니다)
const timers = new Map<string, number>();

function clearTimer(id: string): void {
  const timer = timers.get(id);
  if (timer !== undefined) window.clearTimeout(timer);
  timers.delete(id);
}

function placeFor(element: HTMLElement, side: 'right' | 'bottom' | 'top'): CSSProperties {
  const rect = element.getBoundingClientRect();
  if (side === 'right') return { left: rect.right + 8, top: rect.top + rect.height / 2 };
  if (side === 'top') return { left: Math.max(8, rect.left), bottom: window.innerHeight - rect.top + 6 };
  return { left: Math.min(Math.max(8, rect.left), window.innerWidth - 300), top: rect.bottom + 6 };
}

export function Tooltip({ label, keys, description, reason, side = 'bottom', theme = 'dark', children }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({});

  useEffect(() => () => clearTimer(id), [id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  const show = (element: HTMLElement, delay: number) => {
    clearTimer(id);
    timers.set(
      id,
      window.setTimeout(() => {
        setPosition(placeFor(element, side));
        setOpen(true);
      }, delay),
    );
  };

  const hide = () => {
    clearTimer(id);
    timers.set(
      id,
      window.setTimeout(() => setOpen(false), 150),
    );
  };

  const trigger: TriggerProps = {
    'aria-describedby': id,
    onPointerEnter: (event) => show(event.currentTarget, 500),
    onPointerLeave: hide,
    onFocus: (event) => {
      if (event.currentTarget.matches(':focus-visible')) show(event.currentTarget, 0);
    },
    onBlur: hide,
  };

  return (
    <>
      {children(trigger)}
      <div
        id={id}
        role="tooltip"
        hidden={!open}
        className={`editor-tooltip editor-tooltip-${theme} ${side === 'right' ? 'editor-tooltip-right' : ''}`}
        style={position}
        onPointerEnter={() => clearTimer(id)}
        onPointerLeave={hide}
      >
        <span className="font-semibold">{label}</span>
        {keys ? <kbd className="editor-tooltip-keys">{formatKeys(keys)}</kbd> : null}
        {description ? <span className="editor-tooltip-desc">{description}</span> : null}
        {reason ? <span className="editor-tooltip-reason">쓸 수 없음: {reason}</span> : null}
      </div>
    </>
  );
}
