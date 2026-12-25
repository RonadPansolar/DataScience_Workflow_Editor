/**
 * @dsl/validate — 로드맵 검사와 배치·손잡이·도달·순환 계산, 엣지 규칙(5.1), 작업자 편집(24.4~24.6)
 *
 * 검사 스크립트(scripts/build-index.ts), 사이트, 편집기 웹앱이 같은 코드를 씁니다(로드맵 편집기 정책안 24.2).
 * 파일 시스템과 네트워크를 쓰지 않습니다. 사이트의 첫 화면 묶음은 Zod를 싣지 않도록
 * '@dsl/validate/edges', '@dsl/validate/roadmap-edit'에서 읽고, 검사·다시 얹기·파일은 편집을 시작할 때
 * '@dsl/validate/roadmap-edit-check'에서 늦게 불러옵니다.
 */
export {
  buildRoadmapView,
  feedbackStandsIn,
  layoutRoadmap,
  phaseIds,
  hasSequenceCycle,
  reachableFromStart,
  routeEdges,
  type RoadmapBuildResult,
  type RoadmapFinding,
  type RoadmapPage,
} from './roadmap.ts';
export * from './edges.ts';
export * from './edge-route.ts';
export * from './edge-shape.ts';
export * from './roadmap-edit.ts';
export * from './roadmap-edit-check.ts';
