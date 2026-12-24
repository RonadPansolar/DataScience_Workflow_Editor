import type { ViewNode } from '../../core/roadmap/view.ts';

// 캔버스가 함께 쓰는 이름과 표시 도우미. 캔버스 자체는 FlowCanvas.tsx(React Flow 13, 5단계)입니다.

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
