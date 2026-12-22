import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

// 패널 탭(WAI-ARIA APG의 tabs 패턴). ←·→(세로 탭은 ↑·↓)로 옮기고 바로 엽니다.

export interface PanelTab {
  readonly id: string;
  readonly label: ReactNode;
  /** 화면 낭독기가 읽을 이름(label이 아이콘일 때) */
  readonly name?: string;
  readonly content: ReactNode;
}

interface PanelTabsProps {
  readonly label: string;
  readonly tabs: readonly PanelTab[];
  readonly active: string;
  readonly onChange: (id: string) => void;
  readonly className?: string;
  readonly tabListClassName?: string;
  readonly tabClassName?: string;
  readonly panelClassName?: string;
  readonly trailing?: ReactNode;
}

export function PanelTabs({ label, tabs, active, onChange, className, tabListClassName, tabClassName, panelClassName, trailing }: PanelTabsProps) {
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = tabs.find((tab) => tab.id === active) ?? tabs[0];

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    onChange(tabs[next]!.id);
    refs.current[next]?.focus();
  };

  return (
    <div className={className}>
      <div className={tabListClassName}>
        <div role="tablist" aria-label={label} className="flex min-w-0 flex-1">
          {tabs.map((tab, index) => {
            const selected = tab.id === current?.id;
            return (
              <button
                key={tab.id}
                ref={(element) => {
                  refs.current[index] = element;
                }}
                type="button"
                role="tab"
                id={`${base}-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={selected ? `${base}-panel-${tab.id}` : undefined}
                aria-label={tab.name}
                tabIndex={selected ? 0 : -1}
                className={tabClassName}
                data-tab={tab.id}
                onClick={() => onChange(tab.id)}
                onKeyDown={(event) => onKey(event, index)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        {trailing}
      </div>
      {current ? (
        <div role="tabpanel" id={`${base}-panel-${current.id}`} aria-labelledby={`${base}-tab-${current.id}`} tabIndex={0} className={panelClassName}>
          {current.content}
        </div>
      ) : null}
    </div>
  );
}
