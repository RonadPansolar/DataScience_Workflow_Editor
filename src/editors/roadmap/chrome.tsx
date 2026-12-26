import { BookA, CircleAlert, CircleCheck, Download, Eye, GitCompare, Info, Keyboard, ListOrdered, PanelBottom, PanelLeft, PanelRight, Pencil, Redo2, Table2, TextCursorInput, TriangleAlert, Undo2, Waypoints } from 'lucide-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { href } from '../../app/router.ts';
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
    ...TOOLS.map((tool) => ({
      key: tool.id,
      label: tool.label,
      keys: tool.keys,
      icon: tool.icon,
      description: tool.description,
      disabledReason: tool.disabledReason,
      pressed: props.tool === tool.id,
      onClick: () => props.onTool(tool.id),
      separatorBefore: tool.id === 'flow',
    })),
    {
      key: 'auto-layout',
      ...ACTION_TOOLS.autoLayout,
      disabledReason: props.autoLayoutReason,
      pressed: false,
      onClick: props.onAutoLayout,
      separatorBefore: true,
    },
  ];
  const tail: ToolButton[] = [
    {
      key: 'expand',
      label: '도구 이름 보이기',
      keys: '',
      icon: TextCursorInput,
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
              className={`ps-tool ${button.pressed ? (button.key === 'expand' ? 'is-on' : 'is-active') : ''}`}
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
  /** 지금 도구를 그만두고 기본 동작으로 */
  readonly onToolDone: () => void;
  readonly flowDirection: 'both' | 'forward' | 'backward';
  readonly onFlowDirection: (direction: 'both' | 'forward' | 'backward') => void;
  readonly flowActive: boolean;
  readonly onClearFlow: () => void;
  readonly mode: ViewMode;
  /** 캔버스 자리의 화면(14.5) */
  readonly screen: ScreenId;
  /** 라이브러리가 확장을 받지 않으면 false라 화면 단추를 보이지 않습니다. */
  readonly screens: boolean;
  readonly problemCount: number;
  /** 문제 가운데 가장 무거운 등급. 없으면 null */
  readonly problemLevel: 'error' | 'warning' | 'notice' | null;
  /** 문제 목록(아래 패널)이 열려 있는지 */
  readonly problemsOpen: boolean;
  readonly onProblems: () => void;
  readonly onDisabled: (label: string, reason: string) => void;
  /** 메뉴와 같은 명령(되돌리기, 다시 하기, 내보내기, 비교 모드) */
  readonly commands: ReadonlyMap<string, Command>;
  /** 편집 묶음에 바뀐 파일 수. 묶음이 없으면 null */
  readonly changed: number | null;
  /** 라이브러리를 불러왔는지 */
  readonly loaded: boolean;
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

export type ScreenId = 'canvas' | 'coverage' | 'vocab' | 'recipe';
export const SCREENS: readonly { readonly id: ScreenId; readonly command: string; readonly label: string; readonly icon: typeof Pencil; readonly description: string }[] = [
  { id: 'canvas', command: 'view.canvas', label: '캔버스', icon: Waypoints, description: '로드맵의 구조를 봅니다.' },
  { id: 'coverage', command: 'view.coverage', label: '커버리지', icon: Table2, description: '작업의 슬롯마다 고를 수 있는 방법이 몇 개인지 봅니다.' },
  { id: 'vocab', command: 'view.vocab', label: '어휘', icon: BookA, description: '방법과 슬롯이 함께 쓰는 낱말(통제 어휘)을 더하고 고칩니다.' },
  { id: 'recipe', command: 'view.recipe', label: '레시피', icon: ListOrdered, description: '슬롯마다 방법을 골라 하나의 분석 절차로 묶습니다.' },
];

const PROBLEM_LEVEL = {
  error: { icon: CircleAlert, className: 'has-problems', name: '오류 있음' },
  warning: { icon: TriangleAlert, className: 'has-warnings', name: '오류 없음, 경고 있음' },
  notice: { icon: Info, className: '', name: '오류와 경고 없음, 알림만 있음' },
} as const;

/** 제목 막대 오른쪽: 패널 세 개를 켜고 끄기(정책안 14.6) */
export function PanelToggles({ shown, onToggle }: { shown: Readonly<Record<'left' | 'right' | 'bottom', boolean>>; onToggle: (panel: 'left' | 'right' | 'bottom') => void }) {
  const items = [
    { id: 'left', label: '왼쪽 패널', description: '개요, 분류 체계, 찾기', icon: PanelLeft },
    { id: 'bottom', label: '아래 패널', description: '문제 목록', icon: PanelBottom },
    { id: 'right', label: '오른쪽 패널', description: '속성, 슬롯, 도움말', icon: PanelRight },
  ] as const;
  return (
    <div role="group" aria-label="패널 켜고 끄기" className="ps-panel-toggles">
      {items.map((item) => (
        <Tooltip key={item.id} label={item.label} description={item.description}>
          {(trigger) => (
            <button {...trigger} type="button" className="ps-icon-button" aria-label={item.label} aria-pressed={shown[item.id]} onClick={() => onToggle(item.id)}>
              <item.icon className="size-4" aria-hidden="true" />
            </button>
          )}
        </Tooltip>
      ))}
    </div>
  );
}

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
  const problem = props.problemLevel ? PROBLEM_LEVEL[props.problemLevel] : null;
  const ProblemIcon = problem?.icon ?? CircleCheck;
  const canvas = props.screen === 'canvas';
  return (
    <div role="group" aria-label="옵션 막대" className="ps-options" data-region="topbar" tabIndex={-1}>
      {props.screens ? (
        <div role="group" aria-label="화면" className="ps-segment">
          {SCREENS.map((screen) => (
            <Tooltip key={screen.id} label={`${screen.label} 화면`} description={screen.description} reason={reasonOf(screen.command)}>
              {(trigger) => (
                <button {...trigger} type="button" className="ps-segment-item" aria-pressed={props.screen === screen.id} aria-disabled={reasonOf(screen.command) ? true : undefined} onClick={run(screen.command)}>
                  <screen.icon className="size-3.5" aria-hidden="true" />
                  {screen.label}
                </button>
              )}
            </Tooltip>
          ))}
        </div>
      ) : null}
      {/* 도구 상자가 이미 고른 도구를 보이므로, 쓰는 법을 알려 줘야 하는 도구일 때만 이름과 설명을 적습니다. */}
      {canvas && props.tool.id !== 'select' ? (
        <>
          <div className="ps-options-tool">
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="font-semibold">{props.tool.label}</span>
          </div>
          <span className="ps-options-hint" title={props.tool.hint}>
            {props.tool.hint}
          </span>
          <button type="button" className="ps-button ps-button-sm shrink-0" aria-keyshortcuts="Escape" onClick={props.onToolDone}>
            그만두기 <kbd aria-hidden="true">Esc</kbd>
          </button>
        </>
      ) : null}
      {canvas && props.tool.id === 'flow' ? (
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
      ) : null}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {canvas ? (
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
        ) : null}
        <div className="flex">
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
        </div>
        <button type="button" className={`ps-chip-button ${problem?.className ?? ''}`} title={problem?.name} data-level={props.problemLevel ?? 'none'} aria-expanded={props.problemsOpen} onClick={props.onProblems}>
          <ProblemIcon className="size-3.5" aria-hidden="true" />
          문제 {props.problemCount}
          <span className="sr-only"> 목록 보기</span>
        </button>
        {props.changed === null && props.loaded ? (
          <a className="ps-button ps-button-primary" href={href('/bundle')} title="편집 묶음 화면에서 편집 묶음을 만들거나 엽니다.">
            <Pencil className="size-3.5" aria-hidden="true" />
            편집 시작하기
          </a>
        ) : (
          <Tooltip label="반영 zip 내보내기" reason={exportReason}>
            {(trigger) => (
              <button {...trigger} type="button" className={`ps-button ${props.changed ? 'ps-button-primary' : ''}`} aria-disabled={exportReason ? true : undefined} onClick={run('file.export')}>
                <Download className="size-3.5" aria-hidden="true" />
                내보내기
                {props.changed ? <span className="ps-button-count">바뀐 파일 {props.changed}</span> : null}
              </button>
            )}
          </Tooltip>
        )}
      </div>
    </div>
  );
}
