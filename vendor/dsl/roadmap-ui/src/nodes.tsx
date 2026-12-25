'use client';
/**
 * 로드맵 노드 부품 (라이브러리 components/roadmap/nodes.tsx에서 옮김, 구축 5-1)
 *
 * 사이트의 로드맵 화면과 편집기 웹앱의 로드맵 편집기가 같은 노드를 그립니다(로드맵 편집기 정책안 24.2 @dsl/roadmap-ui).
 * 글자에는 --phase-ink(글자용 단계 색)를 쓰고, 정하지 않은 화면에서는 --phase를 씁니다.
 * 완료 체크처럼 사이트에만 있는 기능은 RoadmapUiProvider로 받습니다. 받지 않으면 완료 체크를 그리지 않습니다.
 */
import { memo, type ReactNode } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Check, Diamond, FileText, GripHorizontal } from 'lucide-react';
import { cn } from 'cn';
import {
  LEVEL_LABEL,
  PHASES,
  type ViewDecisionNode,
  type ViewDeliverableNode,
  type ViewPhaseNode,
  type ViewTaskNode,
} from '@dsl/schema';
import { useCompletion } from './context.tsx';

export type PhaseFlowNode = Node<{ node: ViewPhaseNode }, 'phase'>;
export type TaskFlowNode = Node<{ node: ViewTaskNode; highlighted?: boolean }, 'task'>;
/** mine: 작업자가 만든 노드(작업자 모드, 로드맵 편집기 정책안 24.3). 글자로 "내 판단"·"내 산출물"을 보입니다. */
export type DecisionFlowNode = Node<{ node: ViewDecisionNode; highlighted?: boolean; mine?: boolean }, 'decision'>;
export type DeliverableFlowNode = Node<{ node: ViewDeliverableNode; highlighted?: boolean; mine?: boolean }, 'deliverable'>;
export type RoadmapFlowNode = PhaseFlowNode | TaskFlowNode | DecisionFlowNode | DeliverableFlowNode;

const NONE: readonly string[] = [];

const SIDES = [
  ['top', Position.Top],
  ['right', Position.Right],
  ['bottom', Position.Bottom],
  ['left', Position.Left],
] as const;

/** 네 면 모두에 들어오는/나가는 손잡이. 연결선은 빌드 스크립트가 고른 손잡이로 이어집니다. */
function SideHandles({ skip = [] as string[] }) {
  return (
    <>
      {SIDES.map(([side, pos]) =>
        skip.includes(side) ? null : (
          <span key={side}>
            <Handle type="target" id={`${side}-in`} position={pos} isConnectable={false} />
            <Handle type="source" id={`${side}-out`} position={pos} isConnectable={false} />
          </span>
        ),
      )}
    </>
  );
}

function CheckButton({ id, title }: { id: string; title: string }) {
  const completion = useCompletion();
  if (!completion) return null;
  const { isDone, toggle } = completion;
  const done = isDone(id);
  return (
    <button
      type="button"
      className={cn(
        'nodrag nopan flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors',
        done ? 'border-[var(--done)] bg-[var(--done)] text-white' : 'border-fd-border bg-fd-background hover:border-[var(--done)]',
      )}
      aria-pressed={done}
      aria-label={done ? `${title} 완료 취소` : `${title} 완료로 표시`}
      onClick={(e) => {
        e.stopPropagation();
        toggle(id);
      }}
    >
      {done && <Check className="size-3" strokeWidth={3} aria-hidden />}
    </button>
  );
}

export const PhaseNode = memo(function PhaseNode({ data }: NodeProps<PhaseFlowNode>) {
  const n = data.node;
  const completed = useCompletion()?.completed ?? NONE;
  const done = n.taskIds.filter((id) => completed.includes(id)).length;
  const total = n.taskIds.length;
  const index = PHASES.indexOf(n.phase) + 1;
  const feedbackSlots: ReactNode[] = [];
  for (let k = 0; k < n.feedbackInHandles; k++) {
    feedbackSlots.push(
      <Handle
        key={k}
        type="target"
        id={`top-in-${k}`}
        position={Position.Top}
        isConnectable={false}
        style={{ left: `${((k + 1) / (n.feedbackInHandles + 1)) * 100}%` }}
      />,
    );
  }
  return (
    <div
      data-phase={n.phase}
      className="h-full w-full rounded-2xl border-2 border-[var(--phase)]/45 bg-[var(--phase-tint)]"
    >
      <div className="phase-drag flex h-12 cursor-grab items-center gap-2 px-3 active:cursor-grabbing">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--phase-ink,var(--phase))] text-xs font-bold text-white dark:text-black">
          {index}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-bold leading-tight text-[var(--phase-ink,var(--phase))]">{n.title}</span>
          <span className="block truncate text-[11px] leading-tight text-fd-muted-foreground">{n.en}</span>
        </span>
        <span className="shrink-0 text-right text-[11px] leading-tight text-fd-muted-foreground">
          <span className="block font-semibold text-fd-foreground">
            {done}/{total}
          </span>
          완료
        </span>
        <GripHorizontal className="size-3.5 shrink-0 text-fd-muted-foreground/60" aria-hidden />
      </div>
      <div className="mx-3 h-1 overflow-hidden rounded-full bg-fd-muted">
        <div
          className="h-full rounded-full bg-[var(--phase)] transition-[width]"
          style={{ width: `${total ? (done / total) * 100 : 0}%` }}
        />
      </div>
      {/* 단계 사이 진행: 머리말 높이(24px)에 손잡이 */}
      <Handle type="target" id="left-in" position={Position.Left} isConnectable={false} style={{ top: 24 }} />
      <Handle type="source" id="right-out" position={Position.Right} isConnectable={false} style={{ top: 24 }} />
      <Handle type="source" id="top-out" position={Position.Top} isConnectable={false} />
      <Handle type="source" id="bottom-out" position={Position.Bottom} isConnectable={false} />
      {/* 손잡이(fromSide·toSide)를 적은 선도 그려지도록 네 면 모두 들어오고 나갑니다(정책안 5.2). 없으면 선이 사라졌습니다. */}
      <Handle type="target" id="top-in" position={Position.Top} isConnectable={false} />
      <Handle type="target" id="right-in" position={Position.Right} isConnectable={false} style={{ top: 24 }} />
      <Handle type="target" id="bottom-in" position={Position.Bottom} isConnectable={false} />
      <Handle type="source" id="left-out" position={Position.Left} isConnectable={false} style={{ top: 24 }} />
      {feedbackSlots}
    </div>
  );
});

