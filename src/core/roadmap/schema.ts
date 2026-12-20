// 로드맵 스키마와 격자 규칙은 라이브러리의 공용 부품 @dsl/schema(고정 사본 vendor/dsl/schema, dsl-packages.json)를 씁니다
// (로드맵 편집기 정책안 24.2·24.7). 여기에는 편집기에만 있는 값을 둡니다.
export {
  PHASES,
  GRID,
  LAYOUT,
  roadmapNodeSchema,
  roadmapEdgeSchema,
  roadmapSchema,
  type Phase,
  type RoadmapFile,
  type RoadmapFileNode,
  type RoadmapFileEdge,
  type Side,
} from '@dsl/schema';
import type { Phase } from '@dsl/schema';

export const ROADMAP_PATH = 'content/roadmap/crisp-dm.json';

/** 단계 이름과 색(라이브러리 lib/kb-schema.ts의 PHASE_INFO, components/roadmap의 PHASE_HEX) */
export const PHASE_INFO: Record<Phase, { title: string; en: string; color: string }> = {
  bu: { title: '비즈니스 이해', en: 'Business Understanding', color: '#0ea5e9' },
  du: { title: '데이터 이해', en: 'Data Understanding', color: '#14b8a6' },
  dp: { title: '데이터 준비', en: 'Data Preparation', color: '#f59e0b' },
  mo: { title: '모델링', en: 'Modeling', color: '#8b5cf6' },
  ev: { title: '평가', en: 'Evaluation', color: '#f43f5e' },
  de: { title: '배포', en: 'Deployment', color: '#10b981' },
};
