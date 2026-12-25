/**
 * 실험 시퀀스와 레시피(로드맵 편집기 정책안 10절, 설계 초안 5절). 둘은 같은 모양이고 kind와 id만 다릅니다.
 * 레시피: content/roadmap/recipes/recipe-*.json. 시퀀스: 작업자의 브라우저와 *.dsl-sequence.json 파일.
 */
import { z } from 'zod';
import { SLOT_MODES, vocabKey } from './slots.ts';

export const SEQUENCE_SCHEMA_VERSION = 1;

/** 조합 수의 기본 상한(경고, Q-5)과 최대치(실행 불가, Q-6). 정책안 10.2, 23.2 */
export const COMBINATION_LIMITS = { warn: 24, max: 100 } as const;

const pageId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const isoTime = z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))?$/, '날짜(YYYY-MM-DD)나 ISO 시각입니다');
const paramValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const stepKey = z.string().regex(/^[a-z][a-z0-9]*$/, '단계 key는 s5처럼 영문 소문자로 시작합니다');
const count = z.number().int().min(0);

const choice = z.strictObject({
  mode: z.enum(SLOT_MODES),
  options: z.array(z.strictObject({ method: pageId, params: z.record(z.string(), paramValue).optional() })),
});

const body = {
  schemaVersion: z.literal(SEQUENCE_SCHEMA_VERSION),
  title: z.string().min(1),
  description: z.string().min(1).optional(),
  createdAt: isoTime.optional(),
  updatedAt: isoTime.optional(),
  basedOn: z.strictObject({
    roadmap: pageId,
    roadmapVersion: z.number().int().positive(),
    catalogRef: z.string().min(1).optional(),
    recipe: z.string().regex(/^recipe-[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  }),
  /** 함께 볼 튜토리얼(guide 페이지 id) */
  guide: pageId.optional(),
  contexts: z.array(vocabKey).default([]),
  dataProfile: z.strictObject({
    rows: count.optional(),
    target: z.strictObject({ name: z.string().optional(), kind: vocabKey, positiveRate: z.number().min(0).max(1).optional() }),
    features: z.record(vocabKey, count),
    missingRate: z.number().min(0).max(1).optional(),
  }),
  steps: z
    .array(
      z.strictObject({
        key: stepKey,
        task: pageId,
        choices: z.record(z.string(), choice).default({}),
        note: z.string().optional(),
      }),
    )
    .min(1),
  /** 뺀 필수 작업과 그 까닭(10.3, Q-8) */
  omitted: z.array(z.strictObject({ task: pageId, reason: z.string().optional() })).optional(),
  comparison: z.strictObject({
    primaryMetric: pageId.optional(),
    strategy: z.enum(['full', 'selected']).default('full'),
    /** strategy가 selected일 때 돌릴 조합: { "s5.sampling": 0, "s9.algorithm": 2 } */
    combinations: z.array(z.record(z.string(), count)).min(1).optional(),
    seeds: z.array(z.number().int()).min(1),
  }),
};

export const recipeSchema = z.strictObject({
  kind: z.literal('dsl.recipe'),
  id: z.string().regex(/^recipe-[a-z0-9]+(?:-[a-z0-9]+)*$/, '레시피 id는 recipe-{데이터셋}-{목표} 형식입니다'),
  ...body,
});
export const sequenceSchema = z.strictObject({
  kind: z.literal('dsl.sequence'),
  id: z.string().regex(/^seq-[0-9A-HJKMNP-TV-Z]{12,26}$/, '시퀀스 id는 seq- 뒤에 ULID입니다'),
  ...body,
});
export type Recipe = z.infer<typeof recipeSchema>;
export type Sequence = z.infer<typeof sequenceSchema>;
