import { ArrowDown, ArrowUp, BookOpen, ChevronDown, ChevronRight, FolderPlus, FolderTree, MoveRight, Pencil, Shapes, SquarePlus, Trash2, type LucideIcon } from 'lucide-react';
import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { MoreMenu } from '../../components/MoreMenu.tsx';
import { fuzzyIncludes } from '../shared/keys.ts';
import { href } from '../../app/router.ts';
import type { TaxonomyWorkspace } from '../../app/taxonomy-actions.ts';
import { descendants, moveProblem, siblingsOf, type TaxonomyNode } from '../../core/roadmap/taxonomy.ts';
import type { RoadmapFile } from '../../core/roadmap/schema.ts';
import { STATUS_LABEL } from '../../core/kb/summary.ts';

// 왼쪽 패널의 "분류 체계" 탭(정책안 14.5, 15.11): 방법군 → 하위 방법군 → 방법 나무.
// 끌어서 옮기고 차례를 바꾸는 일은 모두 단추와 키보드로도 됩니다(16.1, WCAG 2.5.7).

export interface TaxonomyHandlers {
  readonly onAddFamily: () => void;
  readonly onAddMethod: () => void;
  readonly onMoveDialog: () => void;
  readonly onMoveTo: (node: TaxonomyNode, parent: string | null) => void;
  readonly onReorder: (node: TaxonomyNode, index: number) => void;
  readonly onStep: (direction: -1 | 1) => void;
  readonly onRename: () => void;
  readonly onDelete: () => void;
  readonly onOpenBody: () => void;
  /** Enter: 속성 폼으로 */
  readonly onOpenForm: (id: string) => void;
}

interface TaxonomyPanelProps extends TaxonomyHandlers {
  readonly data: TaxonomyWorkspace | null;
  readonly roadmap: RoadmapFile | null;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
  /** 고칠 수 없으면 그 까닭 */
  readonly editReason: string | null;
  readonly problemsByTarget: ReadonlyMap<string, number>;
  readonly onDisabled: (label: string, reason: string) => void;
}

type Zone = 'before' | 'into' | 'after';

function StatusBadge({ status }: { status: string }) {
  if (status === 'published') return null;
  if (status === 'draft')
    return (
      <span className="ps-tree-draft" title="작성 중">
        <span className="sr-only">작성 중</span>
      </span>
    );
  return <span className={`ps-tree-note ps-status-${status}`}>{STATUS_LABEL[status as keyof typeof STATUS_LABEL] ?? status}</span>;
}

