import type { RoadmapFlowNode } from '@dsl/roadmap-ui';

/**
 * 파일이 바뀌어 노드를 새로 만들 때, 크기가 그대로인 노드는 React Flow가 잰 크기(measured)를 넘깁니다.
 * React Flow는 measured가 없는 새 노드 객체의 손잡이 위치를 버리는데, 크기가 그대로면 다시 재지 않아
 * 엣지가 모두 그려지지 않는 일이 있었습니다(2026-12-25 관리자 제보: 전체 보기에서 연결선이 보이지 않음).
 */
export function keepMeasured(next: readonly RoadmapFlowNode[], previous: readonly RoadmapFlowNode[]): RoadmapFlowNode[] {
  const before = new Map(previous.map((node) => [node.id, node]));
  // 손잡이 구성이 바뀌면(단계 상자 위쪽 손잡이 수, 편집 손잡이) 넘기지 않아 React Flow가 손잡이를 다시 잽니다.
  const handles = (node: RoadmapFlowNode) => {
    const data = node.data as { node?: { feedbackInHandles?: number }; editHandles?: boolean; resizable?: boolean };
    return `${node.type}|${data.node?.feedbackInHandles ?? ''}|${data.editHandles ? 1 : 0}|${data.resizable ? 1 : 0}`;
  };
  return next.map((node) => {
    const old = before.get(node.id);
    if (!old?.measured || old.width !== node.width || old.height !== node.height || handles(old) !== handles(node)) return node;
    return { ...node, measured: old.measured } as RoadmapFlowNode;
  });
}
