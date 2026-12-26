import { type ChangeEvent, type CompositionEvent, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Minus, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { RoadmapView as SiteView } from '@dsl/schema';
import { EDGE_SIDES, EDGE_STEP, hasEdgeShape, isSideHorizontal, type EdgeShape } from '@dsl/schema/edge-shape';
import { addBend, canAddBend, canRemoveBend, fullShape, moveEnd, percentNear, removeBend, setBend, setLabelAt, setShift, shapeOf, shiftRange, snapStep } from '@dsl/validate/edge-shape';
import { geometryOf } from './geometry.ts';
import { clearLayout, moveNode, resizePhase, setEdgeShape, snap, updateEdge, updateNode } from '../../core/roadmap/edit.ts';
import { PHASE_INFO, type RoadmapFile, type RoadmapFileEdge, type Side } from '../../core/roadmap/schema.ts';
import type { RoadmapView } from '../../core/roadmap/view.ts';
import { Fold, useHint } from '../shared/Fold.tsx';
import { NodePicker, nodePickerOptions } from './NodePicker.tsx';

// 노드·엣지 패널의 입력란(정책안 15.10). 입력이 0.5초 멈추거나 칸을 떠나면 반영하고,
// 한 칸의 이어진 입력은 되돌리기 한 번으로 셉니다(group). 고칠 수 없는 값은 아래의 읽기 전용 목록에 그대로 보입니다.

export type PanelEdit = (label: string, op: (current: RoadmapFile) => RoadmapFile, group?: string) => void;

export interface PropsEditorProps {
  readonly file: RoadmapFile;
  readonly view: RoadmapView;
  /** 사이트 화면 데이터(엣지가 지나는 자리) */
  readonly siteView: SiteView | null;
  readonly selection: ReadonlySet<string>;
  readonly onEdit: PanelEdit;
  /** 출발·도착 쌍에 만들 수 있는 엣지 종류(5.1) */
  readonly allowed: (from: string, to: string) => readonly RoadmapFileEdge['type'][];
  readonly onReorder: (id: string, direction: -1 | 1) => void;
  readonly orderOf: (id: string) => number | null;
  /** 글자 자리 막대를 미는 동안의 모양(저장하지 않음) */
  readonly onShapePreview: (id: string, shape: EdgeShape) => void;
  /** 고른 것 지우기(확인 창을 거침) */
  readonly onDelete: () => void;
}

const EDGE_LABEL: Record<RoadmapFileEdge['type'], string> = { sequence: '진행 sequence', branch: '판단 갈래 branch', feedback: '되돌아가기 feedback' };
const SIDE_LABEL: Record<Side, string> = { top: '위', right: '오른쪽', bottom: '아래', left: '왼쪽' };

let session = 0;

/** 글 입력란: 0.5초 멈춤·칸 떠남·Enter에 반영. 한글 조합 중에는 반영하지 않습니다(17.4). */
export function TextField({
  id,
  label,
  code,
  value,
  multiline,
  onCommit,
  hint,
}: {
  id: string;
  label: string;
  code: string;
  value: string;
  multiline?: boolean;
  onCommit: (value: string, group: string) => void;
  hint?: ReactNode;
}) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const [focused, setFocused] = useState(false);
  const group = useRef('');
  const timer = useRef<number | null>(null);
  /** 친 뒤 아직 저장에 넘기지 않았는지 */
  const dirty = useRef(false);
  /** 이 칸에 들어온 뒤 마지막으로 저장에 넘긴 글과, 그때의 바깥 값 */
  const sent = useRef<{ readonly text: string; readonly from: string } | null>(null);
  const help = useHint(label, `${id}-hint`, hint);
  // 치고 있는 칸은 바깥 값으로 바꾸지 않습니다. 저장된 값이 돌아올 때 커서가 맨 뒤로 가거나 그사이 친 글자가 사라지기 때문입니다.
  if (seen !== value) {
    setSeen(value);
    if (!focused) setText(value);
  }
  const flush = (next: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return;
    dirty.current = false;
    if (next === (sent.current?.text ?? value)) return;
    sent.current = { text: next, from: value };
    onCommit(next, group.current);
  };
  const schedule = (next: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush(next), 500);
  };
  const common = {
    id,
    className: 'ps-input',
    value: text,
    'aria-describedby': hint ? `${id}-hint` : undefined,
    onFocus: () => {
      session += 1;
      group.current = `${id}:${session}`;
      sent.current = null;
      setFocused(true);
    },
    onBlur: () => {
      setFocused(false);
      // 다 저장된 칸은 저장된 값(앞뒤 공백을 뺀 것 등)으로 맞춥니다. 아직 돌아오지 않았으면 친 글을 두고 기다립니다.
      if (!dirty.current && (sent.current === null || value !== sent.current.from)) setText(value);
      flush(text);
    },
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      dirty.current = true;
      setText(event.target.value);
      if (!(event.nativeEvent as InputEvent).isComposing) schedule(event.target.value);
    },
    // 조합이 끝난 글자는 다음 글자를 기다리지 않고 저장합니다.
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => schedule(event.currentTarget.value),
  };
  return (
    <div className="ps-field">
      <div className="ps-field-head">
        <label htmlFor={id}>
          {label} <code>{code}</code>
        </label>
        {help.button}
      </div>
      {help.text}
      {multiline ? (
        <textarea {...common} rows={3} />
      ) : (
        <input
          {...common}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              flush(text);
            }
          }}
        />
      )}
    </div>
  );
}

