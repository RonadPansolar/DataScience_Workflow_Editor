import { useState } from 'react';
import { FormDialog } from '../../components/FormDialog.tsx';
import { PHASE_INFO, PHASES, type RoadmapFile, type RoadmapFileEdge, type RoadmapFileNode, type Side } from '../../core/roadmap/schema.ts';
import { suggestEdgeId, suggestNodeId } from '../../core/roadmap/edit.ts';

// 로드맵 편집기의 입력 창(로드맵 편집기 정책안 15.5 속성 입력, 16.1의 "끌지 않고" 길).
// 판단·최종 산출물 더하기와 고치기, 엣지 잇기와 고치기, 순서 바꾸기, 지우기 확인을 한 곳에 둡니다.

const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];
const SIDE_LABEL: Record<Side, string> = { top: '위', right: '오른쪽', bottom: '아래', left: '왼쪽' };
const EDGE_LABEL: Record<RoadmapFileEdge['type'], string> = { sequence: '진행 sequence', branch: '판단 갈래 branch', feedback: '되돌아가기 feedback' };

function nodeName(file: RoadmapFile, id: string): string {
  const node = file.nodes.find((item) => item.id === id);
  if (!node) return id;
  const title = 'title' in node && node.title ? node.title : null;
  return title ? `${title} (${id})` : id;
}

/** at: 누른 자리(판단은 단계 상자 기준, 최종 산출물은 캔버스 좌표). 없으면 빈 칸(6.1) */
export type NodeDraft = { readonly mode: 'add-decision' | 'add-deliverable' | 'edit'; readonly id: string | null; readonly parent?: string; readonly at?: { readonly x: number; readonly y: number } };

export interface NodeValues {
  readonly id: string;
  readonly parent: string;
  readonly title: string;
  readonly description: string;
}

