import { ChevronRight, CircleHelp } from 'lucide-react';
import { useState, type ReactNode } from 'react';

// 늘 보일 것과 필요할 때 볼 것을 나누는 부품(화면 규칙 3·4: 자주 고치는 것을 위에 두고, 나머지는 접고, 설명은 부르면 보임).

// 접고 편 것은 이 탭에서 기억합니다. 다른 노드를 골라도 펴 둔 칸은 펴져 있습니다.
const remembered = new Map<string, boolean>();

export function Fold({ id, title, note, defaultOpen = false, className = 'ps-fold', children }: { id: string; title: ReactNode; note?: ReactNode; defaultOpen?: boolean; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(() => remembered.get(id) ?? defaultOpen);
  return (
    <details
      className={className}
      data-fold={id}
      open={open}
      onToggle={(event) => {
        // 안에 든 접는 칸의 toggle은 여기까지 올라오지 않지만, 스스로의 것만 기억합니다.
        const next = event.currentTarget.open;
        remembered.set(id, next);
        setOpen(next);
      }}
    >
      <summary>
        <ChevronRight className="fold-mark size-3.5 shrink-0" aria-hidden="true" />
        <span className="fold-title">{title}</span>
        {note ? <span className="fold-note">{note}</span> : null}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

/** 칸의 설명: "?"를 눌러야 보입니다. 접혀 있어도 화면 낭독기는 aria-describedby로 읽습니다. */
export function useHint(label: string, id: string, hint: ReactNode): { readonly button: ReactNode; readonly text: ReactNode } {
  const [open, setOpen] = useState(false);
  if (!hint) return { button: null, text: null };
  return {
    button: (
      <button type="button" className="ps-hint-button" aria-label={`${label} 도움말`} aria-expanded={open} title={`${label} 도움말`} onClick={() => setOpen(!open)}>
        <CircleHelp className="size-3.5" aria-hidden="true" />
      </button>
    ),
    text: (
      <p id={id} className={open ? 'ps-field-hint' : 'sr-only'}>
        {hint}
      </p>
    ),
  };
}
