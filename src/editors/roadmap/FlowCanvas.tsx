import { Maximize, Minus, Plus } from 'lucide-react';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Handle,
  MiniMap,
  NodeResizer,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useReactFlow,
  type BuiltInEdge,
  type Connection,
  NodeChangeset,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import { keepMeasured } from './measured.ts';
import { EdgeShapeHandles } from '@dsl/roadmap-ui/edge-editor';
import type { EdgeShape } from '@dsl/schema/edge-shape';
import { geometryOf, withDraftShape } from './geometry.ts';
import { DecisionNode, DeliverableNode, PHASE_HEX, PhaseNode, TaskNode, edgeTypes, nodeIndex, toFlowEdge, toFlowNode, type RoadmapFlowNode } from '@dsl/roadmap-ui';
import type { RoadmapView as SiteView, ViewNode as SiteNode } from '@dsl/schema';
import { memo, useEffect, useMemo, useRef, useState, type ComponentType, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { roundedPath, type RoadmapView } from '../../core/roadmap/view.ts';
import { Tooltip } from '../shared/Tooltip.tsx';
import { nodeNameParts, type ViewMode, type Viewport } from './Canvas.tsx';
import { ACTION_TOOLS, type ToolId } from './tools.ts';

/** 캔버스 위 바로 고치기(정책안 15.9) */
export interface InlineEdit {
  readonly id: string;
  readonly kind: 'node' | 'edge';
  readonly value: string;
}

/** 비교 모드(14.3, 19.5)에서 노드·엣지에 붙이는 표시 */
export type CompareMark = 'added' | 'changed' | 'moved';

export interface CompareInfo {
  readonly marks: ReadonlyMap<string, CompareMark>;
  /** main에만 있는(지운) 노드: 자리를 흐린 테두리로 */
  readonly removedNodes: readonly { id: string; title: string; x: number; y: number; width: number; height: number }[];
  readonly removedEdges: readonly string[];
  /** 작업자 편집 가져오기(24.6)의 아직 받아들이지 않은 제안: 흐린 노드와 점선 */
  readonly proposals?: {
    readonly nodes: readonly { readonly id: string; readonly label: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
    readonly lines: readonly { readonly id: string; readonly label: string; readonly points: readonly { readonly x: number; readonly y: number }[]; readonly at: { readonly x: number; readonly y: number } }[];
  } | null;
}

export interface FlowCanvasProps {
  readonly siteView: SiteView | null;
  /** 편집기 화면 데이터(절대 좌표, 엣지 라벨 자리) */
  readonly view: RoadmapView | null;
  readonly empty: ReactNode;
  readonly tool: ToolId;
  readonly panning: boolean;
  readonly mode: ViewMode;
  readonly editable: boolean;
  readonly viewport: Viewport;
  readonly onViewport: (viewport: Viewport) => void;
  readonly onResize: (size: { width: number; height: number }) => void;
  readonly selection: ReadonlySet<string>;
  readonly onSelectionChange: (ids: ReadonlySet<string>) => void;
  readonly onActivate: (id: string) => void;
  readonly onDoubleClick: (id: string, kind: 'node' | 'edge') => void;
  readonly flow: { nodes: ReadonlySet<string>; edges: ReadonlySet<string> } | null;
  readonly onFlow: (id: string | null) => void;
  readonly showGrid: boolean;
  readonly onGrid: () => void;
  readonly showMinimap: boolean;
  readonly onMinimap: () => void;
  /** 노드마다 오류·경고 수(알림은 문제 목록에만) */
  readonly problemsByTarget: ReadonlyMap<string, number>;
  /** 오류가 있는 노드: 배지가 빨강. 나머지는 노랑 */
  readonly errorTargets: ReadonlySet<string>;
  readonly arrowsMoveSelection: boolean;
  readonly onZoomStep: (direction: 1 | -1) => void;
  readonly onZoomReset: () => void;
  readonly onFit: () => void;
  /** 끌어 옮긴 노드(부모 단계 상자 기준 좌표, 단계·최종 산출물은 캔버스 좌표). 받아들이지 않으면 까닭 */
  readonly onMoveNodes: (moves: readonly { id: string; x: number; y: number }[]) => void;
  readonly onResizePhase: (id: string, width: number, height: number) => void;
  /** 출발·도착으로 엣지를 만들 수 있는지. 안 되면 까닭 */
  readonly connectReason: (from: string, to: string) => string | null;
  readonly onConnectNodes: (from: string, to: string) => void;
  /** 판단·최종 산출물 도구로 누른 자리(캔버스 좌표)와 그 자리의 단계 상자 */
  readonly onPlace: (at: { x: number; y: number }, phaseId: string | null) => void;
  /** 잇기 도구·E 키로 고른 출발(정책안 16.3) */
  readonly connectFrom: string | null;
  readonly onConnectStart: (id: string) => void;
  readonly onConnectCancel: () => void;
  readonly inline: InlineEdit | null;
  readonly onInlineCommit: (edit: InlineEdit, value: string) => void;
  readonly onInlineCancel: () => void;
  readonly compare: CompareInfo | null;
  /** 초안에 적힌 엣지의 화살표 모양(16.9) */
  readonly shapeOfEdge: (id: string) => EdgeShape;
  readonly onEdgeShape: (id: string, shape: EdgeShape) => Promise<unknown>;
  /** 속성 패널의 글자 자리 막대를 미는 동안의 모양(저장 전) */
  readonly shapePreview: { readonly id: string; readonly shape: EdgeShape } | null;
  readonly onRejected: (reason: string) => void;
}

type EditorNodeData = {
  readonly node: SiteNode;
  readonly highlighted?: boolean;
  readonly problems: number;
  readonly hasError: boolean;
  /** 화면 낭독기가 읽는 이름의 앞뒤(17.2). 보이는 글은 그대로 이름에 들어갑니다(WCAG 2.5.3) */
  readonly namePrefix: string;
  readonly nameSuffix: string;
  readonly editHandles: boolean;
  readonly resizable: boolean;
  readonly onResizeEnd?: (width: number, height: number) => void;
};

/** 제안 연결선의 화살촉: 마지막 구간의 방향으로 */
function arrowHead(points: readonly { readonly x: number; readonly y: number }[]): string {
  const end = points.at(-1);
  const before = points.at(-2);
  if (!end || !before) return '';
  const length = Math.hypot(end.x - before.x, end.y - before.y) || 1;
  const ux = (end.x - before.x) / length;
  const uy = (end.y - before.y) / length;
  return `M ${end.x} ${end.y} L ${end.x - ux * 9 - uy * 5} ${end.y - uy * 9 + ux * 5} L ${end.x - ux * 9 + uy * 5} ${end.y - uy * 9 - ux * 5} Z`;
}

/** 미니맵 색: 최종 산출물은 배포 단계 색 */
function phaseKey(node: SiteNode): string {
  return node.type === 'deliverable' ? 'de' : node.phase;
}

const SIDES = [
  ['top', Position.Top],
  ['right', Position.Right],
  ['bottom', Position.Bottom],
  ['left', Position.Left],
] as const;

/** 공용 노드 부품 위에 편집용 표시(문제 수, 잇기 손잡이, 상자 크기 손잡이)를 얹습니다(정책안 14.3의 편집 모드). */
function withEditing(component: unknown) {
  const Inner = component as ComponentType<NodeProps>;
  return memo(function EditorNode(props: NodeProps) {
    const data = props.data as unknown as EditorNodeData;
    return (
      <>
        {data.resizable ? (
          <NodeResizer
            minWidth={220}
            minHeight={240}
            isVisible={props.selected}
            lineClassName="rm-resize-line"
            handleClassName="rm-resize-handle"
            onResizeEnd={(_, params) => data.onResizeEnd?.(params.width, params.height)}
          />
        ) : null}
        <span className="sr-only">{data.namePrefix}</span>
        <Inner {...props} />
        <span className="sr-only">{data.nameSuffix}</span>
        {data.problems ? (
          <span className={`rm-badge ${data.hasError ? '' : 'is-warning'}`} aria-hidden="true">
            {data.problems}
          </span>
        ) : null}
        {data.editHandles
          ? SIDES.map(([side, position]) => (
              <Handle key={side} type="source" id={`edit-${side}`} position={position} isConnectable className="rm-edit-handle" />
            ))
          : null}
      </>
    );
  });
}

const NODE_TYPES = {
  phase: withEditing(PhaseNode),
  task: withEditing(TaskNode),
  decision: withEditing(DecisionNode),
  deliverable: withEditing(DeliverableNode),
} as unknown as NodeTypes;

/** 정책안 17.2의 흐름 순서: 단계 → 그 단계의 작업(순서대로) → 판단, 마지막에 최종 산출물. 부모가 자식보다 앞에 옵니다. */
function ordered(view: SiteView): SiteNode[] {
  const result: SiteNode[] = [];
  const phases = view.nodes.filter((node) => node.type === 'phase');
  for (const phase of phases) {
    result.push(phase);
    const kids = view.nodes.filter((node) => (node.type === 'task' || node.type === 'decision') && node.parent === phase.id);
    result.push(...kids.filter((node) => node.type === 'task').sort((a, b) => (a.type === 'task' && b.type === 'task' ? a.order - b.order : 0)));
    result.push(...kids.filter((node) => node.type === 'decision').sort((a, b) => a.y - b.y));
  }
  for (const node of view.nodes) if (!result.includes(node)) result.push(node);
  return result;
}

const ARIA_LABELS = {
  'node.a11yDescription.default': 'Tab으로 노드 사이를 흐름 순서대로 옮기고, Enter로 속성을 엽니다.',
  'node.a11yDescription.keyboardDisabled': 'Tab으로 노드 사이를 흐름 순서대로 옮기고, Enter로 속성을 엽니다. Space는 고르기, 고른 노드는 화살표로 옮깁니다.',
  'edge.a11yDescription.default': '엣지를 고르면 속성 패널에서 고칩니다.',
  'minimap.ariaLabel': '미니맵: 누르면 그 자리로 화면을 옮깁니다',
};

/** Shift를 누르고 있는지. 창을 벗어났다 오면 뗀 것으로 봅니다. */
function useShiftHeld(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => setHeld(event.shiftKey);
    const release = () => setHeld(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', release);
    };
  }, []);
  return held;
}

