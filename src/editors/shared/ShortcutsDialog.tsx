import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Command } from './commands.ts';
import { formatKeys, fuzzyIncludes } from './keys.ts';

// 단축키 안내(로드맵 편집기 정책안 20.3): 명령 목록에서 만들므로 화면과 어긋나지 않습니다.

interface ShortcutsDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly commands: readonly Command[];
  /** mouse: 키가 아니라 마우스 조작이면 그 이름(예: 휠) */
  readonly extra?: readonly { readonly keys: string; readonly label: string; readonly group: string; readonly mouse?: string }[];
  readonly onClose: () => void;
  /** dark·light는 로드맵 편집기의 작업 공간 색, auto는 시스템 설정을 따르는 데이터베이스 편집기 */
  readonly theme?: 'dark' | 'light' | 'auto';
}

export function ShortcutsDialog({ open, title, commands, extra = [], onClose, theme = 'dark' }: ShortcutsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery('');
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const groups = useMemo(() => {
    const rows = [
      ...commands.filter((command) => command.keys).map((command) => ({ keys: command.keys!, label: command.label, group: command.group, reason: command.disabledReason ?? null, mouse: null })),
      ...extra.map((row) => ({ ...row, reason: null, mouse: row.mouse ?? null })),
    ].filter((row) => fuzzyIncludes(`${row.label} ${row.group} ${row.mouse ?? row.keys}`, query));
    const map = new Map<string, typeof rows>();
    for (const row of rows) map.set(row.group, [...(map.get(row.group) ?? []), row]);
    return [...map.entries()];
  }, [commands, extra, query]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="shortcuts-title"
      className={`shortcuts-dialog palette-${theme}`}
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="shortcuts-head">
        <h2 id="shortcuts-title" className="text-base font-semibold">
          {title}
        </h2>
        <button type="button" className="shortcuts-close" aria-label="닫기" onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <input
        type="search"
        aria-label="단축키 찾기"
        placeholder="동작이나 키로 찾기"
        className="palette-input shortcuts-search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="shortcuts-body">
        {groups.map(([group, rows]) => (
          <section key={group} aria-label={group} className="shortcuts-group">
            <h3 className="shortcuts-group-title">{group}</h3>
            <table className="shortcuts-table">
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.group}-${row.label}-${row.keys}`}>
                    <td>
                      {row.label}
                      {row.reason ? <span className="shortcuts-reason"> · {row.reason}</span> : null}
                    </td>
                    <td className="text-right">
                      <kbd>{row.mouse ?? formatKeys(row.keys)}</kbd>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        {groups.length === 0 ? <p className="palette-empty">맞는 단축키가 없습니다.</p> : null}
      </div>
    </dialog>
  );
}
