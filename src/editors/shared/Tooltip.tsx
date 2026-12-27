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
  /** 글이 여러 줄인 상자(까닭 목록 등). 바로 아래에 넓게 보입니다. */
  readonly content?: ReactNode;
  readonly keys?: string | undefined;
  readonly description?: string | undefined;
  readonly reason?: string | null | undefined;
  readonly side?: 'right' | 'bottom' | 'top';
  readonly theme?: 'dark' | 'light';
  /** showNow: 눌렀을 때 기다리지 않고 보이기. 커서를 올릴 수 없는 터치 화면에서 씁니다. */
  readonly children: (trigger: TriggerProps, showNow: (element: HTMLElement) => void) => ReactNode;
}

// 툴팁마다 하나씩 쓰는 타이머(렌더와 상관없는 값이라 모듈 안에 둡니다)
const timers = new Map<string, number>();

function clearTimer(id: string): void {
  const timer = timers.get(id);
  if (timer !== undefined) window.clearTimeout(timer);
  timers.delete(id);
}

function placeFor(element: HTMLElement, side: 'right' | 'bottom' | 'top', width: number): CSSProperties {
  const rect = element.getBoundingClientRect();
  if (side === 'right') return { left: rect.right + 8, top: rect.top + rect.height / 2 };
  if (side === 'top') return { left: Math.max(8, rect.left), bottom: window.innerHeight - rect.top + 6 };
  // 왼쪽 끝은 창 밖으로 나가지 않게, 창이 좁으면 8px에 맞춥니다.
  return { left: Math.max(8, Math.min(rect.left, window.innerWidth - width)), top: rect.bottom + 6 };
}

export function Tooltip({ label, content, keys, description, reason, side = 'bottom', theme = 'dark', children }: TooltipProps) {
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
        // 긴 상자가 창 아래로 잘릴 자리면 위에 보입니다.
        const above = Boolean(content) && element.getBoundingClientRect().bottom + 200 > window.innerHeight;
        setPosition(placeFor(element, above ? 'top' : side, content ? 400 : 300));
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
      {children(trigger, (element) => show(element, 0))}
      <div
        id={id}
        role="tooltip"
        hidden={!open}
        className={`editor-tooltip editor-tooltip-${theme} ${side === 'right' ? 'editor-tooltip-right' : ''} ${content ? 'editor-tooltip-wide' : ''}`}
        style={position}
        onPointerEnter={() => clearTimer(id)}
        onPointerLeave={hide}
      >
        <span className="font-semibold">{label}</span>
        {content}
        {keys ? <kbd className="editor-tooltip-keys">{formatKeys(keys)}</kbd> : null}
        {description ? <span className="editor-tooltip-desc">{description}</span> : null}
        {reason ? <span className="editor-tooltip-reason">쓸 수 없음: {reason}</span> : null}
      </div>
    </>
  );
}
