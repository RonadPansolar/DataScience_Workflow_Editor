import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { PHASE_INFO, PHASES, type RoadmapFile, type RoadmapFileNode } from '../../core/roadmap/schema.ts';
import { fuzzyIncludes } from '../shared/keys.ts';

// 노드 고르기 칸(엣지 잇기 창과 엣지 패널의 출발·도착).
// 브라우저의 <select>는 친 글자가 보이지 않고 앞머리 영문만 찾으므로, 명령 팔레트(정책안 15.4)와 같은
// combobox + listbox로 둡니다. 이름·id·초성·조합 중인 한글로 찾고, 띄어 쓴 낱말은 차례와 상관없이 맞춥니다.

export interface NodePickerOption {
  readonly id: string;
  /** 보이는 이름(작업·단계는 라이브러리 제목) */
  readonly title: string;
  /** 단계, 작업, 판단, 최종 산출물 */
  readonly kind: string;
  /** 묶음 머리(단계 이름). 같은 머리가 이어지면 한 번만 보입니다. */
  readonly group: string;
}

export function optionLabel(option: NodePickerOption): string {
  return option.title && option.title !== option.id ? `${option.title} (${option.id})` : option.id;
}

export function filterOptions(options: readonly NodePickerOption[], query: string): NodePickerOption[] {
  return options.filter((option) => fuzzyIncludes(`${option.title} ${option.id} ${option.kind} ${option.group}`, query));
}

