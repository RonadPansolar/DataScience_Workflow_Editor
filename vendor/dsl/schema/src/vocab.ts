/**
 * 통제 어휘 content/roadmap/vocab.json(로드맵 편집기 정책안 9절).
 * 묶음 이름을 키로 두고(9.1의 차례), 값은 더한 순서대로 둡니다(21.2의 9).
 */
import { z } from 'zod';
import { vocabKey } from './slots.ts';

export const VOCAB_GROUPS = ['var_types', 'target_kinds', 'problems', 'roles', 'data_conditions', 'contexts', 'artifacts'] as const;
export type VocabGroup = (typeof VOCAB_GROUPS)[number];

export const VOCAB_GROUP_LABEL: Record<VocabGroup, string> = {
  var_types: '변수 유형',
  target_kinds: '목표 변수 종류',
  problems: '문제 유형',
  roles: '역할',
  data_conditions: '데이터 조건',
  contexts: '비즈니스 맥락',
  artifacts: '산출물 종류',
};

export const vocabValueSchema = z.strictObject({
  key: vocabKey,
  label: z.string().min(1),
  description: z.string().min(1),
  page: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  deprecated: z.literal(true).optional(),
  replaced_by: vocabKey.optional(),
});
export type VocabValue = z.infer<typeof vocabValueSchema>;

const values = z.array(vocabValueSchema).min(1);
export const vocabSchema = z.strictObject({
  var_types: values,
  target_kinds: values,
  problems: values,
  roles: values,
  data_conditions: values,
  contexts: values,
  artifacts: values,
});
export type Vocab = z.infer<typeof vocabSchema>;
