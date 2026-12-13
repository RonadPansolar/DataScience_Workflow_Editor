import { Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { isEnabled, type Command } from './commands.ts';
import { formatKeys, fuzzyIncludes } from './keys.ts';

// 명령 팔레트(로드맵 편집기 정책안 15.4): 모든 명령을 이름·초성으로 찾아 실행합니다.
// 쓸 수 없는 명령도 목록에 두고 까닭을 함께 보여, 어떤 기능이 있는지 한눈에 알게 합니다.

export interface PaletteItem {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly keys?: string | undefined;
  readonly detail?: string | undefined;
  readonly disabledReason?: string | null | undefined;
  readonly run: () => void;
}

export function commandItems(commands: readonly Command[]): PaletteItem[] {
  return commands.map((command) => ({
    id: command.id,
    label: command.checked === undefined ? command.label : `${command.label} ${command.checked ? '(켜짐)' : '(꺼짐)'}`,
    group: command.group,
    keys: command.keys,
    detail: command.description,
    disabledReason: isEnabled(command) ? null : command.disabledReason,
    run: command.run,
  }));
}

interface PaletteProps {
  readonly open: boolean;
  readonly title: string;
  readonly placeholder: string;
  readonly items: readonly PaletteItem[];
  readonly emptyText: string;
  readonly onClose: () => void;
  /** dark·light는 로드맵 편집기의 작업 공간 색, auto는 시스템 설정을 따르는 데이터베이스 편집기 */
  readonly theme?: 'dark' | 'light' | 'auto';
  /** 목록 수 제한(파일 찾기처럼 많을 때) */
  readonly limit?: number;
}

export function CommandPalette({ open, title, placeholder, items, emptyText, onClose, theme = 'dark', limit = 200 }: PaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery('');
      setActive(0);
      dialog.showModal();
      inputRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const filtered = useMemo(
    () => items.filter((item) => fuzzyIncludes(`${item.label} ${item.group} ${item.detail ?? ''}`, query)).slice(0, limit),
    [items, query, limit],
  );
  const activeIndex = Math.min(active, Math.max(0, filtered.length - 1));
  const activeItem = filtered[activeIndex];

  useEffect(() => {
    if (!open || !activeItem) return;
    document.getElementById(`${listId}-${activeItem.id}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeItem, listId]);

  const choose = (item: PaletteItem | undefined) => {
    if (!item || item.disabledReason) return;
    onClose();
    window.setTimeout(() => item.run(), 0);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label={title}
      className={`palette palette-${theme}`}
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <div className="palette-search">
        <Search className="size-4 shrink-0 opacity-70" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeItem ? `${listId}-${activeItem.id}` : undefined}
          aria-autocomplete="list"
          aria-label={title}
          placeholder={placeholder}
          value={query}
          className="palette-input"
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((value) => Math.min(value + 1, filtered.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((value) => Math.max(value - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              choose(activeItem);
            }
          }}
        />
      </div>
      <ul id={listId} role="listbox" aria-label={`${title} 결과`} className="palette-list">
        {filtered.map((item, index) => (
          <li
            key={item.id}
            id={`${listId}-${item.id}`}
            role="option"
            aria-selected={index === activeIndex}
            aria-disabled={item.disabledReason ? true : undefined}
            className="palette-option"
            onPointerMove={() => setActive(index)}
            onClick={() => choose(item)}
          >
            <span className="palette-option-main">
              <span className="palette-option-label">{item.label}</span>
              <span className="palette-option-group">{item.group}</span>
            </span>
            {item.disabledReason ? <span className="palette-option-reason">{item.disabledReason}</span> : item.detail ? <span className="palette-option-detail">{item.detail}</span> : null}
            {item.keys ? <kbd className="palette-option-keys">{formatKeys(item.keys)}</kbd> : null}
          </li>
        ))}
      </ul>
      {filtered.length === 0 ? <p className="palette-empty">{emptyText}</p> : null}
      <p className="palette-hint">↑↓ 고르기 · Enter 실행 · Esc 닫기 · 초성(예: ㄷㅇㅌ)으로도 찾습니다</p>
    </dialog>
  );
}
