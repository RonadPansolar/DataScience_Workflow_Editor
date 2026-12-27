import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// 가끔 쓰는 일을 모아 두는 "더 보기"(화면 규칙 4). 안에는 보통 단추와 링크를 그대로 넣습니다.
// 고르거나, Esc를 누르거나, 바깥을 누르거나, 포커스가 나가면 닫힙니다.
// 목록은 창의 맨 위 층(popover)에 그립니다. 표나 패널처럼 넘치는 것을 자르는 칸 안에 있어도 잘리지 않고, 그 칸에 스크롤이 생기지 않습니다.

const GAP = 4;
const EDGE = 8;

/** 단추 바로 아래(자리가 없으면 위)에 놓습니다. 단추가 스크롤되어 보이지 않으면 false */
function place(button: HTMLElement, panel: HTMLElement, align: 'left' | 'right'): boolean {
  const at = button.getBoundingClientRect();
  // 단추를 자르는 칸 밖으로 넘어갔는지 봅니다.
  for (let box = button.parentElement; box; box = box.parentElement) {
    if (getComputedStyle(box).overflowY === 'visible') continue;
    const view = box.getBoundingClientRect();
    if (at.bottom <= view.top || at.top >= view.bottom) return false;
  }
  panel.style.maxHeight = '';
  const { width, height } = panel.getBoundingClientRect();
  const below = window.innerHeight - at.bottom - GAP - EDGE;
  const above = at.top - GAP - EDGE;
  const up = height > below && above > below;
  const room = up ? above : below;
  const left = align === 'left' ? at.left : at.right - width;
  panel.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE))}px`;
  panel.style.top = `${up ? at.top - GAP - Math.min(height, room) : at.bottom + GAP}px`;
  if (height > room) panel.style.maxHeight = `${Math.max(room, 80)}px`;
  return true;
}

export function MoreMenu({ label = '더 보기', className = 'btn btn-secondary', align = 'right', children, testId }: { label?: string; className?: string; align?: 'left' | 'right'; children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return;
    const [from, box] = [button.current, panel.current];
    box.showPopover();
    place(from, box, align);
    const follow = () => {
      if (!place(from, box, align)) setOpen(false);
    };
    const scrolled = (event: Event) => {
      if (event.target !== box) follow();
    };
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', scrolled, true);
    return () => {
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', scrolled, true);
    };
  }, [open, align]);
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
        <div ref={panel} id={panelId} popover="manual" className="more-panel" onClick={(event) => (event.target as HTMLElement).closest('a, button') && setOpen(false)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
