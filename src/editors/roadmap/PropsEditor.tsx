import { useRef, useState, type ReactNode } from 'react';
import type { RoadmapView as SiteView } from '@dsl/schema';
import { EDGE_STEP, hasEdgeShape, isSideHorizontal, type EdgeShape } from '@dsl/schema/edge-shape';
import { addBend, canAddBend, canRemoveBend, fullShape, percentNear, removeBend, setBend, setLabelAt, setShift, shapeOf, shiftRange, snapStep } from '@dsl/validate/edge-shape';
import { geometryOf } from './geometry.ts';
import { clearLayout, moveNode, resizePhase, setEdgeShape, snap, updateEdge, updateNode } from '../../core/roadmap/edit.ts';
import { PHASE_INFO, type RoadmapFile, type RoadmapFileEdge, type Side } from '../../core/roadmap/schema.ts';
import type { RoadmapView } from '../../core/roadmap/view.ts';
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
}

const EDGE_LABEL: Record<RoadmapFileEdge['type'], string> = { sequence: '진행 sequence', branch: '판단 갈래 branch', feedback: '되돌아가기 feedback' };
const SIDE_LABEL: Record<Side, string> = { top: '위', right: '오른쪽', bottom: '아래', left: '왼쪽' };

let session = 0;

/** 글 입력란: 0.5초 멈춤·칸 떠남·Enter에 반영. 한글 조합 중에는 반영하지 않습니다(17.4). */
function TextField({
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
  const group = useRef('');
  const timer = useRef<number | null>(null);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  const flush = (next: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (next !== value) onCommit(next, group.current);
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
    },
    onBlur: () => flush(text),
  };
  return (
    <div className="ps-field">
      <label htmlFor={id}>
        {label} <code>{code}</code>
      </label>
      {multiline ? (
        <textarea
          {...common}
          rows={3}
          onChange={(event) => {
            setText(event.target.value);
            if (!event.nativeEvent || !(event.nativeEvent as InputEvent).isComposing) schedule(event.target.value);
          }}
        />
      ) : (
        <input
          {...common}
          onChange={(event) => {
            setText(event.target.value);
            if (!(event.nativeEvent as InputEvent).isComposing) schedule(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              flush(text);
            }
          }}
        />
      )}
      {hint ? (
        <p id={`${id}-hint`} className="ps-field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** 단위(기본 20) 숫자 입력과 −·+ 단추(16.1의 끌지 않는 길) */
function NumberField({
  id,
  label,
  code,
  value,
  onCommit,
  step = 20,
  fit = snap,
}: {
  id: string;
  label: string;
  code: string;
  value: number;
  onCommit: (value: number) => void;
  step?: number;
  /** 적은 값을 쓸 수 있는 값으로 맞춤 */
  fit?: (value: number) => number;
}) {
  const [text, setText] = useState(String(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(String(value));
  }
  const commit = (raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return setText(String(value));
    const snapped = fit(n);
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
          step={step}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => commit(text)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit(text);
            }
          }}
        />
        <button type="button" className="ps-button" aria-label={`${label} ${step} 줄이기`} disabled={fit(value - step) === value} onClick={() => onCommit(fit(value - step))}>
          −
        </button>
        <button type="button" className="ps-button" aria-label={`${label} ${step} 늘리기`} disabled={fit(value + step) === value} onClick={() => onCommit(fit(value + step))}>
          +
        </button>
      </div>
    </div>
  );
}

/** 화살표 모양(5.2, 16.9)의 끌지 않는 길: 붙는 자리, 꺾이는 자리, 라벨 자리 */
function EdgeShapeFields({ edge, siteView, onShape }: { edge: RoadmapFileEdge; siteView: SiteView | null; onShape: (label: string, shape: EdgeShape) => void }) {
  const shown = siteView?.edges.find((item) => item.id === edge.id);
  const geometry = siteView && shown ? geometryOf(siteView, shown) : null;
  if (!geometry) return null;
  const shape = shapeOf(edge);
  const full = fullShape(shape, geometry);
  const key = (field: string) => `rm-edit-${edge.id}-${field}`;
  const within = (range: { min: number; max: number }) => (value: number) => Math.min(Math.max(snapStep(value), range.min), range.max);
  const ends = [
    { end: 'from', label: '출발점 옮기기', code: 'fromShift', range: shiftRange(geometry.from, geometry.fromSide), value: full.fromShift ?? 0 },
    { end: 'to', label: '도착점 옮기기', code: 'toShift', range: shiftRange(geometry.to, geometry.toSide), value: full.toShift ?? 0 },
  ] as const;
  return (
    <fieldset className="ps-edge-shape">
      <legend>화살표 모양</legend>
      <p className="ps-field-hint">캔버스에서 선 위의 점(방향과 붙는 자리), 막대(꺾이는 자리), 라벨을 끌어도 됩니다.</p>
      <div className="ps-field-row">
        {ends.map((item) => (
          <NumberField
            key={item.end}
            id={key(item.code)}
            label={item.label}
            code={item.code}
            value={item.value}
            step={EDGE_STEP}
            fit={within(item.range)}
            onCommit={(value) => onShape(item.label, setShift(full, item.end, value))}
          />
        ))}
      </div>
      {full.bends.map((value, i) => {
        const horizontal = ((i + 1) % 2 === 0) === isSideHorizontal(full.fromSide);
        return (
          <NumberField
            key={i}
            id={key(`bend-${i}`)}
            label={`${i + 1}번째 ${horizontal ? '가로선 y' : '세로선 x'}`}
            code={`bends[${i}]`}
            value={value}
            step={EDGE_STEP}
            fit={(next) => setBend(full, geometry, i, next).bends[i] ?? value}
            onCommit={(next) => onShape('꺾이는 자리 옮기기', setBend(full, geometry, i, next))}
          />
        );
      })}
      <div className="flex flex-wrap gap-1">
        <button type="button" className="ps-button" disabled={!canAddBend(full)} onClick={() => onShape('꺾임 더하기', addBend(full, geometry))}>
          꺾임 더하기
        </button>
        <button type="button" className="ps-button" disabled={!canRemoveBend(full)} onClick={() => onShape('꺾임 줄이기', removeBend(full, geometry))}>
          꺾임 줄이기
        </button>
      </div>
      {edge.label ? (
        <NumberField
          id={key('labelAt')}
          label="라벨 자리(%)"
          code="labelAt"
          value={shape.labelAt ?? percentNear(geometry.points, geometry.label)}
          step={5}
          fit={(value) => Math.min(Math.max(Math.round(value), 0), 100)}
          onCommit={(value) => onShape('라벨 자리 옮기기', setLabelAt(shape, value))}
        />
      ) : null}
      <button type="button" className="ps-button" disabled={!hasEdgeShape(shape)} onClick={() => onShape('화살표 모양 기본값으로', {})}>
        모양 기본값으로
      </button>
    </fieldset>
  );
}

export function PropsEditor({ file, view, siteView, selection, onEdit, allowed, onReorder, orderOf }: PropsEditorProps) {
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
            <div className="ps-field">
              <span>
                순서 <code>order</code>: {orderOf(id) ?? '–'}번째
              </span>
              <div className="flex gap-1">
                <button type="button" className="ps-button" onClick={() => onReorder(id, -1)}>
                  위로
                </button>
                <button type="button" className="ps-button" onClick={() => onReorder(id, 1)}>
                  아래로
                </button>
              </div>
            </div>
          </>
        ) : null}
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
        <button type="button" className="ps-button" onClick={() => onEdit('기본 배치로', (current) => clearLayout(current, id))} disabled={!shown.placed}>
          기본 배치로
        </button>
      </section>
    );
  }
  const edge = file.edges.find((item) => item.id === id);
  if (!edge) return null;
  const key = (field: string) => `rm-edit-${id}-${field}`;
  const types = [...new Set([edge.type, ...allowed(edge.from, edge.to)])];
  const nodeOptions = nodePickerOptions(file, (nodeId) => view.nodes.find((item) => item.id === nodeId)?.title ?? nodeId);
  const sideSelect = (field: 'fromSide' | 'toSide', label: string) => (
    <div className="ps-field">
      <label htmlFor={key(field)}>
        {label} <code>{field}</code>
      </label>
      <select
        id={key(field)}
        className="ps-input"
        value={edge[field] ?? ''}
        onChange={(event) => onEdit('손잡이 바꾸기', (current) => updateEdge(current, id, { [field]: (event.target.value || null) as Side | null }))}
      >
        <option value="">기본값</option>
        {(Object.keys(SIDE_LABEL) as Side[]).map((side) => (
          <option key={side} value={side}>
            {SIDE_LABEL[side]}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <section className="ps-props-edit" aria-label="고칠 수 있는 값">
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
      <TextField
        id={key('label')}
        label="라벨"
        code="label"
        value={edge.label ?? ''}
        hint={edge.type === 'branch' ? '판단 갈래에는 라벨이 꼭 있어야 합니다(E-5). 15자 안팎으로 씁니다(E-8).' : '15자를 넘으면 경고입니다(E-8).'}
        onCommit={(value, group) => onEdit('라벨 고치기', (current) => updateEdge(current, id, { label: value.trim() || null }), group)}
      />
      <div className="ps-field-row">
        {sideSelect('fromSide', '출발 손잡이')}
        {sideSelect('toSide', '도착 손잡이')}
      </div>
      <EdgeShapeFields edge={edge} siteView={siteView} onShape={(label, shape) => onEdit(label, (current) => setEdgeShape(current, id, shape))} />
    </section>
  );
}
