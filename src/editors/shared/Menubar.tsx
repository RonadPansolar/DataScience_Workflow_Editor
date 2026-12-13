import { Check, Circle } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isEnabled, type Command, type MenuDef } from './commands.ts';
import { ariaKeys, formatKeys } from './keys.ts';

// 포토샵식 메뉴 막대(WAI-ARIA APG의 menubar 패턴).
// ←·→로 메뉴 사이를, ↓·Enter·Space로 메뉴를 열고, 메뉴 안에서는 ↑·↓·Home·End, Esc로 닫습니다.

interface MenubarProps {
  readonly label: string;
  readonly menus: readonly MenuDef[];
  readonly commands: ReadonlyMap<string, Command>;
}

function enabledItems(menu: HTMLElement | null): HTMLElement[] {
  return menu ? [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')] : [];
}

export function Menubar({ label, menus, commands }: MenubarProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const topRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuRefs = useRef<(HTMLDivElement | null)[]>([]);
  const focusFirst = useRef<'first' | 'last' | null>(null);

  useEffect(() => {
    if (openIndex === null) return;
    const where = focusFirst.current;
    focusFirst.current = null;
    if (!where) return;
    const items = enabledItems(menuRefs.current[openIndex] ?? null);
    (where === 'last' ? items[items.length - 1] : items[0])?.focus();
  }, [openIndex]);

  useEffect(() => {
    if (openIndex === null) return;
    const onPointer = (event: PointerEvent) => {
      if (!barRef.current?.contains(event.target as Node)) setOpenIndex(null);
    };
    window.addEventListener('pointerdown', onPointer, true);
    return () => window.removeEventListener('pointerdown', onPointer, true);
  }, [openIndex]);

  const openMenu = (index: number, focus: 'first' | 'last' | null) => {
    if (openIndex === index) {
      // 이미 열린 메뉴: 바로 첫(마지막) 항목으로 옮깁니다.
      const items = enabledItems(menuRefs.current[index] ?? null);
      if (focus) (focus === 'last' ? items[items.length - 1] : items[0])?.focus();
      return;
    }
    focusFirst.current = focus;
    setActiveIndex(index);
    setOpenIndex(index);
  };

  const close = (returnFocus: boolean) => {
    const index = openIndex;
    setOpenIndex(null);
    if (returnFocus && index !== null) topRefs.current[index]?.focus();
  };

  const moveTop = (delta: number) => {
    const next = (activeIndex + delta + menus.length) % menus.length;
    setActiveIndex(next);
    if (openIndex !== null) openMenu(next, 'first');
    else topRefs.current[next]?.focus();
  };

  const onTopKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    switch (event.key) {
      case 'ArrowRight':
        event.preventDefault();
        moveTop(1);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        moveTop(-1);
        break;
      case 'ArrowDown':
      case 'Enter':
      case ' ':
        event.preventDefault();
        openMenu(index, 'first');
        break;
      case 'ArrowUp':
        event.preventDefault();
        openMenu(index, 'last');
        break;
      case 'Home':
        event.preventDefault();
        setActiveIndex(0);
        topRefs.current[0]?.focus();
        break;
      case 'End':
        event.preventDefault();
        setActiveIndex(menus.length - 1);
        topRefs.current[menus.length - 1]?.focus();
        break;
      case 'Escape':
        if (openIndex !== null) {
          event.preventDefault();
          close(true);
        }
        break;
    }
  };

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = enabledItems(event.currentTarget);
    const current = items.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => items[(i + items.length) % items.length]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(current + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(current - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        break;
      case 'End':
        event.preventDefault();
        focusAt(items.length - 1);
        break;
      case 'ArrowRight':
        event.preventDefault();
        moveTop(1);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        moveTop(-1);
        break;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case 'Tab':
        setOpenIndex(null);
        break;
    }
  };

  const runCommand = (command: Command) => {
    if (!isEnabled(command)) return;
    close(true);
    // 메뉴가 닫히고 포커스가 돌아간 뒤에 실행합니다(대화 상자가 포커스를 가져가도록).
    window.setTimeout(() => command.run(), 0);
  };

  return (
    <div ref={barRef} role="menubar" aria-label={label} className="ps-menubar">
      {menus.map((menu, index) => {
        const open = openIndex === index;
        const menuId = `menu-${menu.id}`;
        return (
          <div key={menu.id} role="none" className="relative">
            <button
              ref={(element) => {
                topRefs.current[index] = element;
              }}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls={open ? menuId : undefined}
              tabIndex={index === activeIndex ? 0 : -1}
              className={`ps-menubar-item ${open ? 'ps-menubar-item-open' : ''}`}
              onClick={() => (open ? close(false) : openMenu(index, null))}
              onPointerEnter={() => {
                if (openIndex !== null && openIndex !== index) openMenu(index, null);
              }}
              onKeyDown={(event) => onTopKey(event, index)}
            >
              {menu.label}
            </button>
            {open ? (
              <div
                id={menuId}
                ref={(element) => {
                  menuRefs.current[index] = element;
                }}
                role="menu"
                aria-label={menu.label}
                className="ps-menu"
                onKeyDown={onMenuKey}
              >
                {menu.entries.map((entry, i) => {
                  if (entry.type === 'separator') return <div key={`sep-${i}`} role="separator" className="ps-menu-separator" />;
                  if (entry.type === 'label')
                    return (
                      <div key={`label-${i}`} role="presentation" className="ps-menu-label">
                        {entry.text}
                      </div>
                    );
                  const command = commands.get(entry.id);
                  if (!command) return null;
                  const enabled = isEnabled(command);
                  const role = command.checked === undefined ? 'menuitem' : command.radio ? 'menuitemradio' : 'menuitemcheckbox';
                  return (
                    <button
                      key={command.id}
                      type="button"
                      role={role}
                      tabIndex={-1}
                      aria-checked={command.checked === undefined ? undefined : command.checked}
                      aria-disabled={enabled ? undefined : true}
                      aria-keyshortcuts={command.keys ? ariaKeys(command.keys) : undefined}
                      data-command={command.id}
                      className="ps-menu-item"
                      onClick={() => runCommand(command)}
                      onPointerEnter={(event) => event.currentTarget.focus()}
                    >
                      <span className="ps-menu-check" aria-hidden="true">
                        {command.checked ? command.radio ? <Circle className="size-2.5 fill-current" /> : <Check className="size-3.5" /> : null}
                      </span>
                      <span className="ps-menu-text">
                        <span>{command.label}</span>
                        {!enabled ? <span className="ps-menu-reason">{command.disabledReason}</span> : null}
                      </span>
                      {command.keys ? <kbd className="ps-menu-keys">{formatKeys(command.keys)}</kbd> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