function FlowInner(props: FlowCanvasProps) {
  const { siteView, view, mode, tool, selection, flow, compare, connectFrom, inline } = props;
  const flowApi = useReactFlow();
  const shift = useShiftHeld();
  const editing = mode === 'edit' && props.editable;
  const byId = useMemo(() => (siteView ? nodeIndex(siteView) : new Map<string, SiteNode>()), [siteView]);
  const absolute = useMemo(() => new Map((view?.nodes ?? []).map((node) => [node.id, node])), [view]);
  const phaseTitle = useMemo(() => new Map((view?.nodes ?? []).filter((node) => node.type === 'phase').map((node) => [node.id, node.title])), [view]);
  const taskCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const node of view?.nodes ?? []) if (node.type === 'task' && node.parent) map.set(node.parent, (map.get(node.parent) ?? 0) + 1);
    return map;
  }, [view]);

  const derived = useMemo((): RoadmapFlowNode[] => {
    if (!siteView) return [];
    return ordered(siteView).map((node) => {
      const base = toFlowNode(node, { draggable: editing && tool === 'select' && !props.panning, highlighted: false });
      const editorNode = absolute.get(node.id);
      const problems = props.problemsByTarget.get(node.id) ?? 0;
      const parts = editorNode
        ? nodeNameParts(editorNode, editorNode.parent ? (phaseTitle.get(editorNode.parent) ?? null) : null, problems, taskCount.get(node.id) ?? 0)
        : { prefix: '', suffix: '' };
      const candidate = connectFrom && connectFrom !== node.id && props.connectReason(connectFrom, node.id) === null;
      const classes = [
        flow && !flow.nodes.has(node.id) ? 'is-dimmed' : '',
        connectFrom ? (candidate ? 'is-candidate' : node.id === connectFrom ? 'is-connect-from' : 'is-dimmed') : '',
        compare?.marks.get(node.id) ? `is-${compare.marks.get(node.id)}` : '',
      ].filter(Boolean);
      const data: EditorNodeData = {
        node,
        problems,
        hasError: props.errorTargets.has(node.id),
        namePrefix: parts.prefix,
        nameSuffix: parts.suffix,
        editHandles: editing && node.type !== 'phase',
        resizable: editing && node.type === 'phase',
        onResizeEnd: (width, height) => props.onResizePhase(node.id, width, height),
      };
      return {
        ...base,
        data: data as never,
        selected: selection.has(node.id),
        className: classes.join(' '),
        connectable: editing && node.type !== 'phase',
        ariaLabel: undefined,
        ariaRole: 'button',
        domAttributes: { 'data-node': node.id, 'aria-pressed': selection.has(node.id) } as never,
      } as RoadmapFlowNode;
    });
    // props.connectReason·onResizePhase는 렌더마다 새로 만들어지지만 결과는 connectFrom과 파일에만 기댑니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteView, absolute, phaseTitle, taskCount, selection, flow, compare, connectFrom, editing, tool, props.problemsByTarget, props.errorTargets]);

  // 끄는 동안의 자리는 React Flow가 바꾼 노드 목록으로 그립니다. 파일이 바뀌면 다시 받습니다(렌더 중 비교, effect 없이).
  const [state, setState] = useState<{ source: RoadmapFlowNode[]; nodes: RoadmapFlowNode[] }>({ source: derived, nodes: derived });
  if (state.source !== derived) setState({ source: derived, nodes: keepMeasured(derived, state.nodes) });
  const nodes = state.source === derived ? state.nodes : derived;

  // 화살표 모양 고치기(16.9): 고른 엣지 하나에 손잡이를 얹고, 끄는 동안의 모양은 저장하지 않고 여기에만 둡니다.
  const [dragged, setDraft] = useState<{ readonly id: string; readonly shape: EdgeShape } | null>(null);
  const draft = dragged ?? props.shapePreview;
  const shownEdges = useMemo(
    () => (siteView && draft ? siteView.edges.map((edge) => (edge.id === draft.id ? withDraftShape(siteView, edge, draft.shape) : edge)) : (siteView?.edges ?? [])),
    [siteView, draft],
  );
  const shapedEdge = editing && tool === 'select' && !props.panning && !inline && selection.size === 1 ? shownEdges.find((edge) => selection.has(edge.id)) : undefined;

  const edges = useMemo((): BuiltInEdge[] => {
    return shownEdges.map((edge) => {
      const built = toFlowEdge(edge, byId);
      const classes = [
        built.className ?? '',
        flow && !flow.edges.has(edge.id) ? 'is-dimmed' : '',
        selection.has(edge.id) ? 'is-selected' : '',
        compare?.marks.get(edge.id) ? `is-${compare.marks.get(edge.id)}` : '',
      ].filter(Boolean);
      return {
        ...built,
        selected: selection.has(edge.id),
        selectable: mode !== 'preview',
        interactionWidth: 14,
        className: classes.join(' '),
        domAttributes: { 'data-node': edge.id } as never,
      } as BuiltInEdge;
    });
  }, [shownEdges, byId, flow, selection, compare, mode]);

  const dragStart = useRef<Map<string, { x: number; y: number }> | null>(null);
  const cancelDrag = useRef(false);
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });

  // 여럿 고르기 사각형(15.6)을 끄는 동안 그 안에 다 들어온 노드
  const boxed = useRef<Set<string> | null>(null);

  // 선택은 위에서 정하므로 자리·크기 바꿈만 받아 그립니다. 고름의 바꿈은 사각형을 끄는 동안의 것만 위로 넘깁니다.
  const onNodesChange = (changes: NodeChangeset<RoadmapFlowNode>) => {
    if (boxed.current) {
      const next = new Set(boxed.current);
      for (const change of changes.toArray())
        if (change.type === 'select') {
          if (change.selected) next.add(change.id);
          else next.delete(change.id);
        }
      if (next.size !== boxed.current.size || [...next].some((id) => !boxed.current!.has(id))) {
        boxed.current = next;
        props.onSelectionChange(next);
      }
    }
    const moving = new NodeChangeset<RoadmapFlowNode>(changes.toArray().filter((change) => change.type === 'position' || change.type === 'dimensions'));
    if (!moving.isEmpty()) setState((current) => ({ source: current.source, nodes: moving.applyTo(current.nodes) }));
  };

  /** 같은 단계 안 이웃과 맞는 선(15.8 보조선) */
  const alignGuides = (dragged: RoadmapFlowNode) => {
    const parentId = dragged.parentId;
    const siblings = nodes.filter((node) => node.id !== dragged.id && node.parentId === parentId && node.type !== 'phase');
    const box = (node: RoadmapFlowNode) => ({ x: node.position.x, y: node.position.y, w: node.width ?? 0, h: node.height ?? 0 });
    const me = box(dragged);
    const xs = new Set<number>();
    const ys = new Set<number>();
    for (const sibling of siblings) {
      const s = box(sibling);
      for (const a of [me.x, me.x + me.w / 2, me.x + me.w]) for (const b of [s.x, s.x + s.w / 2, s.x + s.w]) if (a === b) xs.add(a);
      for (const a of [me.y, me.y + me.h / 2, me.y + me.h]) for (const b of [s.y, s.y + s.h / 2, s.y + s.h]) if (a === b) ys.add(a);
    }
    const parent = parentId ? nodes.find((node) => node.id === parentId) : null;
    const ox = parent?.position.x ?? 0;
    const oy = parent?.position.y ?? 0;
    setGuides({ x: [...xs].map((x) => x + ox), y: [...ys].map((y) => y + oy) });
  };

  /** 놓을 수 없는 자리의 까닭(16.2, G-1·G-2) */
  const dropReason = (dragged: RoadmapFlowNode): string | null => {
    if (dragged.type !== 'task' && dragged.type !== 'decision') return null;
    if (dragged.position.y < 48) return '단계 상자의 제목줄과 겹칩니다(G-1).';
    const me = { x: dragged.position.x, y: dragged.position.y, w: dragged.width ?? 0, h: dragged.height ?? 0 };
    const hit = nodes.find(
      (node) =>
        node.id !== dragged.id &&
        node.parentId === dragged.parentId &&
        node.type !== 'phase' &&
        node.position.x < me.x + me.w &&
        me.x < node.position.x + (node.width ?? 0) &&
        node.position.y < me.y + me.h &&
        me.y < node.position.y + (node.height ?? 0),
    );
    return hit ? `${hit.id}와 겹칩니다(G-2).` : null;
  };

  const flowPoint = (event: { clientX: number; clientY: number }) => flowApi.screenToFlowPosition({ x: event.clientX, y: event.clientY });
  const phaseAt = (point: { x: number; y: number }): string | null => {
    for (const node of view?.nodes ?? [])
      if (node.type === 'phase' && point.x >= node.x && point.x <= node.x + node.width && point.y >= node.y && point.y <= node.y + node.height) return node.id;
    return null;
  };

  const clickNode = (event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; clientX: number; clientY: number }, id: string) => {
    if (props.panning) return;
    if (tool === 'flow') return props.onFlow(id);
    if (tool === 'decision' || tool === 'deliverable') {
      const at = flowPoint(event);
      return props.onPlace(at, phaseAt(at));
    }
    if (connectFrom) {
      if (id === connectFrom) return;
      const reason = props.connectReason(connectFrom, id);
      if (reason) return props.onRejected(reason);
      return props.onConnectNodes(connectFrom, id);
    }
    if (tool === 'connect') return props.onConnectStart(id);
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const next = new Set(additive ? selection : []);
    if (additive && next.has(id)) next.delete(id);
    else next.add(id);
    props.onSelectionChange(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && dragStart.current) {
      cancelDrag.current = true;
      return;
    }
    // 잇기 중에는 Tab·Shift+Tab이 갈 수 있는 도착만 돌고 Enter로 정합니다(16.3의 3).
    if (connectFrom && event.key === 'Tab') {
      const candidates = nodes.filter((node) => node.className?.includes('is-candidate')).map((node) => node.id);
      if (!candidates.length) return;
      event.preventDefault();
      const current = (document.activeElement as HTMLElement | null)?.closest('[data-node]')?.getAttribute('data-node') ?? null;
      const at = current ? candidates.indexOf(current) : -1;
      const next = candidates[(at + (event.shiftKey ? candidates.length - 1 : 1) + (at < 0 && event.shiftKey ? 1 : 0)) % candidates.length]!;
      (event.currentTarget.querySelector(`[data-node="${CSS.escape(next)}"]`) as HTMLElement | null)?.focus();
      return;
    }
    if (connectFrom && event.key === 'Enter') {
      const current = (event.target as HTMLElement).closest('[data-node]')?.getAttribute('data-node');
      if (current && current !== connectFrom) {
        event.preventDefault();
        event.stopPropagation();
        const reason = props.connectReason(connectFrom, current);
        if (reason) props.onRejected(reason);
        else props.onConnectNodes(connectFrom, current);
      }
      return;
    }
    if (connectFrom && event.key === 'Escape') {
      event.preventDefault();
      props.onConnectCancel();
      return;
    }
    const nodeTarget = (event.target as HTMLElement).closest('[data-node]');
    if (nodeTarget && event.key === 'Enter') {
      event.preventDefault();
      const id = nodeTarget.getAttribute('data-node')!;
      if (tool === 'flow') props.onFlow(id);
      else props.onActivate(id);
      return;
    }
    if (nodeTarget && event.key === ' ' && !event.repeat) {
      event.preventDefault();
      const id = nodeTarget.getAttribute('data-node')!;
      const next = new Set(selection);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      props.onSelectionChange(next);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || props.arrowsMoveSelection) return;
    const element = event.currentTarget;
    const step = event.shiftKey ? 0.5 : 0.1;
    const dx = element.clientWidth * step;
    const dy = element.clientHeight * step;
    const v = props.viewport;
    const move = (x: number, y: number) => {
      event.preventDefault();
      props.onViewport({ ...v, x: v.x + x, y: v.y + y });
    };
    if (event.key === 'ArrowLeft') move(dx, 0);
    else if (event.key === 'ArrowRight') move(-dx, 0);
    else if (event.key === 'ArrowUp') move(0, dy);
    else if (event.key === 'ArrowDown') move(0, -dy);
  };

  // 키보드로 포커스를 옮기면 그 노드가 보이게 화면을 옮깁니다(16.7, autoPanOnNodeFocus와 같은 일).
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const id = (event.target as HTMLElement).getAttribute?.('data-node');
    const node = id ? absolute.get(id) : null;
    if (!node) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const v = props.viewport;
    const left = node.x * v.zoom + v.x;
    const top = node.y * v.zoom + v.y;
    const right = left + node.width * v.zoom;
    const bottom = top + node.height * v.zoom;
    const margin = 40;
    if (left >= margin && top >= margin && right <= rect.width - margin && bottom <= rect.height - margin) return;
    if (node.type === 'phase') return;
    props.onViewport({ ...v, x: rect.width / 2 - (node.x + node.width / 2) * v.zoom, y: rect.height / 2 - (node.y + node.height / 2) * v.zoom });
  };

  // 단계 상자의 안쪽을 두 번 누르면 상자를 두 번 누른 것과 같습니다.
  const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target as HTMLElement).classList.contains('react-flow__pane')) return;
    const phase = phaseAt(flowPoint(event));
    if (phase && tool === 'select') props.onDoubleClick(phase, 'node');
  };

  // React Flow는 엣지 위에서 시작한 끌기로 화면을 움직이지 않습니다. 선이 많은 곳에서도 끌면 움직이게 여기서 옮깁니다.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.pointerType === 'touch' || !(event.target as Element).closest('.react-flow__edge')) return;
    const start = { x: event.clientX, y: event.clientY, viewport: props.viewport };
    let moved = false;
    const stopClick = (click: globalThis.MouseEvent) => click.stopPropagation();
    const onMove = (move: globalThis.PointerEvent) => {
      const dx = move.clientX - start.x;
      const dy = move.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      props.onViewport({ ...start.viewport, x: start.viewport.x + dx, y: start.viewport.y + dy });
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (!moved) return;
      // 끌고 놓은 자리의 click이 엣지나 바탕을 고르지 않게 합니다.
      window.addEventListener('click', stopClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stopClick, { capture: true }), 0);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const inlineBox = useMemo(() => {
    if (!inline) return null;
    if (inline.kind === 'node') {
      const node = absolute.get(inline.id);
      return node ? { x: node.x, y: node.y + node.height / 2 - 16, width: node.width } : null;
    }
    const edge = siteView?.edges.find((item) => item.id === inline.id);
    const at = siteView && edge ? geometryOf(siteView, edge)?.label : null;
    return at ? { x: at.x - 80, y: at.y - 16, width: 160 } : null;
  }, [inline, absolute, siteView]);

  // 기본 동작에서 끌기는 화면 이동이고, Shift를 누르고 있는 동안만 사각형으로 여럿 고릅니다(15.6).
  const selectionMode = editing && tool === 'select' && !props.panning;
  const boxing = selectionMode && shift;
  return (
    <div className="rm-flow-wrap" onKeyDown={onKeyDown} onFocus={onFocus} onDoubleClick={onDoubleClick} onPointerDown={onPointerDown}>
    <ReactFlow<RoadmapFlowNode, BuiltInEdge>
      className={`roadmap-flow ${props.panning ? 'is-panning' : ''} ${boxing ? 'is-boxing' : ''} ${connectFrom || tool === 'connect' ? 'is-connecting' : ''} ${tool === 'decision' || tool === 'deliverable' ? 'is-placing' : ''}`}
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={edgeTypes}
      viewport={props.viewport}
      onViewportChange={props.onViewport}
      minZoom={0.2}
      maxZoom={1.75}
      zoomOnScroll
      zoomOnPinch
      zoomOnDoubleClick={false}
      panOnDrag={boxing ? [1] : true}
      selectionOnDrag={boxing}
      paneDragThreshold={4}
      selectNodesOnDrag={false}
      snapToGrid
      snapGrid={[20, 20]}
      nodeDragThreshold={4}
      elevateEdgesOnSelect={false}
      elevateNodesOnSelect={false}
      nodesConnectable={editing}
      connectionMode={ConnectionMode.Loose}
      connectOnClick={editing}
      disableKeyboardA11y
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      panActivationKeyCode={null}
      zoomActivationKeyCode={null}
      ariaLabelConfig={ARIA_LABELS}
      proOptions={{ hideAttribution: true }}
      onNodesChange={onNodesChange}
      onNodeClick={(event, node) => clickNode(event, node.id)}
      onEdgeClick={(event, edge) => {
        if (tool !== 'select' || props.panning) return;
        const additive = event.shiftKey || event.ctrlKey || event.metaKey;
        const next = new Set(additive ? selection : []);
        next.add(edge.id);
        props.onSelectionChange(next);
      }}
      onNodeDoubleClick={(_, node) => props.onDoubleClick(node.id, 'node')}
      onEdgeDoubleClick={(_, edge) => props.onDoubleClick(edge.id, 'edge')}
      onPaneClick={(event) => {
        const at = flowPoint(event);
        // 단계 상자의 안쪽은 끌면 화면이 움직이게 포인터를 받지 않습니다. 누르기는 여기서 그 단계를 누른 것으로 넘깁니다.
        const phase = phaseAt(at);
        if (tool === 'decision' || tool === 'deliverable') return props.onPlace(at, phase);
        if (phase) return clickNode(event, phase);
        if (connectFrom) return props.onConnectCancel();
        if (tool === 'flow') props.onFlow(null);
        if (tool === 'select' && selection.size) props.onSelectionChange(new Set());
      }}
      onSelectionStart={() => {
        boxed.current = new Set();
        props.onSelectionChange(new Set());
      }}
      onSelectionEnd={() => {
        boxed.current = null;
      }}
      onNodeDragStart={(_, __, dragged) => {
        cancelDrag.current = false;
        dragStart.current = new Map(dragged.map((node) => [node.id, { ...node.position }]));
        const parents = new Set(dragged.map((node) => node.parentId ?? ''));
        if (parents.size > 1) props.onRejected('여러 단계에 걸친 선택은 함께 옮기지 않습니다.');
      }}
      onNodeDrag={(_, node) => alignGuides(node)}
      onNodeDragStop={(_, __, dragged) => {
        const start = dragStart.current;
        dragStart.current = null;
        setGuides({ x: [], y: [] });
        const revert = () => setState({ source: derived, nodes: derived });
        if (cancelDrag.current || !start) return revert();
        const parents = new Set(dragged.map((node) => node.parentId ?? ''));
        if (parents.size > 1) return revert();
        for (const node of dragged) {
          const reason = dropReason(node);
          if (reason) {
            props.onRejected(`놓을 수 없습니다: ${reason}`);
            return revert();
          }
        }
        const moves = dragged
          .filter((node) => {
            const before = start.get(node.id);
            return before && (before.x !== node.position.x || before.y !== node.position.y);
          })
          .map((node) => ({ id: node.id, x: Math.round(node.position.x / 20) * 20, y: Math.round(node.position.y / 20) * 20 }));
        if (moves.length) props.onMoveNodes(moves);
      }}
      isValidConnection={(connection) => Boolean(connection.source && connection.target && props.connectReason(connection.source, connection.target) === null)}
      onConnect={(connection: Connection) => props.onConnectNodes(connection.source, connection.target)}
      onConnectEnd={(event, connection) => {
        // 손잡이가 아니라 노드 몸통 위에 놓아도 그 노드로 잇습니다(16.3의 1). 손잡이에 놓았으면 onConnect가 처리합니다.
        if (connection.isValid || !connection.fromNode) return;
        const point = 'changedTouches' in event ? event.changedTouches[0] : event;
        if (!point) return;
        const target = document
          .elementsFromPoint(point.clientX, point.clientY)
          .map((element) => element.closest('.react-flow__node')?.getAttribute('data-id'))
          .find((id): id is string => Boolean(id) && id !== connection.fromNode!.id) ?? phaseAt(flowPoint(point));
        if (!target) return;
        const reason = props.connectReason(connection.fromNode.id, target);
        if (reason) props.onRejected(reason);
        else props.onConnectNodes(connection.fromNode.id, target);
      }}
    >
      {props.showGrid && mode !== 'preview' ? <Background variant={BackgroundVariant.Lines} gap={20} className="rm-grid" /> : null}
      {props.showMinimap && mode !== 'preview' ? (
        <MiniMap
          pannable
          zoomable
          className="ps-minimap"
          nodeColor={(node) => PHASE_HEX[phaseKey((node.data as unknown as EditorNodeData).node)] ?? '#64748b'}
          nodeStrokeWidth={0}
        />
      ) : null}
      {shapedEdge ? (
        <EdgeShapeHandles
          key={shapedEdge.id}
          edge={shapedEdge}
          shape={props.shapeOfEdge(shapedEdge.id)}
          onPreview={(shape) => setDraft(shape ? { id: shapedEdge.id, shape } : null)}
          onCommit={(shape) => {
            // 초안에 저장되어 화면 데이터가 바뀔 때까지 놓은 모양을 보입니다.
            setDraft({ id: shapedEdge.id, shape });
            void props.onEdgeShape(shapedEdge.id, shape).finally(() => setDraft(null));
          }}
        />
      ) : null}
      <ViewportPortal>
        {guides.x.map((x) => (
          <div key={`gx-${x}`} className="rm-guide rm-guide-x" style={{ transform: `translate(${x}px, -2000px)` }} />
        ))}
        {guides.y.map((y) => (
          <div key={`gy-${y}`} className="rm-guide rm-guide-y" style={{ transform: `translate(-2000px, ${y}px)` }} />
        ))}
        {compare?.removedNodes.map((node) => (
          <div
            key={`removed-${node.id}`}
            className="rm-removed"
            style={{ transform: `translate(${node.x}px, ${node.y}px)`, width: node.width, height: node.height }}
            aria-hidden="true"
          >
            <span>지움: {node.title}</span>
          </div>
        ))}
        {compare?.proposals?.nodes.map((node) => (
          <div
            key={`proposed-${node.id}`}
            className="rm-proposed"
            data-proposal={node.id}
            style={{ transform: `translate(${node.x}px, ${node.y}px)`, width: node.width, height: node.height }}
            aria-hidden="true"
          >
            <span>{node.label}</span>
          </div>
        ))}
        {compare?.proposals?.lines.length ? (
          <svg className="rm-proposal-lines" aria-hidden="true">
            {compare.proposals.lines.map((line) => (
              <g key={`proposed-line-${line.id}`} data-proposal={line.id}>
                <path className="rm-proposal-line" d={roundedPath(line.points, 5)} />
                <path className="rm-proposal-arrow" d={arrowHead(line.points)} />
                {line.label ? (
                  <text x={line.at.x} y={line.at.y + 4}>
                    {line.label}
                  </text>
                ) : null}
              </g>
            ))}
          </svg>
        ) : null}
      </ViewportPortal>
      {inline && inlineBox ? (
        // 확대 비율과 상관없이 읽고 누를 수 있는 크기로 그립니다(화면 좌표, WCAG 2.5.8).
        <InlineInput
          key={`${inline.kind}:${inline.id}`}
          edit={inline}
          box={{
            x: inlineBox.x * props.viewport.zoom + props.viewport.x,
            y: (inlineBox.y + 16) * props.viewport.zoom + props.viewport.y - 16,
            width: Math.max(inlineBox.width * props.viewport.zoom, 200),
          }}
          onCommit={props.onInlineCommit}
          onCancel={props.onInlineCancel}
        />
      ) : null}
      <Panel position="bottom-left" className="ps-zoom" aria-label="보기 단추">
        <ZoomButtons zoom={props.viewport.zoom} onZoomStep={props.onZoomStep} onZoomReset={props.onZoomReset} onFit={props.onFit} />
        {mode === 'preview' ? null : (
          <div role="group" aria-label="격자와 미니맵" className="ps-zoom-toggles">
            {(
              [
                [ACTION_TOOLS.grid, props.showGrid, props.onGrid],
                [ACTION_TOOLS.minimap, props.showMinimap, props.onMinimap],
              ] as const
            ).map(([tool, on, onToggle]) => (
              <Tooltip key={tool.label} label={tool.label} keys={tool.keys} description={tool.description} side="top">
                {(trigger) => (
                  <button type="button" className="ps-zoom-button" aria-label={tool.label} aria-pressed={on} onClick={onToggle} {...trigger}>
                    <tool.icon className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </Tooltip>
            ))}
          </div>
        )}
      </Panel>
    </ReactFlow>
    </div>
  );
}

/** 캔버스 위 입력란(15.9). 한글 조합 중의 Enter는 확정하지 않습니다(17.4). */
function InlineInput({
  edit,
  box,
  onCommit,
  onCancel,
}: {
  edit: InlineEdit;
  box: { x: number; y: number; width: number };
  onCommit: (edit: InlineEdit, value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(edit.value);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const label = edit.kind === 'edge' ? '엣지 라벨' : '제목';
  const over = edit.kind === 'edge' && value.length > 15;
  return (
    <div className="rm-inline nodrag nopan" style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.width }}>
      <input
        ref={ref}
        data-testid="roadmap-inline"
        aria-label={`${label} 바로 고치기: Enter 확정, Esc 취소`}
        aria-describedby={over ? 'rm-inline-count' : undefined}
        className={`rm-inline-input ${over ? 'is-over' : ''}`}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            done.current = true;
            onCommit(edit, value);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            done.current = true;
            onCancel();
          }
        }}
        onBlur={() => {
          if (!done.current) onCommit(edit, value);
        }}
      />
      {edit.kind === 'edge' ? (
        <span id="rm-inline-count" className={`rm-inline-count ${over ? 'is-over' : ''}`}>
          {over ? `${value.length - 15}자 넘음(E-8)` : `${15 - value.length}자 남음`}
        </span>
      ) : null}
    </div>
  );
}

