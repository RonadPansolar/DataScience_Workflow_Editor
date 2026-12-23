/**
 * @dsl/roadmap-ui — 로드맵 노드·엣지 부품
 *
 * 라이브러리 사이트(작업자 모드)와 편집기 웹앱(관리자 모드)이 함께 씁니다(로드맵 편집기 정책안 24.2).
 * 모양은 Tailwind CSS 클래스와 사이트의 색 변수(--phase, --done, fd-*)로 정합니다. 쓰는 쪽이 이 폴더를 Tailwind 원본으로 넣고 변수를 정의합니다.
 */
export {
  PhaseNode,
  TaskNode,
  DecisionNode,
  DeliverableNode,
  nodeTypes,
  type PhaseFlowNode,
  type TaskFlowNode,
  type DecisionFlowNode,
  type DeliverableFlowNode,
  type RoadmapFlowNode,
} from './nodes.tsx';
export { RoadmapUiProvider, useCompletion, type RoadmapCompletion } from './context.tsx';
export { PHASE_HEX, toFlowNode, toFlowEdge, nodeIndex, type FlowNodeOptions } from './flow.ts';