export function NodePicker({
  id,
  options,
  value,
  onChange,
  labelledBy,
  className = 'input w-full',
  testId,
}: {
  id?: string;
  options: readonly NodePickerOption[];
  value: string;
  onChange: (value: string) => void;
  /** 이름표 요소의 id(없으면 id로 이어진 <label>을 씁니다) */
  labelledBy?: string;
  className?: string;
  testId?: string;
}) {
  const autoId = useId();
  const inputId = id ?? `${autoId}-input`;
  const listId = `${autoId}-list`;
  const hintId = `${autoId}-hint`;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** null이면 고른 값의 이름을 보이고, 글자를 치기 시작하면 친 글자를 그대로 보입니다. */
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const selected = options.find((option) => option.id === value);
  const shown = query === null ? options : filterOptions(options, query);
  const activeIndex = Math.min(active, Math.max(0, shown.length - 1));
  const activeOption = open ? shown[activeIndex] : undefined;
  const optionId = (option: NodePickerOption) => `${autoId}-opt-${option.id}`;

  const openList = () => {
    if (open) return;
    setOpen(true);
    const index = query === null ? options.findIndex((option) => option.id === value) : 0;
    setActive(Math.max(0, index));
  };
  const close = () => {
    setOpen(false);
    setQuery(null);
  };
  const commit = (option: NodePickerOption | undefined) => {
    if (option && option.id !== value) onChange(option.id);
    close();
  };

  // 고른 줄이 목록 밖으로 나가지 않게 따라갑니다.
  useEffect(() => {
    if (!open || !activeOption) return;
    const row = listRef.current?.querySelector(`[id="${CSS.escape(optionId(activeOption))}"]`);
    if (row instanceof HTMLElement) row.scrollIntoView({ block: 'nearest' });
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 한글을 조합하는 동안의 Enter·화살표는 조합에 맡깁니다(정책안 17.4).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return openList();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(Math.min(Math.max(activeIndex + step, 0), Math.max(0, shown.length - 1)));
    } else if ((event.key === 'Home' || event.key === 'End') && open && query === null) {
      event.preventDefault();
      setActive(event.key === 'Home' ? 0 : Math.max(0, shown.length - 1));
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      if (!open) return;
      event.preventDefault();
      const step = event.key === 'PageDown' ? 8 : -8;
      setActive(Math.min(Math.max(activeIndex + step, 0), Math.max(0, shown.length - 1)));
    } else if (event.key === 'Enter') {
      // 목록이 열려 있으면 Enter는 고르기이고 창의 확인이 아닙니다.
      if (!open) return;
      event.preventDefault();
      if (shown.length > 0) commit(activeOption);
    } else if (event.key === 'Escape') {
      // 목록만 닫고 창은 그대로 둡니다. 친 글자는 버리고 고른 값으로 돌아갑니다.
      if (!open && query === null) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') {
      // 글자를 쳐서 거른 뒤 Tab으로 나가면 밝힌 줄을 고릅니다.
      if (open && query !== null && query.trim() && shown.length > 0) commit(activeOption);
    }
  };

  const groups = useMemo(() => {
    const rows: { option: NodePickerOption; index: number; header: string | null }[] = [];
    let last: string | null = null;
    shown.forEach((option, index) => {
      rows.push({ option, index, header: option.group !== last ? option.group : null });
      last = option.group;
    });
    return rows;
  }, [shown]);

  return (
    <div className="node-picker" data-open={open || undefined}>
      <div className="node-picker-field">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={activeOption ? optionId(activeOption) : undefined}
          aria-labelledby={labelledBy}
          aria-describedby={hintId}
          className={`${className} node-picker-input`}
          placeholder="이름·id·초성으로 찾기"
          value={query ?? (selected ? optionLabel(selected) : value)}
          data-value={value}
          data-testid={testId}
          onFocus={(event) => event.currentTarget.select()}
          onClick={openList}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          onBlur={close}
        />
        <button
          type="button"
          tabIndex={-1}
          className="node-picker-toggle"
          aria-label={open ? '목록 닫기' : '목록 열기'}
          onMouseDown={(event) => {
            // 입력란의 포커스를 지킵니다(blur로 닫히지 않게).
            event.preventDefault();
            inputRef.current?.focus();
            if (open) close();
            else openList();
          }}
        >
          <span aria-hidden="true">▾</span>
        </button>
      </div>
      <p id={hintId} className="sr-only">
        글자를 치면 이름, id, 초성으로 거릅니다. 위아래 화살표로 고르고 Enter로 정합니다. Esc는 목록을 닫습니다.
      </p>
      {open ? (
        <ul ref={listRef} id={listId} role="listbox" aria-label="노드" className="node-picker-list">
          {groups.map(({ option, index, header }) => (
            <li key={option.id} role="presentation">
              {header ? (
                <div className="node-picker-group" aria-hidden="true">
                  {header}
                </div>
              ) : null}
              <div
                id={optionId(option)}
                role="option"
                aria-selected={index === activeIndex}
                data-current={option.id === value || undefined}
                data-node-option={option.id}
                className="node-picker-option"
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => index !== activeIndex && setActive(index)}
                onClick={() => commit(option)}
              >
                <span className="node-picker-title">{option.title || option.id}</span>
                <span className="node-picker-meta">
                  {option.kind} · {option.id}
                  {option.id === value ? ' · 지금 값' : ''}
                </span>
              </div>
            </li>
          ))}
          {shown.length === 0 ? (
            <li role="presentation" className="node-picker-empty">
              맞는 노드가 없습니다. 이름 일부, id 일부(예: dec, deploy), 초성(예: ㅂㅍ)으로 찾아 보세요.
            </li>
          ) : null}
        </ul>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {open && query !== null ? `맞는 노드 ${shown.length}개` : ''}
      </p>
    </div>
  );
}

const KIND: Record<RoadmapFileNode['type'], string> = { phase: '단계', task: '작업', decision: '판단', deliverable: '최종 산출물' };

/** 로드맵 파일의 노드를 단계 차례(단계 → 그 단계의 작업·판단), 끝에 최종 산출물로 늘어놓습니다. */
export function nodePickerOptions(file: RoadmapFile, titleOf?: (id: string) => string): NodePickerOption[] {
  const titled = (node: RoadmapFileNode): string => {
    const own = 'title' in node && node.title ? node.title : node.type === 'phase' ? PHASE_INFO[node.phase].title : '';
    const fromView = titleOf?.(node.id);
    return fromView && fromView !== node.id ? fromView : own || node.id;
  };
  const rows: NodePickerOption[] = [];
  for (const phase of PHASES) {
    const phaseNode = file.nodes.find((node) => node.type === 'phase' && node.phase === phase);
    if (!phaseNode) continue;
    const group = `${PHASES.indexOf(phase) + 1}. ${PHASE_INFO[phase].title}`;
    rows.push({ id: phaseNode.id, title: titled(phaseNode), kind: KIND.phase, group });
    for (const node of file.nodes) {
      if ((node.type === 'task' || node.type === 'decision') && node.parent === phaseNode.id) rows.push({ id: node.id, title: titled(node), kind: KIND[node.type], group });
    }
  }
  for (const node of file.nodes) if (node.type === 'deliverable') rows.push({ id: node.id, title: titled(node), kind: KIND.deliverable, group: '최종 산출물' });
  // 위 차례에 들지 않은 노드(부모가 없는 판단 같은 깨진 파일)도 고를 수 있게 끝에 둡니다.
  for (const node of file.nodes) if (!rows.some((row) => row.id === node.id)) rows.push({ id: node.id, title: titled(node), kind: KIND[node.type], group: '그 밖' });
  return rows;
}
