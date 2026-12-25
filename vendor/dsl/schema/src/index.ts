/**
 * @dsl/schema — 로드맵 데이터의 스키마와 형식
 *
 * 라이브러리 사이트, 검사 스크립트(scripts/build-index.ts), 편집기 웹앱이 함께 씁니다
 * (로드맵 편집기 정책안 24.2). 파일 시스템이나 네트워크를 쓰지 않습니다.
 * 사이트의 첫 화면 묶음처럼 Zod를 싣지 않을 곳은 '@dsl/schema/phases', '@dsl/schema/roadmap-edit-format'에서 읽습니다.
 */
export * from './phases.ts';
export * from './edge-shape.ts';
export * from './roadmap.ts';
export * from './roadmap-edit-format.ts';
// 작업자 편집 파일의 Zod 스키마는 '@dsl/schema/roadmap-edit', 공개 JSON Schema는 '@dsl/schema/roadmap-edit-json'에서 읽습니다.
// 여기서 다시 내보내지 않는 까닭: 사이트의 첫 화면 묶음이 '@dsl/schema'를 읽으므로, 편집을 시작할 때만 쓰는 코드가 실리지 않게 합니다.