export const TaskNode = memo(function TaskNode({ data }: NodeProps<TaskFlowNode>) {
  const n = data.node;
  const done = useCompletion()?.isDone(n.id) ?? false;
  const extra = n.outputs.length - 1;
  return (
    <div
      data-phase={n.phase}
      className={cn(
        'flex h-full w-full flex-col justify-between rounded-lg border border-l-4 border-fd-border border-l-[var(--phase)] bg-fd-card px-2.5 py-1.5 shadow-sm transition-[opacity,box-shadow]',
        done && 'border-[var(--done)] border-l-[var(--done)] bg-[color-mix(in_oklab,var(--done)_6%,var(--color-fd-card))]',
        // 작성 중: 글자까지 흐리면 대비가 4.5:1에 못 미치므로 바탕·왼쪽 띠·제목만 옅게 합니다(WCAG 1.4.3). 글자로는 "작성 중" 칩이 알립니다.
        n.status === 'draft' && !done && 'border-l-[var(--phase)]/40 bg-fd-card/40 shadow-none',
        data.highlighted && 'ring-2 ring-fd-primary ring-offset-2 ring-offset-fd-background',
      )}
      title={n.description}
    >
      <div className="flex items-center gap-1 text-[11px] leading-none text-fd-muted-foreground">
        <span className="font-semibold text-[var(--phase-ink,var(--phase))]">{n.order}</span>
        {n.level && <span className="rounded bg-fd-muted px-1 py-0.5">{LEVEL_LABEL[n.level]}</span>}
        {n.status === 'draft' && <span className="rounded bg-fd-muted px-1 py-0.5">작성 중</span>}
        {n.optional && <span>(선택)</span>}
        {n.errorsTotal > 0 && (
          <span className="rounded bg-red-500/10 px-1 py-0.5 text-red-700 dark:text-red-300">에러 {n.errorsTotal}</span>
        )}
        <span className="ms-auto" />
        <CheckButton id={n.id} title={n.title} />
      </div>
      <div className={cn('truncate text-[13.5px] leading-tight', n.status === 'draft' && !done ? 'font-medium text-fd-muted-foreground' : 'font-semibold text-fd-foreground')}>{n.title}</div>
      <div className="flex items-center gap-1 overflow-hidden text-[11px] leading-tight text-fd-muted-foreground">
        <span className="truncate">{n.crispTask}</span>
        <span className="ms-auto shrink-0 truncate rounded bg-fd-muted px-1 py-0.5" title={n.outputs.join(', ')}>
          {n.outputs[0]}
          {extra > 0 ? ` +${extra}` : ''}
        </span>
      </div>
      <SideHandles />
    </div>
  );
});

export const DecisionNode = memo(function DecisionNode({ data }: NodeProps<DecisionFlowNode>) {
  const n = data.node;
  return (
    <div
      data-phase={n.phase}
      data-mine={data.mine ? '' : undefined}
      className={cn(
        'flex h-full w-full items-center gap-2.5 rounded-lg border-2 border-dashed border-[var(--phase)]/60 bg-fd-background px-3',
        data.highlighted && 'ring-2 ring-fd-primary ring-offset-2',
      )}
      title={n.description}
    >
      <Diamond className="size-6 shrink-0 fill-[var(--phase)]/15 text-[var(--phase)]" aria-hidden />
      <span className="min-w-0">
        <span className="block text-[11px] text-fd-muted-foreground">{data.mine ? '내 판단' : '판단'}</span>
        <span className="block text-[13px] font-semibold leading-snug">{n.title}</span>
      </span>
      <SideHandles />
    </div>
  );
});

export const DeliverableNode = memo(function DeliverableNode({ data }: NodeProps<DeliverableFlowNode>) {
  const n = data.node;
  return (
    <div
      data-phase="de"
      data-mine={data.mine ? '' : undefined}
      className={cn(
        'flex h-full w-full flex-col items-center justify-center gap-1 rounded-lg border-[3px] border-[var(--phase)] bg-fd-card px-2 text-center shadow-sm',
        data.mine && 'border-dashed',
        data.highlighted && 'ring-2 ring-fd-primary ring-offset-2',
      )}
      title={n.description}
    >
      {data.mine ? <span className="text-[11px] leading-none text-fd-muted-foreground">내 산출물</span> : <FileText className="size-5 text-[var(--phase)]" aria-hidden />}
      <span className="text-[12.5px] font-semibold leading-tight">{n.title}</span>
      <SideHandles />
    </div>
  );
});

export const nodeTypes = {
  phase: PhaseNode,
  task: TaskNode,
  decision: DecisionNode,
  deliverable: DeliverableNode,
};
