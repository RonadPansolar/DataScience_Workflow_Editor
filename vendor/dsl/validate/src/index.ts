/**
 * @dsl/validate — 로드맵 검사와 배치·손잡이·도달·순환 계산
 *
 * 검사 스크립트(scripts/build-index.ts), 사이트, 편집기 웹앱이 같은 코드를 씁니다(로드맵 편집기 정책안 24.2).
 * 파일 시스템과 네트워크를 쓰지 않습니다.
 */
export {
  buildRoadmapView,
  layoutRoadmap,
  phaseIds,
  hasSequenceCycle,
  reachableFromStart,
  routeEdges,
  type RoadmapBuildResult,
  type RoadmapFinding,
  type RoadmapPage,
} from './roadmap.ts';
