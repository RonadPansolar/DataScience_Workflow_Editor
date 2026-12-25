/**
 * 작업 노드의 슬롯(로드맵 편집기 정책안 7.1): 작업 안에서 작업자가 골라야 하는 결정 하나.
 *
 * 모르는 필드는 버리지 않고 오류로 봅니다(S-1). 오타가 조용히 사라지면 방법이 화면에 나오지 않는 까닭을 찾기 어렵기 때문입니다.
 * 값이 어휘·방법군에 있는지(S-2), min·max·modes의 관계(S-4)처럼 여러 필드나 파일을 함께 보는 규칙은
 * '@dsl/validate/extension'에 있습니다.
 */
import { z } from 'zod';

export const KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const FAMILY_ID_PATTERN = /^fam-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 고르는 방식: 하나만, 여러 개를 함께 적용, 여러 대안을 나란히 비교 */
export const SLOT_MODES = ['single', 'set', 'variants'] as const;
export type SlotMode = (typeof SLOT_MODES)[number];

/** 어휘 값(vocab.json의 key) */
export const vocabKey = z.string().regex(KEY_PATTERN, '영문 소문자, 숫자, 하이픈만 씁니다');

export const roadmapSlotSchema = z.strictObject({
  id: z.string().regex(KEY_PATTERN, '슬롯 id는 영문 소문자, 숫자, 하이픈만 씁니다'),
  title: z.string().min(1),
  description: z.string().min(1).optional(),
  role: vocabKey,
  accepts: z.array(z.string()),
  modes: z.array(z.enum(SLOT_MODES)),
  min: z.number().int('min은 정수입니다').optional(),
  max: z.number().int('max는 정수입니다').optional(),
  consumes: z.array(vocabKey).optional(),
  produces: z.array(vocabKey).optional(),
});
export type RoadmapSlot = z.infer<typeof roadmapSlotSchema>;

/** min·max를 적지 않으면 1, 1입니다(7.1) */
export const slotRange = (slot: Pick<RoadmapSlot, 'min' | 'max'>) => ({ min: slot.min ?? 1, max: slot.max ?? 1 });
