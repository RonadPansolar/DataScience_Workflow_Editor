import { CircleAlert, Download, Eye, GitCompare, Keyboard, PanelLeftClose, PanelLeftOpen, Pencil, Redo2, Undo2 } from 'lucide-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Command } from '../shared/commands.ts';
import { ariaKeys, formatKeys } from '../shared/keys.ts';
import { Tooltip } from '../shared/Tooltip.tsx';
import type { ViewMode } from './Canvas.tsx';
import { ACTION_TOOLS, TOOLS, type ToolDef, type ToolId } from './tools.ts';

/* ------------------------------------------------------------------ */
/* 도구 상자(정책안 15.1, 포토샵의 도구 패널)                              */
/* ------------------------------------------------------------------ */

interface ToolboxProps {
  readonly tool: ToolId;
  readonly onTool: (tool: ToolId) => void;
  readonly expanded: boolean;
  readonly onExpanded: (expanded: boolean) => void;
  readonly showGrid: boolean;
  readonly onGrid: () => void;
  readonly showMinimap: boolean;
  readonly onMinimap: () => void;
  readonly onDisabled: (label: string, reason: string) => void;
  readonly onShortcuts: () => void;
  /** 자동 배치(이 단계 자동 배치, Shift+L). 쓸 수 없으면 그 까닭 */
  readonly autoLayoutReason: string | null;
  readonly onAutoLayout: () => void;
}

interface ToolButton {
  readonly key: string;
  readonly label: string;
  readonly keys: string;
  readonly icon: ToolDef['icon'];
  readonly description: string;
  readonly disabledReason: string | null;
  readonly pressed: boolean;
  readonly onClick: () => void;
  readonly separatorBefore?: boolean;
}