/** 판단·최종 산출물 더하기와 노드 고치기(단계: 설명, 판단: 단계·제목·설명, 최종 산출물: 제목·설명) */
export function NodeDialog({ file, draft, onConfirm, onCancel }: { file: RoadmapFile; draft: NodeDraft; onConfirm: (values: NodeValues) => void; onCancel: () => void }) {
  const existing = draft.id ? file.nodes.find((node) => node.id === draft.id) : undefined;
  const type: RoadmapFileNode['type'] = existing?.type ?? (draft.mode === 'add-deliverable' ? 'deliverable' : 'decision');
  const phases = file.nodes.filter((node): node is Extract<RoadmapFileNode, { type: 'phase' }> => node.type === 'phase');
  const [parent, setParent] = useState(existing && (existing.type === 'decision' || existing.type === 'task') ? existing.parent : (draft.parent ?? phases[0]?.id ?? ''));
  const [title, setTitle] = useState(existing && 'title' in existing ? existing.title : '');
  const [description, setDescription] = useState(existing && 'description' in existing ? (existing.description ?? '') : '');
  const [id, setId] = useState(existing?.id ?? '');
  const suggested = suggestNodeId(file, type === 'deliverable' ? 'deliverable' : 'decision', title || undefined);
  const finalId = existing ? existing.id : id.trim() || suggested;
  const isNew = !existing;
  const titleEditable = type === 'decision' || type === 'deliverable';
  const reason =
    titleEditable && !title.trim()
      ? '제목을 적으세요.'
      : titleEditable && !description.trim()
        ? '설명을 적으세요(판단은 기준과 갈래로 가는 조건).'
        : isNew && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(finalId)
          ? 'id는 영문 소문자·숫자·하이픈으로 씁니다.'
          : isNew && file.nodes.concat().some((node) => node.id === finalId)
            ? '같은 id가 이미 있습니다.'
            : null;
  const label = type === 'decision' ? '판단' : type === 'deliverable' ? '최종 산출물' : type === 'phase' ? '단계' : '작업';
  return (
    <FormDialog
      open
      title={isNew ? `${label} 더하기` : `${label} 고치기 — ${finalId}`}
      confirmLabel={isNew ? `${label} 더하기` : '고치기'}
      disabledReason={reason}
      testId="roadmap-node-dialog"
      onConfirm={() => onConfirm({ id: finalId, parent, title: title.trim(), description: description.trim() })}
      onCancel={onCancel}
    >
      <div className="grid gap-3">
        {type === 'decision' ? (
          <label className="grid gap-1">
            <span>
              단계 <code className="text-xs">parent</code>
            </span>
            <select className="input" value={parent} onChange={(event) => setParent(event.target.value)}>
              {phases.map((phase) => (
                <option key={phase.id} value={phase.id}>
                  {PHASE_INFO[phase.phase].title} ({phase.id})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {titleEditable ? (
          <label className="grid gap-1">
            <span>
              제목 <code className="text-xs">title</code>
              {type === 'decision' ? ' — 물음 꼴(예: 데이터가 분석에 충분한가?)' : ' — 명사구'}
            </span>
            <input className="input" value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} data-testid="node-title" />
          </label>
        ) : null}
        <label className="grid gap-1">
          <span>
            설명 <code className="text-xs">description</code>
            {type === 'decision' ? ' — 판단 기준과 각 갈래로 가는 조건' : ''}
          </span>
          <textarea className="input min-h-20" value={description} maxLength={600} onChange={(event) => setDescription(event.target.value)} data-testid="node-description" />
        </label>
        {isNew ? (
          <label className="grid gap-1">
            <span>
              id <code className="text-xs">id</code> — 비우면 {suggested}. 한 번 정하면 바꾸지 않습니다(정책안 4.1)
            </span>
            <input className="input" value={id} placeholder={suggested} onChange={(event) => setId(event.target.value)} data-testid="node-id" />
          </label>
        ) : null}
        {type === 'task' ? <p className="text-sm">작업의 제목·설명·산출물은 작업 단계 페이지에서 고칩니다(데이터베이스 편집기).</p> : null}
      </div>
    </FormDialog>
  );
}

export type EdgeDraft = { readonly id: string | null; readonly from?: string; readonly to?: string };

export interface EdgeValues {
  readonly id: string;
  readonly type: RoadmapFileEdge['type'];
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly fromSide: Side | null;
  readonly toSide: Side | null;
}

/** 엣지 잇기와 고치기(16.3의 끌지 않고·키보드 길, 엣지 패널의 출발·도착 목록) */
export function EdgeDialog({
  file,
  draft,
  allowed,
  onConfirm,
  onCancel,
}: {
  file: RoadmapFile;
  draft: EdgeDraft;
  /** 출발·도착 쌍에 만들 수 있는 종류(5.1). 없으면 세 종류 모두 */
  allowed?: (from: string, to: string) => readonly RoadmapFileEdge['type'][];
  onConfirm: (values: EdgeValues) => void;
  onCancel: () => void;
}) {
  const existing = draft.id ? file.edges.find((edge) => edge.id === draft.id) : undefined;
  const fromNode = file.nodes.find((node) => node.id === (existing?.from ?? draft.from));
  const defaultType: RoadmapFileEdge['type'] = existing?.type ?? (fromNode?.type === 'decision' ? 'branch' : 'sequence');
  const [chosenType, setType] = useState<RoadmapFileEdge['type']>(defaultType);
  const [from, setFrom] = useState(existing?.from ?? draft.from ?? '');
  const [to, setTo] = useState(existing?.to ?? draft.to ?? '');
  const ALL = Object.keys(EDGE_LABEL) as RoadmapFileEdge['type'][];
  const typeOptions = from && to && allowed ? [...new Set([...(existing && existing.from === from && existing.to === to ? [existing.type] : []), ...allowed(from, to)])] : ALL;
  const type: RoadmapFileEdge['type'] = typeOptions.includes(chosenType) ? chosenType : (typeOptions[0] ?? chosenType);
  const [label, setLabel] = useState(existing?.label ?? '');
  const [fromSide, setFromSide] = useState<Side | ''>(existing?.fromSide ?? '');
  const [toSide, setToSide] = useState<Side | ''>(existing?.toSide ?? '');
  const [id, setId] = useState('');
  const isNew = !existing;
  const suggested = from && to ? suggestEdgeId(file, { type, from, to, label }) : '';
  const finalId = existing ? existing.id : id.trim() || suggested;
  const order = PHASES.flatMap((phase) => {
    const phaseNode = file.nodes.find((node) => node.type === 'phase' && node.phase === phase);
    if (!phaseNode) return [];
    return [phaseNode, ...file.nodes.filter((node) => (node.type === 'task' || node.type === 'decision') && node.parent === phaseNode.id)];
  }).concat(file.nodes.filter((node) => node.type === 'deliverable'));
  const reason = !from || !to ? '출발과 도착을 고르세요.' : from === to ? '출발과 도착이 같습니다.' : typeOptions.length === 0 ? '이 출발·도착에는 이을 수 있는 엣지 종류가 없습니다(5.1 표).' : type === 'branch' && !label.trim() ? '판단 갈래에는 라벨을 적습니다(예, 아니오).' : isNew && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(finalId) ? 'id는 영문 소문자·숫자·하이픈으로 씁니다.' : null;
  const nodeSelect = (value: string, onChange: (value: string) => void, testId: string) => (
    <select className="input" value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId}>
      <option value="">고르세요</option>
      {order.map((node) => (
        <option key={node.id} value={node.id}>
          {nodeName(file, node.id)}
        </option>
      ))}
    </select>
  );
  const sideSelect = (value: Side | '', onChange: (value: Side | '') => void, name: string) => (
    <label className="grid gap-1">
      <span>{name}</span>
      <select className="input" value={value} onChange={(event) => onChange(event.target.value as Side | '')}>
        <option value="">기본(빌드가 고름)</option>
        {SIDES.map((side) => (
          <option key={side} value={side}>
            {SIDE_LABEL[side]}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <FormDialog
      open
      title={isNew ? '엣지 잇기' : `엣지 고치기 — ${finalId}`}
      confirmLabel={isNew ? '엣지 잇기' : '고치기'}
      disabledReason={reason}
      wide
      testId="roadmap-edge-dialog"
      onConfirm={() => onConfirm({ id: finalId, type, from, to, label: label.trim(), fromSide: fromSide || null, toSide: toSide || null })}
      onCancel={onCancel}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 sm:col-span-2">
          <span>
            종류 <code className="text-xs">type</code>
          </span>
          <select className="input" value={type} onChange={(event) => setType(event.target.value as RoadmapFileEdge['type'])} data-testid="edge-type">
            {typeOptions.map((value) => (
              <option key={value} value={value}>
                {EDGE_LABEL[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          <span>
            출발 <code className="text-xs">from</code>
          </span>
          {nodeSelect(from, setFrom, 'edge-from')}
        </label>
        <label className="grid gap-1">
          <span>
            도착 <code className="text-xs">to</code>
          </span>
          {nodeSelect(to, setTo, 'edge-to')}
        </label>
        <label className="grid gap-1 sm:col-span-2">
          <span>
            라벨 <code className="text-xs">label</code> — branch는 필수, feedback은 되돌아가는 이유를 권장, sequence는 쓰지 않음. 10자 안팎
          </span>
          <input className="input" value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} data-testid="edge-label" />
        </label>
        {sideSelect(fromSide, setFromSide, '출발 손잡이 fromSide')}
        {sideSelect(toSide, setToSide, '도착 손잡이 toSide')}
        {isNew ? (
          <label className="grid gap-1 sm:col-span-2">
            <span>id — 비우면 {suggested || '출발과 도착을 고르면 제안'}(정책안 5.2)</span>
            <input className="input" value={id} placeholder={suggested} onChange={(event) => setId(event.target.value)} data-testid="edge-id" />
          </label>
        ) : null}
      </div>
    </FormDialog>
  );
}

/** 순서 바꾸기(16.4): 새 순서와 sequence 엣지를 다시 잇는 안 */
export function ReorderDialog({
  file,
  ordered,
  titleOf,
  onConfirm,
  onCancel,
}: {
  file: RoadmapFile;
  ordered: readonly string[];
  titleOf: (id: string) => string;
  onConfirm: (rewire: boolean) => void;
  onCancel: () => void;
}) {
  const [rewire, setRewire] = useState(true);
  void file;
  return (
    <FormDialog open title="작업 순서 바꾸기" confirmLabel="순서 바꾸기" testId="roadmap-reorder-dialog" onConfirm={() => onConfirm(rewire)} onCancel={onCancel}>
      <p className="mb-2 text-sm">그 단계 작업 단계 페이지들의 order를 1부터 다시 매겨 이 편집 묶음에 넣습니다(정책안 4.2). 새 순서:</p>
      <ol className="mb-3 list-decimal pl-6 text-sm">
        {ordered.map((id) => (
          <li key={id}>{titleOf(id)}</li>
        ))}
      </ol>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={rewire} onChange={(event) => setRewire(event.target.checked)} data-testid="reorder-rewire" />
        그 단계의 sequence 엣지도 새 순서로 다시 잇기(판이 오릅니다)
      </label>
    </FormDialog>
  );
}

/** 지우기 확인(16.5): 함께 지워지는 엣지와 닿지 않게 되는 작업, 기본 흐름 엣지(5.3) */
export function DeleteDialog({ items, onConfirm, onCancel }: { items: readonly string[]; onConfirm: () => void; onCancel: () => void }) {
  return (
    <FormDialog open title="지우기" confirmLabel="지우기" tone="danger" testId="roadmap-delete-dialog" onConfirm={onConfirm} onCancel={onCancel}>
      <p className="mb-2 text-sm">지우면 다음 일이 일어납니다. 지운 뒤에도 Ctrl/⌘+Z로 되돌릴 수 있습니다.</p>
      <ul className="list-disc pl-6 text-sm">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </FormDialog>
  );
}