function ZoomButtons({ zoom, onZoomStep, onZoomReset, onFit }: { zoom: number; onZoomStep: (d: 1 | -1) => void; onZoomReset: () => void; onFit: () => void }) {
  return (
    <div role="group" aria-label="확대·축소" className="flex">
      <Tooltip label="축소" keys="-" side="top">
        {(trigger) => (
          <button type="button" className="ps-zoom-button" aria-label="축소" onClick={() => onZoomStep(-1)} {...trigger}>
            <Minus className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </Tooltip>
      <Tooltip label="100%로" keys="Shift+0" side="top">
        {(trigger) => (
          <button type="button" className="ps-zoom-value" aria-label={`지금 ${Math.round(zoom * 100)}%, 100%로`} onClick={onZoomReset} {...trigger}>
            {Math.round(zoom * 100)}%
          </button>
        )}
      </Tooltip>
      <Tooltip label="확대" keys="=" side="top">
        {(trigger) => (
          <button type="button" className="ps-zoom-button" aria-label="확대" onClick={() => onZoomStep(1)} {...trigger}>
            <Plus className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </Tooltip>
      <Tooltip label="전체 보기" keys="Shift+1" side="top">
        {(trigger) => (
          <button type="button" className="ps-zoom-button" aria-label="전체 보기" onClick={onFit} {...trigger}>
            <Maximize className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </Tooltip>
    </div>
  );
}

/** React Flow 13 캔버스(5단계, 공용 부품 @dsl/roadmap-ui의 노드·엣지). 키·포커스·화면 낭독기 이름은 정책안 17.2를 따릅니다. */
export function FlowCanvas(props: FlowCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { onResize } = props;
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    // 크기를 다음 그리기 차례에 알립니다. 같은 차례에 상태를 바꾸면 React Flow의 노드 크기 관찰과 맞물려
    // WebKit이 "ResizeObserver loop" 오류를 냅니다.
    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => onResize({ width: rect.width, height: rect.height }));
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [onResize]);
  const modeText =
    props.mode === 'preview'
      ? '미리보기 모드 · 사이트와 같은 부품으로 그림'
      : props.mode === 'compare'
        ? '비교 모드 · main과 초안을 겹쳐 그림(고치지 않음)'
        : props.editable
          ? props.connectFrom
            ? `엣지 잇기 · 출발 ${props.connectFrom} · 도착을 누르거나 Tab으로 고르고 Enter, Esc 취소`
            : null
          : '읽기 전용';
  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="로드맵 캔버스"
      aria-roledescription="캔버스"
      aria-describedby="rm-canvas-help"
      tabIndex={0}
      className={`ps-canvas ${props.mode === 'preview' ? 'ps-canvas-preview' : ''} ${props.mode === 'compare' ? 'ps-canvas-compare' : ''} ${props.flow ? 'has-flow' : ''}`}
      data-testid="roadmap-canvas"
      data-region="canvas"
      data-mode={props.mode}
    >
      <p id="rm-canvas-help" className="sr-only">
        Tab으로 노드 사이를 흐름 순서대로 옮기고, Enter로 속성을 엽니다. Space는 고르기, 화살표는 고른 노드 옮기기(고른 것이 없으면 화면 이동), Esc는 고르기
        풀기입니다. 마우스로는 빈 곳을 끌면 화면 이동, 휠은 확대·축소, Shift를 누른 채 빈 곳을 끌면 여럿 고르기입니다. E는 포커스가 있는 노드에서 엣지 잇기, F2는 바로 고치기입니다.
      </p>
      {/* 늘 같은 "편집 모드" 배지는 두지 않고, 평소와 다를 때만 알립니다. */}
      <p className={modeText || props.flow ? 'ps-canvas-mode' : 'sr-only'} aria-live="polite">
        {[modeText, props.mode === 'compare' && props.compare?.proposals ? '파란 점선은 작업자 제안(오른쪽 패널에서 받아들임)' : null, props.flow ? '흐름 보기 중' : null].filter(Boolean).join(' · ')}
      </p>
      {props.siteView ? (
        <ReactFlowProvider>
          <FlowInner {...props} />
        </ReactFlowProvider>
      ) : (
        <div className="ps-canvas-empty">{props.empty}</div>
      )}
    </div>
  );
}
