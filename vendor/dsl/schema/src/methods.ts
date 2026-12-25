/**
 * 방법·방법군 페이지의 구조 속성(로드맵 편집기 정책안 8.3, 8.4). 공통 속성(title, status 등)은 지식 베이스 스키마가 봅니다.
 *
 * 여기서는 값의 모양만 봅니다. 역할에 따라 꼭 있어야 하는 속성(M-6, M-7)과 어휘·방법군에 있는 값인지(M-2)는
 * '@dsl/validate/extension'에 있습니다.
 */
import { z } from 'zod';
import { FAMILY_ID_PATTERN, vocabKey } from './slots.ts';

export const PARAM_TYPES = ['int', 'float', 'bool', 'str', 'enum'] as const;
export const CONTEXT_FITS = ['prefer', 'caution', 'avoid'] as const;

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type ParamValue = z.infer<typeof scalar>;
const bound = z.number().nullable();
/** [가장 작은 값, 가장 큰 값]. 끝이 없으면 null */
const range = z.tuple([bound, bound]).refine(([a, b]) => a === null || b === null || a <= b, '범위는 [작은 값, 큰 값] 순서입니다');

function defaultProblem(p: { type: string; default?: ParamValue; range?: [number | null, number | null]; options?: ParamValue[] }): string | null {
  const v = p.default;
  if (v === undefined) return null;
  if (p.type === 'enum') return p.options?.includes(v) ? null : `기본값 ${JSON.stringify(v)}가 선택지에 없습니다`;
  if (v === null) return null; // 구현이 "정하지 않음"을 기본값으로 쓰는 경우(예: max_depth)
  if (p.type === 'int' && !(typeof v === 'number' && Number.isInteger(v))) return '기본값이 정수가 아닙니다';
  if (p.type === 'float' && typeof v !== 'number') return '기본값이 숫자가 아닙니다';
  if (p.type === 'bool' && typeof v !== 'boolean') return '기본값이 true·false가 아닙니다';
  if (p.type === 'str' && typeof v !== 'string') return '기본값이 글자가 아닙니다';
  if (p.range && typeof v === 'number') {
    const [a, b] = p.range;
    if ((a !== null && v < a) || (b !== null && v > b)) return `기본값 ${v}이(가) 범위 [${a ?? '끝없음'}, ${b ?? '끝없음'}] 밖입니다`;
  }
  return null;
}

export const methodParamSchema = z
  .strictObject({
    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, '파라미터 이름은 코드에서 쓰는 이름입니다(영문, 숫자, 밑줄)'),
    label: z.string().min(1).optional(),
    type: z.enum(PARAM_TYPES),
    default: scalar.optional(),
    range: range.optional(),
    options: z.array(scalar).min(1).optional(),
    /** 맥락별 조언: 어휘 contexts의 값 → 권하는 값(있으면)과 까닭 */
    advice: z.record(vocabKey, z.strictObject({ value: scalar.optional(), reason: z.string().min(1) })).optional(),
  })
  .superRefine((p, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (p.range && p.type !== 'int' && p.type !== 'float') issue('range', '범위는 int와 float에만 적습니다');
    if (p.type === 'enum' && !p.options) issue('options', 'enum은 선택지(options)가 있어야 합니다');
    const problem = defaultProblem(p);
    if (problem) issue('default', problem);
  });
export type MethodParam = z.infer<typeof methodParamSchema>;

/** 방법 페이지(type: method)의 구조 속성. 지식 베이스 스키마가 공통 속성과 합쳐 씁니다. */
export const methodFields = {
  role: vocabKey,
  problem: vocabKey.optional(),
  target: z.array(vocabKey).min(1).optional(),
  features: z
    .strictObject({
      native: z.array(vocabKey),
      with_prep: z.record(vocabKey, z.string().regex(FAMILY_ID_PATTERN, '필요한 방법군 id(fam-…)를 적습니다')).optional(),
    })
    .optional(),
  requires: z.array(vocabKey).optional(),
  ensures: z.array(vocabKey).optional(),
  fit: z.boolean().optional(),
  params: z.array(methodParamSchema).optional(),
  /** 모델·탐색 방법인데 구현의 주요 파라미터가 3개가 안 될 때 그 까닭(M-6) */
  params_note: z.string().min(1).optional(),
  contexts: z.record(vocabKey, z.enum(CONTEXT_FITS)).optional(),
  impl: z
    .strictObject({ python: z.string().regex(/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/, '구현 경로는 "패키지.모듈.이름" 모양입니다') })
    .optional(),
  direction: z.enum(['higher', 'lower']).optional(),
  range: range.optional(),
};
const methodStructure = z.object(methodFields);
export type MethodStructure = z.infer<typeof methodStructure>;

/** 방법군 페이지(type: family)의 구조 속성 */
export const familyFields = {
  order: z.number().int().min(1),
  theory: z.string().optional(),
};

/** 방법 페이지 본문의 일곱 절(설계 초안 4.4)과 꼭 있어야 하는 인용 블록(8.6) */
export const METHOD_SECTIONS = ['한눈에 보기', '언제 쓰고, 언제 쓰지 말아야 하나', '데이터 조건', '주요 파라미터', '결과 해석', '흔한 실수', '코드'] as const;
export const METHOD_BLOCKS = ['summary', 'params', 'interpret'] as const;