export function TaxonomyPanel(props: TaxonomyPanelProps) {
  const { data, selected, editReason, roadmap } = props;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [cut, setCut] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; zone: Zone } | null>(null);
  const tree = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const taxonomy = data?.taxonomy ?? null;
  const visible = useMemo(() => {
    const out: TaxonomyNode[] = [];
    const walk = (nodes: readonly TaxonomyNode[]) => {
      for (const node of nodes) {
        out.push(node);
        if (!collapsed.has(node.id)) walk(node.children);
      }
    };
    walk(taxonomy?.roots ?? []);
    return out;
  }, [taxonomy, collapsed]);

  if (!data || !taxonomy) return <p className="ps-empty">라이브러리를 불러오면 방법군과 방법이 여기에 나무 모양으로 보입니다.</p>;
  if (data.blocked)
    return (
      <div data-testid="taxonomy-blocked">
        <p className="ps-empty">{data.blocked}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <a className="ps-button" href={href('/load')}>
            최신 main 불러오기
          </a>
          <a className="ps-button" href={href('/bundle')}>
            편집 묶음 화면
          </a>
        </div>
      </div>
    );

  const node = selected ? (taxonomy.byId.get(selected) ?? null) : null;
  const current = node && visible.includes(node) ? node.id : visible[0]?.id;
  const needNode = node ? null : '나무에서 방법군이나 방법을 고르세요.';
  const act = (label: string, reason: string | null, run: () => void) => () => (reason ? props.onDisabled(label, reason) : run());
  const setOpen = (ids: readonly string[], open: boolean) =>
    setCollapsed((before) => {
      const next = new Set(before);
      for (const id of ids) if (open) next.delete(id);
      else next.add(id);
      return next;
    });
  const focus = (id: string | undefined) => {
    if (!id) return;
    props.onSelect(id);
    requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>(`[data-tax="${CSS.escape(id)}"]`)?.focus());
  };

  const buttons: { label: string; icon: LucideIcon; reason: string | null; run: () => void; text?: boolean; more?: boolean }[] = [
    { label: '방법군 더하기', icon: FolderPlus, reason: editReason, run: props.onAddFamily, text: true },
    { label: '방법 더하기', icon: SquarePlus, reason: editReason ?? (taxonomy.roots.length ? null : '방법을 넣을 방법군을 먼저 만드세요.'), run: props.onAddMethod, text: true },
    { label: '위로', icon: ArrowUp, reason: editReason ?? needNode, run: () => props.onStep(-1) },
    { label: '아래로', icon: ArrowDown, reason: editReason ?? needNode, run: () => props.onStep(1) },
    { label: '다른 방법군으로 옮기기', icon: MoveRight, reason: editReason ?? needNode, run: props.onMoveDialog, more: true },
    { label: 'id 바꾸기', icon: Pencil, reason: editReason ?? needNode, run: props.onRename, more: true },
    { label: '지우기', icon: Trash2, reason: editReason ?? needNode, run: props.onDelete },
    { label: '본문 열기', icon: BookOpen, reason: needNode, run: props.onOpenBody, more: true },
  ];

  const onKey = (event: KeyboardEvent<HTMLElement>, item: TaxonomyNode) => {
    const at = visible.indexOf(item);
    const mod = event.ctrlKey || event.metaKey;
    const done = (run?: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      run?.();
    };
    if (event.nativeEvent.isComposing) return;
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) return done(act('차례 바꾸기', editReason, () => props.onStep(event.key === 'ArrowUp' ? -1 : 1)));
    if (mod && event.code === 'KeyX') {
      return done(
        act('옮기기', editReason, () => {
          setCut(item.id);
          props.onDisabled('옮기기', `${item.title}: 넣을 방법군에서 Ctrl/⌘+V를 누르세요. 그만두려면 Esc`);
        }),
      );
    }
    if (mod && event.code === 'KeyV') {
      return done(() => {
        const moving = cut ? taxonomy.byId.get(cut) : null;
        if (!moving) return props.onDisabled('옮기기', '먼저 옮길 것에서 Ctrl/⌘+X를 누르세요.');
        setCut(null);
        props.onMoveTo(moving, item.kind === 'family' ? item.id : item.parent);
      });
    }
    if (mod || event.altKey) return;
    switch (event.key) {
      case 'ArrowDown':
        return done(() => focus(visible[at + 1]?.id));
      case 'ArrowUp':
        return done(() => focus(visible[at - 1]?.id));
      case 'Home':
        return done(() => focus(visible[0]?.id));
      case 'End':
        return done(() => focus(visible.at(-1)?.id));
      case 'ArrowRight':
        return done(() => (item.children.length === 0 ? undefined : collapsed.has(item.id) ? setOpen([item.id], true) : focus(item.children[0]?.id)));
      case 'ArrowLeft':
        return done(() => (item.children.length > 0 && !collapsed.has(item.id) ? setOpen([item.id], false) : focus(item.parent ?? undefined)));
      case '*':
        return done(() => setOpen((item.parent === null ? taxonomy.roots : (taxonomy.byId.get(item.parent)?.children ?? [])).map((one) => one.id), true));
      case 'Enter':
        return done(() => props.onOpenForm(item.id));
      case 'F2':
        return done(act('id 바꾸기', editReason, props.onRename));
      case 'Delete':
        return done(act('지우기', editReason, props.onDelete));
      case 'Escape':
        if (cut) done(() => setCut(null));
        return;
      default:
        if (event.key.length !== 1 || event.key === ' ') return;
        done(() => {
          const now = event.timeStamp;
          typed.current = { text: now - typed.current.at < 700 ? typed.current.text + event.key : event.key, at: now };
          const order = [...visible.slice(at + 1), ...visible.slice(0, at + 1)];
          focus(order.find((one) => fuzzyIncludes(`${one.title} ${one.id}`, typed.current.text))?.id);
        });
    }
  };

  /** 놓을 자리: 방법군의 가운데는 그 안으로, 가장자리와 방법은 그 앞뒤로 */
  const zoneOf = (event: DragEvent<HTMLElement>, over: TaxonomyNode, moving: TaxonomyNode): Zone => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = (event.clientY - box.top) / Math.max(1, box.height);
    if (over.kind === 'family' && (moving.kind === 'method' || (at > 0.25 && at < 0.75))) return 'into';
    return at < 0.5 ? 'before' : 'after';
  };
  const dropAt = (over: TaxonomyNode, moving: TaxonomyNode, zone: Zone) => {
    const parent = zone === 'into' ? over.id : over.parent;
    if (parent !== moving.parent) return props.onMoveTo(moving, parent);
    if (zone === 'into') return props.onDisabled('옮기기', '이미 그 방법군에 있습니다.');
    const siblings = siblingsOf(taxonomy, moving).filter((item) => item.id !== moving.id);
    const index = siblings.findIndex((item) => item.id === over.id);
    props.onReorder(moving, index < 0 ? siblings.length : index + (zone === 'after' ? 1 : 0));
  };

  const row = (item: TaxonomyNode) => {
    const open = !collapsed.has(item.id);
    const moving = drag ? taxonomy.byId.get(drag) : null;
    const count = descendants(item).filter((one) => one.kind === 'method').length;
    const problems = props.problemsByTarget.get(item.id) ?? 0;
    const Icon = item.kind === 'family' ? FolderTree : Shapes;
    return (
      <li key={item.id} role="none">
        <div
          role="treeitem"
          aria-level={item.depth + 1}
          aria-selected={item.id === selected}
          aria-expanded={item.children.length > 0 ? open : undefined}
          tabIndex={item.id === current ? 0 : -1}
          data-tax={item.id}
          className={`ps-tree-item ps-tax-item${cut === item.id || drag === item.id ? ' is-moving' : ''}${drop?.id === item.id ? ` is-drop-${drop.zone}` : ''}`}
          style={{ paddingLeft: `${6 + item.depth * 14}px` }}
          title={item.id}
          draggable={!editReason}
          onClick={() => props.onSelect(item.id)}
          onDoubleClick={() => props.onOpenForm(item.id)}
          onKeyDown={(event) => onKey(event, item)}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', item.id);
            setDrag(item.id);
          }}
          onDragEnd={() => {
            setDrag(null);
            setDrop(null);
          }}
          onDragOver={(event) => {
            if (!moving || moving.id === item.id) return;
            const zone = zoneOf(event, item, moving);
            const parent = zone === 'into' ? item.id : item.parent;
            if (parent !== moving.parent && moveProblem(taxonomy, roadmap, moving, parent)) return setDrop(null);
            event.preventDefault();
            if (drop?.id !== item.id || drop.zone !== zone) setDrop({ id: item.id, zone });
          }}
          onDragLeave={() => setDrop((now) => (now?.id === item.id ? null : now))}
          onDrop={(event) => {
            event.preventDefault();
            if (moving) dropAt(item, moving, zoneOf(event, item, moving));
            setDrag(null);
            setDrop(null);
          }}
        >
          <span
            className="ps-tax-chevron"
            aria-hidden="true"
            onClick={(event) => {
              if (item.children.length === 0) return;
              event.stopPropagation();
              setOpen([item.id], !open);
            }}
          >
            {item.children.length === 0 ? null : open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </span>
          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{item.title}</span>{' '}
          <span className="sr-only">
            {item.kind === 'family' ? `방법군, 방법 ${count}개` : '방법'}
            {problems ? `, 문제 ${problems}개` : ''}
            {cut === item.id ? ', 옮기는 중' : ''}{' '}
          </span>
          {problems ? (
            <span className="ps-tax-problem" aria-hidden="true">
              ▲{problems}
            </span>
          ) : null}
          <StatusBadge status={item.status} />
        </div>
        {item.children.length > 0 && open ? (
          <ul role="group">
            {item.children.map(row)}
          </ul>
        ) : null}
      </li>
    );
  };

  return (
    <div className="ps-tax" data-testid="taxonomy-panel">
      <div role="toolbar" aria-label="분류 체계 도구" className="ps-tax-tools">
        {buttons.filter((button) => !button.more).map((button) => (
          <button
            key={button.label}
            type="button"
            className={button.text ? 'ps-button' : 'ps-tax-icon'}
            title={button.reason ? `${button.label}: ${button.reason}` : button.label}
            aria-label={button.label}
            aria-disabled={button.reason ? true : undefined}
            onClick={act(button.label, button.reason, button.run)}
          >
            <button.icon className="size-3.5" aria-hidden="true" />
            {button.text ? button.label : null}
          </button>
        ))}
        <MoreMenu className="ps-button ps-button-sm" align="left">
          {buttons
            .filter((button) => button.more)
            .map((button) => (
              <button key={button.label} type="button" title={button.reason ?? undefined} aria-disabled={button.reason ? true : undefined} onClick={act(button.label, button.reason, button.run)}>
                <button.icon className="size-3.5" aria-hidden="true" />
                {button.label}
              </button>
            ))}
        </MoreMenu>
      </div>
      {editReason ? <p className="ps-readonly">{editReason}</p> : null}
      {taxonomy.roots.length === 0 ? (
        <div className="ps-empty">
          <p>아직 방법군이 없습니다. "방법군 더하기"로 첫 방법군을 만들고, 그 안에 방법을 더합니다.</p>
          <p className="mt-2">첫 방법군을 만들 때 지식 베이스의 "방법" 컬렉션(개요 페이지와 메뉴)도 함께 만듭니다.</p>
        </div>
      ) : (
        <ul role="tree" aria-label="방법 분류 체계" ref={tree} className="ps-tree">
          {taxonomy.roots.map(row)}
        </ul>
      )}
    </div>
  );
}
