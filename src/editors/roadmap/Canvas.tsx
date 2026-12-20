import { Diamond, Flag, Maximize, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { roundedPath, type RoadmapView, type ViewNode } from '../../core/roadmap/view.ts';
import { Tooltip } from '../shared/Tooltip.tsx';
import { clampZoom, type ToolId } from './tools.ts';

export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export type ViewMode = 'edit' | 'preview' | 'compare';

const STATUS_LABEL: Record<string, string> = { draft: '작성 중', review: '검수 중', published: '공개', deprecated: '폐기' };
const LEVEL_LABEL: Record<string, string> = { beginner: '입문', intermediate: '중급', advanced: '고급' };

export function nodeTypeLabel(node: ViewNode): string {
  switch (node.type) {
    case 'phase':
      return '단계';
    case 'task':
      return '작업';
    case 'decision':
      return '판단';
    case 'deliverable':
      return '최종 산출물';
  }
}

export function statusLabel(status: string | null): string | null {
  return status ? (STATUS_LABEL[status] ?? status) : null;
}

export function levelLabel(level: string | null): string | null {
  return level ? (LEVEL_LABEL[level] ?? level) : null;
}

/** 화면 낭독기가 읽는 노드 이름의 앞뒤(정책안 17.2: 종류, 순서와 제목, 단계, 상태). 제목은 보이는 글을 그대로 씁니다. */
export function nodeNameParts(node: ViewNode, phaseTitle: string | null, problems: number, taskCount: number): { prefix: string; suffix: string } {
  let prefix: string;
  if (node.type === 'phase') prefix = `단계 ${node.order ?? ''}. `;
  else if (node.type === 'task') prefix = `작업 ${node.order ?? ''}. `;
  else prefix = `${nodeTypeLabel(node)}. `;
  const parts: string[] = [];
  if (node.type === 'phase') parts.push(`작업 ${taskCount}개`);
  if (node.type !== 'phase' && phaseTitle) parts.push(`${phaseTitle} 단계`);
  if (node.optional) parts.push('선택 작업');
  const status = statusLabel(node.status);
  if (status && node.type === 'task') parts.push(status);
  if (problems) parts.push(`문제 ${problems}개`);
  return { prefix, suffix: parts.length ? `, ${parts.join(', ')}` : '' };
}

interface CanvasProps {
  /** 고른 노드가 있어 화살표가 노드를 옮기는지(정책안 16.1). 아니면 화살표는 화면을 옮깁니다. */
  readonly arrowsMoveSelection?: boolean;
  readonly view: RoadmapView | null;
  /** 로드맵이 없을 때 가운데에 보일 안내 */
  readonly empty: ReactNode;
  readonly tool: ToolId;
  readonly panning: boolean;
  readonly mode: ViewMode;
  readonly viewport: Viewport;
  readonly onViewport: (viewport: Viewport) => void;
  readonly onResize: (size: { width: number; height: number }) => void;
  readonly size: { readonly width: number; readonly height: number };
  readonly selection: ReadonlySet<string>;
  readonly onSelect: (id: string | null, additive: boolean) => void;
  readonly onActivate: (id: string) => void;
  readonly flow: { nodes: ReadonlySet<string>; edges: ReadonlySet<string> } | null;
  readonly onFlow: (id: string | null) => void;
  readonly showGrid: boolean;
  readonly showMinimap: boolean;
  readonly problemsByTarget: ReadonlyMap<string, number>;
  readonly onZoomStep: (direction: 1 | -1) => void;
  readonly onZoomReset: () => void;
  readonly onFit: () => void;
}

export function RoadmapCanvas(props: CanvasProps) {
  const { view, viewport, onViewport, onResize, selection, flow, tool, mode } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef(viewport);
  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; id: number } | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) onResize({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [onResize]);

  // 휠: Ctrl/⌘(또는 트랙패드 오므리기)는 확대·축소, 나머지는 화면 이동. passive가 아닌 리스너라야 기본 동작을 막습니다.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = viewportRef.current;
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect();
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const zoom = clampZoom(current.zoom * Math.exp(-event.deltaY * 0.0015));
        const scale = zoom / current.zoom;
        onViewport({ zoom, x: px - (px - current.x) * scale, y: py - (py - current.y) * scale });
      } else {
        const dx = event.shiftKey ? event.deltaY : event.deltaX;
        const dy = event.shiftKey ? 0 : event.deltaY;
        onViewport({ ...current, x: current.x - dx, y: current.y - dy });
      }
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [onViewport]);

  const phaseTitle = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of view?.nodes ?? []) if (node.type === 'phase') map.set(node.id, node.title);
    return map;
  }, [view]);

  const taskCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const node of view?.nodes ?? []) if (node.type === 'task' && node.parent) map.set(node.parent, (map.get(node.parent) ?? 0) + 1);
    return map;
  }, [view]);

  // 정책안 17.2의 흐름 순서: 단계 → 그 단계의 작업(순서대로) → 판단, 마지막에 최종 산출물
  const ordered = useMemo(() => {
    if (!view) return [] as ViewNode[];
    const result: ViewNode[] = [];
    const phases = view.nodes.filter((node) => node.type === 'phase').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    for (const phase of phases) {
      result.push(phase);
      const kids = view.nodes.filter((node) => node.parent === phase.id);
      result.push(...kids.filter((node) => node.type === 'task').sort((a, b) => a.y - b.y));
      result.push(...kids.filter((node) => node.type === 'decision').sort((a, b) => a.y - b.y));
    }
    result.push(...view.nodes.filter((node) => node.type === 'deliverable'));
    for (const node of view.nodes) if (!result.includes(node)) result.push(node);
    return result;
  }, [view]);

  const startPan = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const onNode = target.closest('[data-node]');
    // 확대·축소 단추, 미니맵, 빈 상태의 링크는 화면 이동을 시작하지 않습니다(포인터를 잡으면 누르기가 사라짐).
    if (!onNode && target.closest('button, a, input, .ps-minimap')) return;
    const wantsPan = event.button === 1 || props.panning || tool === 'pan' || (!onNode && event.button === 0);
    if (!wantsPan) return;
    if (!onNode && event.button === 0 && tool !== 'pan' && !props.panning) {
      // 빈 곳을 누르면 선택과 흐름을 풉니다(끌면 화면 이동).
      if (tool === 'flow') props.onFlow(null);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, vx: viewport.x, vy: viewport.y, id: event.pointerId };
    if (event.button === 1 || props.panning || tool === 'pan') event.preventDefault();
  };

  const movePan = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    onViewport({ ...viewportRef.current, x: d.vx + event.clientX - d.x, y: d.vy + event.clientY - d.y });
  };

  const endPan = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const moved = Math.hypot(event.clientX - d.x, event.clientY - d.y) > 3;
    drag.current = null;
    const onNode = (event.target as HTMLElement).closest('[data-node]');
    if (!moved && !onNode && tool === 'select') props.onSelect(null, false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || props.arrowsMoveSelection) return;
    const element = containerRef.current;
    if (!element) return;
    const step = event.shiftKey ? 0.5 : 0.1;
    const dx = element.clientWidth * step;
    const dy = element.clientHeight * step;
    const move = (x: number, y: number) => {
      event.preventDefault();
      onViewport({ ...viewport, x: viewport.x + x, y: viewport.y + y });
    };
    switch (event.key) {
      case 'ArrowLeft':
        move(dx, 0);
        break;
      case 'ArrowRight':
        move(-dx, 0);
        break;
      case 'ArrowUp':
        move(0, dy);
        break;
      case 'ArrowDown':
        move(0, -dy);
        break;
    }
  };

  const gridStyle: CSSProperties = props.showGrid && mode !== 'preview'
    ? { backgroundSize: `${20 * viewport.zoom}px ${20 * viewport.zoom}px`, backgroundPosition: `${viewport.x}px ${viewport.y}px` }
    : {};

  const renderNode = (node: ViewNode) => {
    const selected = selection.has(node.id);
    const dimmed = flow ? !flow.nodes.has(node.id) : false;
    const problems = props.problemsByTarget.get(node.id) ?? 0;
    const { prefix, suffix } = nodeNameParts(node, node.parent ? (phaseTitle.get(node.parent) ?? null) : null, problems, taskCount.get(node.id) ?? 0);
    const handle = {
      'data-node': node.id,
      'aria-pressed': selected,
      onClick: (event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
        if (tool === 'pan' || props.panning) return;
        if (tool === 'flow') props.onFlow(node.id);
        else props.onSelect(node.id, event.shiftKey || event.ctrlKey || event.metaKey);
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (tool === 'flow') props.onFlow(node.id);
          else props.onActivate(node.id);
        } else if (event.key === ' ' && !event.repeat) {
          event.preventDefault();
          props.onSelect(node.id, true);
        }
      },
    };
    const cls = `${selected ? 'is-selected' : ''} ${dimmed ? 'is-dimmed' : ''}`;
    const style = { left: node.x, top: node.y, width: node.width, height: node.height, '--phase': node.color } as CSSProperties;
    const badge = problems ? (
      <span className="rm-badge" aria-hidden="true">
        {problems}
      </span>
    ) : null;
    if (node.type === 'phase') {
      return (
        <div key={node.id} className={`rm-phase ${dimmed ? 'is-dimmed' : ''}`} style={style}>
          <button type="button" className={`rm-phase-head ${cls}`} {...handle}>
            <span className="rm-phase-index" aria-hidden="true">
              {node.order}
            </span>
            <span className="min-w-0 flex-1">
              <span className="sr-only">{prefix}</span>
              <span className="rm-phase-title">{node.title}</span>
              <span className="sr-only">{suffix}</span>
              <span className="rm-phase-en" aria-hidden="true">
                {node.crispTask}
              </span>
            </span>
            <span className="rm-phase-count" aria-hidden="true">
              작업 {taskCount.get(node.id) ?? 0}
            </span>
            {badge}
          </button>
        </div>
      );
    }
    if (node.type === 'task') {
      const status = statusLabel(node.status);
      const level = levelLabel(node.level);
      return (
        <button key={node.id} type="button" className={`rm-node rm-task ${node.status === 'draft' ? 'is-draft' : ''} ${cls}`} style={style} {...handle}>
          <span className="rm-task-meta" aria-hidden="true">
            <span className="rm-task-order">{node.order ?? '–'}</span>
            {level ? <span className="rm-chip">{level}</span> : null}
            {node.optional ? <span className="rm-chip">선택</span> : null}
            {status && node.status !== 'published' ? <span className="rm-chip rm-chip-status">{status}</span> : null}
          </span>
          <span className="rm-task-title">
            <span className="sr-only">{prefix}</span>
            {node.title}
            <span className="sr-only">{suffix}</span>
          </span>
          {badge}
        </button>
      );
    }
    if (node.type === 'decision') {
      return (
        <button key={node.id} type="button" className={`rm-node rm-decision ${cls}`} style={style} {...handle}>
          <Diamond className="size-4 shrink-0" aria-hidden="true" />
          <span className="rm-task-title">
            <span className="sr-only">{prefix}</span>
            {node.title}
            <span className="sr-only">{suffix}</span>
          </span>
          {badge}
        </button>
      );
    }
    return (
      <button key={node.id} type="button" className={`rm-node rm-deliverable ${cls}`} style={style} {...handle}>
        <Flag className="size-4 shrink-0" aria-hidden="true" />
        <span className="rm-task-title">
          <span className="sr-only">{prefix}</span>
          {node.title}
          <span className="sr-only">{suffix}</span>
        </span>
        {badge}
      </button>
    );
  };

  const bounds = view?.bounds;
  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="로드맵 캔버스"
      aria-roledescription="캔버스"
      aria-describedby="rm-canvas-help"
      tabIndex={0}
      className={`ps-canvas ${props.showGrid && mode !== 'preview' ? 'ps-canvas-grid' : ''} ${mode === 'preview' ? 'ps-canvas-preview' : ''} ${tool === 'pan' || props.panning ? 'cursor-grab' : ''} ${flow ? 'has-flow' : ''}`}
      style={gridStyle}
      data-testid="roadmap-canvas"
      data-region="canvas"
      onPointerDown={startPan}
      onPointerMove={movePan}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      onKeyDown={onKeyDown}
    >
      <p id="rm-canvas-help" className="sr-only">
        Tab으로 노드 사이를 흐름 순서대로 옮기고, Enter로 속성을 엽니다. Space는 고르기, 화살표는 화면 이동, Esc는 고르기 풀기입니다.
      </p>
      <p className="ps-canvas-mode" aria-live="polite">
        {mode === 'preview' ? '미리보기 모드 · 사이트에서 보이는 모양에 가깝게' : '편집 모드 · 읽기 전용 미리보기'}
        {flow ? ' · 흐름 보기 중' : ''}
      </p>
      {view && bounds ? (
        <div className="ps-canvas-layer" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}>
          <svg
            className="rm-edges"
            width={bounds.x + bounds.width + 200}
            height={bounds.y + bounds.height + 200}
            overflow="visible"
            aria-hidden="true"
          >
            <defs>
              {(['sequence', 'branch', 'feedback'] as const).map((type) => (
                <marker key={type} id={`rm-arrow-${type}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" className={`rm-arrow rm-arrow-${type}`} />
                </marker>
              ))}
            </defs>
            {view.edges.map((edge) => {
              const dim = flow ? !flow.edges.has(edge.id) : false;
              const selected = selection.has(edge.id);
              const d = roundedPath(edge.points);
              return (
                <g key={edge.id} className={`rm-edge rm-edge-${edge.type} ${dim ? 'is-dimmed' : ''} ${selected ? 'is-selected' : ''}`}>
                  <path d={d} className="rm-edge-line" markerEnd={`url(#rm-arrow-${edge.type})`} />
                  <path
                    d={d}
                    className="rm-edge-hit"
                    data-node={edge.id}
                    onClick={(event) => {
                      if (tool === 'select') props.onSelect(edge.id, event.shiftKey || event.ctrlKey || event.metaKey);
                    }}
                  />
                </g>
              );
            })}
          </svg>
          {ordered.map(renderNode)}
          {view.edges
            .filter((edge) => edge.label)
            .map((edge) => (
              <span
                key={`label-${edge.id}`}
                className={`rm-edge-label rm-edge-label-${edge.type} ${flow && !flow.edges.has(edge.id) ? 'is-dimmed' : ''}`}
                style={{ left: edge.labelPoint.x, top: edge.labelPoint.y }}
                aria-hidden="true"
              >
                {edge.label}
              </span>
            ))}
        </div>
      ) : (
        <div className="ps-canvas-empty">{props.empty}</div>
      )}
      {view ? (
        <div className="ps-zoom" role="group" aria-label="확대·축소">
          <Tooltip label="축소" keys="-" side="top">
            {(trigger) => (
              <button type="button" className="ps-zoom-button" aria-label="축소" onClick={() => props.onZoomStep(-1)} {...trigger}>
                <Minus className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </Tooltip>
          <Tooltip label="100%로" keys="Shift+0" side="top">
            {(trigger) => (
              <button type="button" className="ps-zoom-value" aria-label={`지금 ${Math.round(viewport.zoom * 100)}%, 100%로`} onClick={props.onZoomReset} {...trigger}>
                {Math.round(viewport.zoom * 100)}%
              </button>
            )}
          </Tooltip>
          <Tooltip label="확대" keys="=" side="top">
            {(trigger) => (
              <button type="button" className="ps-zoom-button" aria-label="확대" onClick={() => props.onZoomStep(1)} {...trigger}>
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </Tooltip>
          <Tooltip label="전체 보기" keys="Shift+1" side="top">
            {(trigger) => (
              <button type="button" className="ps-zoom-button" aria-label="전체 보기" onClick={props.onFit} {...trigger}>
                <Maximize className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </Tooltip>
        </div>
      ) : null}
      {view && props.showMinimap && mode !== 'preview' ? <Minimap view={view} viewport={viewport} size={props.size} onViewport={onViewport} /> : null}
    </div>
  );
}

function Minimap({ view, viewport, size, onViewport }: { view: RoadmapView; viewport: Viewport; size: { width: number; height: number }; onViewport: (viewport: Viewport) => void }) {
  const W = 200;
  const H = 120;
  const pad = 40;
  const bx = view.bounds.x - pad;
  const by = view.bounds.y - pad;
  const bw = view.bounds.width + pad * 2;
  const bh = view.bounds.height + pad * 2;
  const scale = Math.min(W / bw, H / bh);
  const cw = size.width;
  const ch = size.height;
  // 지금 보이는 영역(캔버스 좌표)
  const vx = -viewport.x / viewport.zoom;
  const vy = -viewport.y / viewport.zoom;
  const vw = cw / viewport.zoom;
  const vh = ch / viewport.zoom;
  const toCanvas = (clientX: number, clientY: number, rect: DOMRect) => ({
    x: (clientX - rect.left) / scale + bx,
    y: (clientY - rect.top) / scale + by,
  });
  const center = (event: PointerEvent<SVGSVGElement>) => {
    const p = toCanvas(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
    onViewport({ ...viewport, x: cw / 2 - p.x * viewport.zoom, y: ch / 2 - p.y * viewport.zoom });
  };
  return (
    <svg
      className="ps-minimap"
      width={W}
      height={H}
      role="img"
      aria-label="미니맵: 누르면 그 자리로 화면을 옮깁니다"
      onPointerDown={(event) => {
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        center(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) center(event);
      }}
    >
      {view.nodes.map((node) => (
        <rect
          key={node.id}
          x={(node.x - bx) * scale}
          y={(node.y - by) * scale}
          width={Math.max(1, node.width * scale)}
          height={Math.max(1, node.height * scale)}
          rx={2}
          fill={node.color}
          fillOpacity={node.type === 'phase' ? 0.25 : 0.9}
        />
      ))}
      <rect className="ps-minimap-view" x={(vx - bx) * scale} y={(vy - by) * scale} width={vw * scale} height={vh * scale} />
    </svg>
  );
}