/** 20 단위 숫자 입력과 −·+ 단추(16.1의 끌지 않는 길) */
function NumberField({
  id,
  label,
  code,
  value,
  onCommit,
}: {
  id: string;
  label: string;
  code: string;
  value: number;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [seen, setSeen] = useState(value);
  const [typing, setTyping] = useState(false);
  if (seen !== value) {
    setSeen(value);
    if (!typing) setText(String(value));
  }
  const commit = (raw: string) => {
    setTyping(false);
    const n = Number(raw);
    if (!Number.isFinite(n)) return setText(String(value));
    const snapped = snap(n);
    setText(String(snapped));
    if (snapped !== value) onCommit(snapped);
  };
  return (
    <div className="ps-field ps-field-number">
      <label htmlFor={id}>
        {label} <code>{code}</code>
      </label>
      <div className="flex gap-1">
        <input
          id={id}
          className="ps-input"
          type="number"
          step={20}
          value={text}
          onChange={(event) => {
            setTyping(true);
            setText(event.target.value);
          }}
          onBlur={() => typing && commit(text)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit(text);
            }
          }}
        />
        <button type="button" className="ps-button" aria-label={`${label} 20 줄이기`} onClick={() => onCommit(value - 20)}>
          −
        </button>
        <button type="button" className="ps-button" aria-label={`${label} 20 늘리기`} onClick={() => onCommit(value + 20)}>
          +
        </button>
      </div>
    </div>
  );
}

const SIDE_ICON = { top: ArrowUp, right: ArrowRight, bottom: ArrowDown, left: ArrowLeft } as const;
const SIDE_TO: Record<Side, string> = { top: '위로', right: '오른쪽으로', bottom: '아래로', left: '왼쪽으로' };

