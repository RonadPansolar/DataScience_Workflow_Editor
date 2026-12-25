/**
 * @dsl/schema/extension — 로드맵 확장의 스키마(정책안 7~10절): 어휘, 방법·방법군 구조 속성, 레시피·시퀀스.
 * 슬롯은 로드맵 파일의 일부라 '@dsl/schema'의 roadmapSchema에 들어 있습니다.
 * '@dsl/schema'에서 다시 내보내지 않습니다. 사이트의 첫 화면 묶음에 확장을 고를 때만 쓰는 코드가 실리지 않게 하려는 것입니다.
 */
export * from './slots.ts';
export * from './vocab.ts';
export * from './methods.ts';
export * from './sequence.ts';