export function Toolbox(props: ToolboxProps) {
  const buttons: ToolButton[] = [
    ...TOOLS.map((tool, index) => ({
      key: tool.id,
      label: tool.label,
      keys: tool.keys,
      icon: tool.icon,
      description: tool.description,
      disabledReason: tool.disabledReason,
      pressed: props.tool === tool.id,
      onClick: () => props.onTool(tool.id),
      separatorBefore: index === 2,
    })),
    {
      key: 'auto-layout',
      ...ACTION_TOOLS.autoLayout,
      disabledReason: props.autoLayoutReason,
      pressed: false,
      onClick: props.onAutoLayout,
      separatorBefore: true,
    },
    { key: 'grid', ...ACTION_TOOLS.grid, disabledReason: null, pressed: props.showGrid, onClick: props.onGrid },
    { key: 'minimap', ...ACTION_TOOLS.minimap, disabledReason: null, pressed: props.showMinimap, onClick: props.onMinimap },
  ];
  const tail: ToolButton[] = [
    {
      key: 'expand',
      label: props.expanded ? '도구 상자 좁히기' : '도구 상자 넓히기',
      keys: '',
      icon: props.expanded ? PanelLeftClose : PanelLeftOpen,
      description: '도구 이름과 단축키를 아이콘 옆에 글로 보입니다.',
      disabledReason: null,
      pressed: props.expanded,
      onClick: () => props.onExpanded(!props.expanded),
    },
    {
      key: 'shortcuts',
      label: '단축키 안내',
      keys: 'Mod+Shift+/',
      icon: Keyboard,
      description: '지금 쓸 수 있는 단축키를 모두 봅니다.',
      disabledReason: null,
      pressed: false,
      onClick: props.onShortcuts,
    },
  ];
  const all = [...buttons, ...tail];
  const [focusIndex, setFocusIndex] = useState(0);

  // 도구 상자 안에서는 화살표로 옮깁니다(APG toolbar). 도구 상자 전체는 Tab 한 번입니다.
  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % all.length;
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + all.length) % all.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = all.length - 1;
    if (next === null) return;
    event.preventDefault();
    setFocusIndex(next);
    event.currentTarget.closest('[role="toolbar"]')?.querySelectorAll<HTMLButtonElement>('[data-tool]')[next]?.focus();
  };

  const renderButton = (button: ToolButton, index: number): ReactNode => {
    const disabled = Boolean(button.disabledReason);
    return (
      <div key={button.key} className="contents">
        {button.separatorBefore ? <div role="separator" className="ps-tool-separator" /> : null}
        <Tooltip label={button.label} keys={button.keys || undefined} description={button.description} reason={button.disabledReason} side="right">
          {(trigger) => (
            <button
              {...trigger}
              type="button"
              className={`ps-tool ${button.pressed ? 'is-active' : ''}`}
              aria-label={props.expanded ? undefined : button.label}
              aria-pressed={button.key === 'shortcuts' ? undefined : button.pressed}
              aria-disabled={disabled || undefined}
              aria-keyshortcuts={button.keys ? ariaKeys(button.keys) : undefined}
              data-tool={button.key}
              tabIndex={index === focusIndex ? 0 : -1}
              onFocus={(event) => {
                setFocusIndex(index);
                trigger.onFocus(event);
              }}
              onKeyDown={(event) => onKey(event, index)}
              onClick={() => (disabled ? props.onDisabled(button.label, button.disabledReason!) : button.onClick())}
            >
              <button.icon className="size-[18px] shrink-0" aria-hidden="true" />
              {props.expanded ? (
                <span className="ps-tool-text">
                  <span>{button.label}</span>
                  {button.keys ? <kbd aria-hidden="true">{formatKeys(button.keys)}</kbd> : null}
                </span>
              ) : null}
            </button>
          )}
        </Tooltip>
      </div>
    );
  };

  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label="도구 상자"
      className={`ps-toolbox ${props.expanded ? 'is-expanded' : ''}`}
      data-region="toolbox"
    >
      {buttons.map((button, index) => renderButton(button, index))}
      <div className="flex-1" />
      {tail.map((button, index) => renderButton(button, buttons.length + index))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 옵션 막대(포토샵의 옵션 막대 + 정책안 14.1 ① 위쪽 막대)                 */
/* ------------------------------------------------------------------ */

interface OptionsBarProps {
  readonly tool: ToolDef;
  readonly flowDirection: 'both' | 'forward' | 'backward';
  readonly onFlowDirection: (direction: 'both' | 'forward' | 'backward') => void;
  readonly flowActive: boolean;
  readonly onClearFlow: () => void;
  readonly mode: ViewMode;
  readonly base: string | null;
  readonly problemCount: number;
  readonly onProblems: () => void;
  readonly selectionText: string;
  readonly onDisabled: (label: string, reason: string) => void;
  /** 메뉴와 같은 명령(되돌리기, 다시 하기, 내보내기, 비교 모드) */
  readonly commands: ReadonlyMap<string, Command>;
  /** 편집 묶음에 바뀐 파일 수. 묶음이 없으면 null */
  readonly changed: number | null;
}

const MODES: { id: ViewMode; command: string; label: string; keys: string; icon: typeof Pencil; description: string }[] = [
  { id: 'edit', command: 'view.edit', label: '편집', keys: 'Mod+Alt+1', icon: Pencil, description: '격자와 고르기 테두리를 보이며 다룹니다.' },
  { id: 'preview', command: 'view.preview', label: '미리보기', keys: 'Mod+Alt+2', icon: Eye, description: '사이트에서 보이는 모양에 가깝게 봅니다.' },
  {
    id: 'compare',
    command: 'view.compare',
    label: '비교',
    keys: 'Mod+Alt+3',
    icon: GitCompare,
    description: '반영될 판과 편집 묶음을 나란히 견줍니다.',
  },
];

export function OptionsBar(props: OptionsBarProps) {
  const Icon = props.tool.icon;
  const reasonOf = (id: string) => props.commands.get(id)?.disabledReason ?? null;
  const run = (id: string) => () => {
    const command = props.commands.get(id);
    if (!command) return;
    if (command.disabledReason) props.onDisabled(command.label, command.disabledReason);
    else command.run();
  };
  const exportReason = reasonOf('file.export');
  return (
    <div role="group" aria-label="옵션 막대" className="ps-options" data-region="topbar" tabIndex={-1}>
      <div className="ps-options-tool">
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span className="font-semibold">{props.tool.label}</span>
        <kbd>{formatKeys(props.tool.keys)}</kbd>
      </div>
      <span className="ps-options-hint">{props.tool.hint}</span>
      {props.tool.id === 'flow' ? (
        <div role="group" aria-label="흐름 방향" className="ps-segment">
          {(
            [
              ['both', '앞뒤 모두'],
              ['forward', '앞으로'],
              ['backward', '뒤로'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" className="ps-segment-item" aria-pressed={props.flowDirection === id} onClick={() => props.onFlowDirection(id)}>
              {label}
            </button>
          ))}
          <button type="button" className="ps-segment-item" disabled={!props.flowActive} onClick={props.onClearFlow}>
            흐름 지우기
          </button>
        </div>
      ) : (
        <span className="ps-options-selection">{props.selectionText}</span>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <div role="group" aria-label="보기 모드" className="ps-segment">
          {MODES.map((mode) => (
            <Tooltip key={mode.id} label={`${mode.label} 모드`} keys={mode.keys} description={mode.description} reason={reasonOf(mode.command)}>
              {(trigger) => (
                <button
                  {...trigger}
                  type="button"
                  className="ps-segment-item"
                  aria-pressed={props.mode === mode.id}
                  aria-disabled={reasonOf(mode.command) ? true : undefined}
                  aria-keyshortcuts={ariaKeys(mode.keys)}
                  onClick={run(mode.command)}
                >
                  <mode.icon className="size-3.5" aria-hidden="true" />
                  {mode.label}
                </button>
              )}
            </Tooltip>
          ))}
        </div>
        <Tooltip label="되돌리기" keys="Mod+Z" reason={reasonOf('edit.undo')}>
          {(trigger) => (
            <button {...trigger} type="button" className="ps-icon-button" aria-label="되돌리기" aria-disabled={reasonOf('edit.undo') ? true : undefined} onClick={run('edit.undo')}>
              <Undo2 className="size-4" aria-hidden="true" />
            </button>
          )}
        </Tooltip>
        <Tooltip label="다시 하기" keys="Mod+Shift+Z" reason={reasonOf('edit.redo')}>
          {(trigger) => (
            <button {...trigger} type="button" className="ps-icon-button" aria-label="다시 하기" aria-disabled={reasonOf('edit.redo') ? true : undefined} onClick={run('edit.redo')}>
              <Redo2 className="size-4" aria-hidden="true" />
            </button>
          )}
        </Tooltip>
        <span className="ps-options-base" title="반영될 판: 불러온 라이브러리의 기준 커밋">
          반영될 판 <code>{props.base ?? '없음'}</code>
        </span>
        <button type="button" className={`ps-chip-button ${props.problemCount ? 'has-problems' : ''}`} onClick={props.onProblems}>
          <CircleAlert className="size-3.5" aria-hidden="true" />
          문제 {props.problemCount}
          <span className="sr-only"> 목록 보기</span>
        </button>
        <span className="ps-options-save">{props.changed === null ? '편집 묶음 없음' : `바뀐 파일 ${props.changed}개`}</span>
        <Tooltip label="반영 zip 내보내기" reason={exportReason}>
          {(trigger) => (
            <button {...trigger} type="button" className="ps-button" aria-disabled={exportReason ? true : undefined} onClick={run('file.export')}>
              <Download className="size-3.5" aria-hidden="true" />
              내보내기
            </button>
          )}
        </Tooltip>
      </div>
    </div>
  );
}