/** 방향 고르기: 사이트의 "내 연결선 모양" 패널과 같은 네 단추 */
function SideButtons({ label, code, value, onPick }: { label: string; code: string; value: Side; onPick: (side: Side) => void }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="ps-field">
      <span id={id}>
        {label} <code>{code}</code>
      </span>
      <div className="ps-shape-sides">
        {EDGE_SIDES.map((side) => {
          const Icon = SIDE_ICON[side];
          return (
            <button key={side} type="button" className="ps-button" aria-pressed={value === side} onClick={() => value !== side && onPick(side)}>
              <Icon className="size-3" aria-hidden="true" />
              {SIDE_LABEL[side]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 10px씩 옮기는 줄: 이름, 정확한 값, 양쪽 화살표 단추 */
function ShapeNumber({ id, label, code, value, horizontal, fit, onCommit }: { id: string; label: string; code: string; value: number; horizontal: boolean; fit: (value: number) => number; onCommit: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  const [seen, setSeen] = useState(value);
  const [typing, setTyping] = useState(false);
  if (seen !== value) {
    setSeen(value);
    if (!typing) setText(String(value));
  }
  const commit = (raw: string) => {
    setTyping(false);
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n)) return setText(String(value));
    const fitted = fit(n);
    setText(String(fitted));
    if (fitted !== value) onCommit(fitted);
  };
  const sides = horizontal ? (['left', 'right'] as const) : (['top', 'bottom'] as const);
  return (
    <div className="ps-shape-row">
      <label htmlFor={id}>
        {label} <code>{code}</code>
      </label>
      <input
        id={id}
        className="ps-input"
        type="number"
        step={EDGE_STEP}
        value={text}
        onChange={(event) => {
          setTyping(true);
          setText(event.target.value);
        }}
        onBlur={() => typing && commit(text)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          commit(text);
        }}
      />
      {sides.map((side, i) => {
        const next = fit(value + (i === 0 ? -EDGE_STEP : EDGE_STEP));
        const Icon = SIDE_ICON[side];
        return (
          <button key={side} type="button" className="ps-button" aria-label={`${label} ${SIDE_TO[side]} ${EDGE_STEP}px`} disabled={next === value} onClick={() => onCommit(next)}>
            <Icon className="size-3.5" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/** 글자 자리 막대: 미는 동안은 캔버스에 미리 보이기만 하고, 놓으면 한 번에 반영합니다. */
function LabelSlider({ id, text, value, onPreview, onCommit }: { id: string; text: string; value: number; onPreview: (percent: number) => void; onCommit: (percent: number) => void }) {
  const [percent, setPercent] = useState<number | null>(null);
  const commit = () => {
    if (percent === null) return;
    setPercent(null);
    onCommit(percent);
  };
  return (
    <div className="ps-field">
      <label htmlFor={id}>
        "{text}" 글자 자리(출발 쪽 0 – 도착 쪽 100) <code>labelAt</code>
      </label>
      <div className="ps-shape-slider">
        <input
          id={id}
          type="range"
          min={0}
          max={100}
          value={percent ?? value}
          onChange={(event) => {
            const next = Number(event.target.value);
            setPercent(next);
            onPreview(next);
          }}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
        />
        <output htmlFor={id}>{percent ?? value}%</output>
      </div>
    </div>
  );
}

/**
 * 화살표 모양(5.2, 16.9)의 끌지 않는 길. 라이브러리 사이트의 "내 연결선 모양" 패널과 같은 차례·같은 이름이고,
 * 관리자에게는 저장되는 값을 정확히 적는 입력란을 더합니다.
 */
function EdgeShapeFields({ edge, siteView, onShape, onPreview, onDelete }: { edge: RoadmapFileEdge; siteView: SiteView | null; onShape: (label: string, shape: EdgeShape) => void; onPreview: (shape: EdgeShape) => void; onDelete: () => void }) {
  const shown = siteView?.edges.find((item) => item.id === edge.id);
  const geometry = siteView && shown ? geometryOf(siteView, shown) : null;
  if (!geometry) return null;
  const shape = shapeOf(edge);
  const full = fullShape(shape, geometry);
  const key = (field: string) => `rm-edit-${edge.id}-${field}`;
  const within = (range: { min: number; max: number }) => (value: number) => Math.min(Math.max(snapStep(value), range.min), range.max);
  const ends = [
    { end: 'from', name: '출발', side: geometry.fromSide, box: geometry.from, value: full.fromShift ?? 0 },
    { end: 'to', name: '도착', side: geometry.toSide, box: geometry.to, value: full.toShift ?? 0 },
  ] as const;
  return (
    <fieldset className="ps-edge-shape">
      <legend>화살표 모양{hasEdgeShape(shape) ? '' : ' · 자동'}</legend>
      <p className="ps-field-hint">캔버스에서 선 위의 점과 막대를 끌거나, 아래 단추를 누르세요.</p>
      {ends.map((item) => (
        <SideButtons key={item.end} label={`${item.name} 방향`} code={`${item.end}Side`} value={item.side} onPick={(side) => onShape(`${item.name} 방향 바꾸기`, moveEnd(shape, geometry, item.end, side))} />
      ))}
      <div role="group" aria-label="붙는 자리" className="ps-shape-group">
        <span className="ps-shape-title">붙는 자리</span>
        {ends.map((item) => (
          <ShapeNumber
            key={item.end}
            id={key(`${item.end}Shift`)}
            label={`${item.name}점`}
            code={`${item.end}Shift`}
            value={item.value}
            horizontal={!isSideHorizontal(item.side)}
            fit={within(shiftRange(item.box, item.side))}
            onCommit={(value) => onShape(`${item.name}점 옮기기`, setShift(full, item.end, value))}
          />
        ))}
      </div>
      <div role="group" aria-label="꺾이는 자리와 길이" className="ps-shape-group">
        <span className="ps-shape-title">꺾이는 자리와 길이</span>
        {full.bends.map((value, i) => {
          const horizontal = ((i + 1) % 2 === 0) === isSideHorizontal(full.fromSide);
          return (
            <ShapeNumber
              key={i}
              id={key(`bend-${i}`)}
              label={`${i + 1}번째 ${horizontal ? '가로선' : '세로선'}`}
              code={`bends[${i}]`}
              value={value}
              horizontal={!horizontal}
              fit={(next) => setBend(full, geometry, i, next).bends[i] ?? value}
              onCommit={(next) => onShape('꺾이는 자리 옮기기', setBend(full, geometry, i, next))}
            />
          );
        })}
        {full.bends.length === 0 ? <p className="ps-field-hint">한 번만 꺾이는 선입니다. 꺾임을 더하면 자리를 고칠 수 있습니다.</p> : null}
        <div className="ps-shape-pair">
          <button type="button" className="ps-button" disabled={!canAddBend(full)} onClick={() => onShape('꺾임 더하기', addBend(full, geometry))}>
            <Plus className="size-3.5" aria-hidden="true" /> 꺾임 더하기
          </button>
          <button type="button" className="ps-button" disabled={!canRemoveBend(full)} onClick={() => onShape('꺾임 줄이기', removeBend(full, geometry))}>
            <Minus className="size-3.5" aria-hidden="true" /> 꺾임 줄이기
          </button>
        </div>
      </div>
      {edge.label ? (
        <LabelSlider
          id={key('labelAt')}
          text={edge.label}
          value={shape.labelAt ?? percentNear(geometry.points, geometry.label)}
          onPreview={(percent) => onPreview(setLabelAt(shape, percent))}
          onCommit={(percent) => onShape('글자 자리 옮기기', setLabelAt(shape, percent))}
        />
      ) : null}
      <div className="ps-shape-pair ps-shape-end">
        <button type="button" className="ps-button" disabled={!hasEdgeShape(shape)} onClick={() => onShape('화살표를 자동 모양으로', {})}>
          <RotateCcw className="size-3.5" aria-hidden="true" /> 자동 모양으로
        </button>
        <button type="button" className="ps-button ps-button-danger" onClick={onDelete}>
          <Trash2 className="size-3.5" aria-hidden="true" /> 엣지 지우기
        </button>
      </div>
    </fieldset>
  );
}

export function PropsEditor({ file, view, siteView, selection, onEdit, allowed, onReorder, orderOf, onShapePreview, onDelete }: PropsEditorProps) {
  const ids = [...selection];
  const nodes = ids.map((id) => file.nodes.find((node) => node.id === id)).filter((node): node is RoadmapFile['nodes'][number] => Boolean(node));
  if (ids.length > 1) {
    const tasks = nodes.filter((node) => node.type === 'task');
    const allOptional = tasks.length > 0 && tasks.every((node) => node.type === 'task' && node.optional);
    const mixed = tasks.some((node) => node.type === 'task' && node.optional) && !allOptional;
    return (
      <section className="ps-props-edit" aria-label="여럿 고친 값">
        <h3 className="ps-props-title">{ids.length}개 고름 · 공통 필드</h3>
        {tasks.length ? (
          <label className="ps-check">
            <input
              type="checkbox"
              checked={allOptional}
              ref={(element) => {
                if (element) element.indeterminate = mixed;
              }}
              onChange={() => onEdit('선택 작업 표시', (current) => tasks.reduce((next, node) => updateNode(next, node.id, { optional: !allOptional }), current))}
            />
            선택 작업 <code>optional</code> {mixed ? '(여러 값)' : ''}
          </label>
        ) : null}
        <button type="button" className="ps-button" onClick={() => onEdit('기본 배치로', (current) => nodes.reduce((next, node) => clearLayout(next, node.id), current))}>
          고른 노드 기본 배치로
        </button>
      </section>
    );
  }
  const id = ids[0];
  if (!id) return null;
  const node = nodes[0];
  const shown = view.nodes.find((item) => item.id === id);
  if (node && shown) {
    const parent = shown.parent ? view.nodes.find((item) => item.id === shown.parent) : null;
    const relX = parent ? shown.x - parent.x : shown.x;
    const relY = parent ? shown.y - parent.y : shown.y;
    const key = (field: string) => `rm-edit-${id}-${field}`;
    const move = (x: number, y: number) => onEdit('노드 옮기기', (current) => moveNode(current, id, x, y));
    return (
      <section className="ps-props-edit" aria-label="고칠 수 있는 값">
        {node.type === 'decision' || node.type === 'deliverable' ? (
          <>
            <TextField
              id={key('title')}
              label="제목"
              code="title"
              value={node.title}
              onCommit={(value, group) => value.trim() && onEdit('제목 고치기', (current) => updateNode(current, id, { title: value.trim() }), group)}
            />
            <TextField
              id={key('description')}
              label="설명"
              code="description"
              multiline
              value={node.description}
              onCommit={(value, group) => onEdit('설명 고치기', (current) => updateNode(current, id, { description: value }), group)}
            />
          </>
        ) : null}
        {node.type === 'phase' ? (
          <TextField
            id={key('description')}
            label="설명"
            code="description"
            multiline
            value={node.description ?? ''}
            onCommit={(value, group) => onEdit('설명 고치기', (current) => updateNode(current, id, { description: value || null }), group)}
          />
        ) : null}
        {node.type === 'decision' ? (
          <div className="ps-field">
            <label htmlFor={key('parent')}>
              부모 단계 <code>parent</code>
            </label>
            <select
              id={key('parent')}
              className="ps-input"
              value={node.parent}
              onChange={(event) => {
                const next = event.target.value;
                // 다른 단계로 옮기면 좌표를 지우고 새 단계의 빈 칸에 놓습니다(16.2: 부모는 끌어서 바꾸지 않음).
                onEdit('다른 단계로 옮기기', (current) => clearLayout(updateNode(current, id, { parent: next }), id));
              }}
            >
              {file.nodes
                .filter((item) => item.type === 'phase')
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.type === 'phase' ? `${PHASE_INFO[item.phase].title} (${item.id})` : item.id}
                  </option>
                ))}
            </select>
          </div>
        ) : null}
        {node.type === 'task' ? (
          <>
            <label className="ps-check">
              <input type="checkbox" checked={Boolean(node.optional)} onChange={() => onEdit('선택 작업 표시', (current) => updateNode(current, id, { optional: !node.optional }))} />
              선택 작업 <code>optional</code>
            </label>
            <div className="ps-field-line">
              <span>
                순서 <code>order</code>: {orderOf(id) ?? '–'}번째
              </span>
              <button type="button" className="ps-button ps-button-sm" onClick={() => onReorder(id, -1)}>
                <ArrowUp className="size-3.5" aria-hidden="true" /> 위로
              </button>
              <button type="button" className="ps-button ps-button-sm" onClick={() => onReorder(id, 1)}>
                <ArrowDown className="size-3.5" aria-hidden="true" /> 아래로
              </button>
            </div>
          </>
        ) : null}
        <Fold id="node-position" title={node.type === 'phase' ? '위치와 크기' : '위치'} note={`x ${relX}, y ${relY}${shown.placed ? '' : ' · 기본 배치'}`}>
        <div className="ps-field-row">
          <NumberField id={key('x')} label="위치 x" code="x" value={relX} onCommit={(x) => move(x, relY)} />
          <NumberField id={key('y')} label="위치 y" code="y" value={relY} onCommit={(y) => move(relX, y)} />
        </div>
        {node.type === 'phase' ? (
          <div className="ps-field-row">
            <NumberField id={key('w')} label="폭" code="width" value={shown.width} onCommit={(w) => onEdit('단계 상자 크기', (current) => resizePhase(current, id, w, shown.height))} />
            <NumberField id={key('h')} label="높이" code="height" value={shown.height} onCommit={(h) => onEdit('단계 상자 크기', (current) => resizePhase(current, id, shown.width, h))} />
          </div>
        ) : null}
        <button type="button" className="ps-button justify-self-start" onClick={() => onEdit('기본 배치로', (current) => clearLayout(current, id))} disabled={!shown.placed}>
          <RotateCcw className="size-3.5" aria-hidden="true" /> 기본 배치로
        </button>
        </Fold>
      </section>
    );
  }
  const edge = file.edges.find((item) => item.id === id);
  if (!edge) return null;
  const key = (field: string) => `rm-edit-${id}-${field}`;
  const types = [...new Set([edge.type, ...allowed(edge.from, edge.to)])];
  const nodeOptions = nodePickerOptions(file, (nodeId) => view.nodes.find((item) => item.id === nodeId)?.title ?? nodeId);
  return (
    <section className="ps-props-edit" aria-label="고칠 수 있는 값">
      {/* 고른 화살표를 바로 고칠 수 있게 모양을 맨 위에 둡니다(사이트에서 선을 누르면 열리는 패널과 같은 자리 역할). */}
      <EdgeShapeFields
        key={id}
        edge={edge}
        siteView={siteView}
        onShape={(label, shape) => onEdit(label, (current) => setEdgeShape(current, id, shape))}
        onPreview={(shape) => onShapePreview(id, shape)}
        onDelete={onDelete}
      />
      <div className="ps-field">
        <label htmlFor={key('type')}>
          종류 <code>type</code>
        </label>
        <select id={key('type')} className="ps-input" value={edge.type} onChange={(event) => onEdit('종류 바꾸기', (current) => updateEdge(current, id, { type: event.target.value as RoadmapFileEdge['type'] }))}>
          {types.map((type) => (
            <option key={type} value={type}>
              {EDGE_LABEL[type]}
            </option>
          ))}
        </select>
      </div>
      <TextField
        id={key('label')}
        label="라벨"
        code="label"
        value={edge.label ?? ''}
        hint={edge.type === 'branch' ? '판단 갈래에는 라벨이 꼭 있어야 합니다(E-5). 15자 안팎으로 씁니다(E-8).' : '15자를 넘으면 경고입니다(E-8).'}
        onCommit={(value, group) => onEdit('라벨 고치기', (current) => updateEdge(current, id, { label: value.trim() || null }), group)}
      />
      <Fold id="edge-ends" title="출발과 도착 바꾸기">
      {/* 출발·도착은 찾기 목록이 펼쳐지므로 두 칸으로 나누지 않고 위아래로 둡니다. */}
      <div className="ps-field-stack">
        <div className="ps-field">
          <label htmlFor={key('from')}>
            출발 <code>from</code>
          </label>
          <NodePicker key={`${id}-from`} id={key('from')} className="ps-input" options={nodeOptions} value={edge.from} onChange={(value) => onEdit('출발 바꾸기', (current) => updateEdge(current, id, { from: value }))} />
        </div>
        <div className="ps-field">
          <label htmlFor={key('to')}>
            도착 <code>to</code>
          </label>
          <NodePicker key={`${id}-to`} id={key('to')} className="ps-input" options={nodeOptions} value={edge.to} onChange={(value) => onEdit('도착 바꾸기', (current) => updateEdge(current, id, { to: value }))} />
        </div>
      </div>
      </Fold>
    </section>
  );
}
