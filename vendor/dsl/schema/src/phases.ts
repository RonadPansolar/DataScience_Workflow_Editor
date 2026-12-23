/**
 * CRISP-DM 단계와 화면 이름 (라이브러리 lib/kb-schema.ts에서 옮김)
 *
 * 사이트, 검사 스크립트, 편집기 웹앱이 함께 쓰는 값입니다. 바꾸면 세 곳이 함께 바뀝니다.
 */

export const PHASES = ['bu', 'du', 'dp', 'mo', 'ev', 'de'] as const;
export type Phase = (typeof PHASES)[number];

export const PHASE_INFO: Record<
  Phase,
  { folder: string; title: string; en: string; color: string; summary: string }
> = {
  bu: {
    folder: 'business-understanding',
    title: '비즈니스 이해',
    en: 'Business Understanding',
    color: 'sky',
    summary: '무엇을 왜 분석하는지 정하고 성공 기준을 세웁니다.',
  },
  du: {
    folder: 'data-understanding',
    title: '데이터 이해',
    en: 'Data Understanding',
    color: 'teal',
    summary: '데이터를 모으고 구조·분포·품질을 확인합니다.',
  },
  dp: {
    folder: 'data-preparation',
    title: '데이터 준비',
    en: 'Data Preparation',
    color: 'amber',
    summary: '분석에 쓸 데이터를 고르고 정제·변환·통합합니다.',
  },
  mo: {
    folder: 'modeling',
    title: '모델링',
    en: 'Modeling',
    color: 'violet',
    summary: '기법을 고르고 검증 방법을 설계해 모델을 만듭니다.',
  },
  ev: {
    folder: 'evaluation',
    title: '평가',
    en: 'Evaluation',
    color: 'rose',
    summary: '모델이 비즈니스 목표를 달성하는지 판단합니다.',
  },
  de: {
    folder: 'deployment',
    title: '배포',
    en: 'Deployment',
    color: 'emerald',
    summary: '결과를 현업에 적용하고 운영·회고 계획을 세웁니다.',
  },
};

/* ------------------------------------------------------------------ */
/* 페이지 유형                                                          */
/* ------------------------------------------------------------------ */

/** 작업 단계 페이지 컬렉션 폴더(content/kb/<폴더>). 단계 개요 페이지가 없을 때의 주소에 씁니다. */
export const STEP_FOLDER = 'steps';

export const STATUS_LABEL = {
  draft: '작성 중',
  review: '검수 중',
  published: '공개',
  deprecated: '폐기 예정',
} as const;

export const LEVEL_LABEL = {
  beginner: '입문',
  intermediate: '중급',
  advanced: '고급',
} as const;
