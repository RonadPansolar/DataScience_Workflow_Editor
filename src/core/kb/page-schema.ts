import { DEFAULT_TEMPLATE_ORDER, fieldSpecs, type FieldType } from '../convert/frontmatter.ts';
import type { PageKind } from '../convert/types.ts';
import { PHASE_INFO, PHASES } from '../roadmap/schema.ts';
import { STATUS_LABEL } from './summary.ts';

// 속성 화면(데이터베이스 편집기 정책 3.1)과 새 페이지(12.4)가 쓰는 지식 베이스 스키마.
// 값의 형식과 선택지는 라이브러리 lib/kb-schema.ts(f1d89ff)를 따릅니다. 라이브러리 추적 시험이 그 파일의 변경을 알립니다.

export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ID_MIN = 3;
export const ID_MAX = 60;

export const TYPE_FOLDER: Record<Exclude<PageKind, 'hub'>, string> = {
  step: 'steps',
  theory: 'theory',
  code: 'code',
  error: 'errors',
  term: 'glossary',
  guide: 'guides',
  method: 'methods',
  family: 'methods',
};

export const TYPE_LABEL: Record<PageKind, string> = {
  step: '작업 단계',
  theory: '이론',
  code: '코드 레시피',
  error: '에러 복기',
  term: '용어',
  guide: '튜토리얼',
  method: '방법',
  family: '방법군',
  hub: '개요',
};

/** 편집기에서 새로 만드는 유형. 작업 단계는 로드맵 작업 노드와 짝이라 만들지 않습니다(정책 12.4, 14절) */
export const NEW_PAGE_KINDS = ['theory', 'code', 'error', 'term', 'guide'] as const;
export type NewPageKind = (typeof NEW_PAGE_KINDS)[number];

export const THEORY_DOMAINS = ['business', 'statistics', 'preprocessing', 'visualization', 'modeling', 'evaluation'] as const;
export const DOMAIN_LABEL: Record<(typeof THEORY_DOMAINS)[number], string> = {
  business: '비즈니스·기획',
  statistics: '통계',
  preprocessing: '전처리',
  visualization: '시각화',
  modeling: '모델링',
  evaluation: '평가',
};

export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export const LEVEL_LABEL: Record<(typeof LEVELS)[number], string> = { beginner: '입문', intermediate: '중급', advanced: '고급' };

export interface PropertyOption {
  readonly value: string;
  readonly label: string;
}

export interface PropertyField {
  readonly key: string;
  readonly type: FieldType;
  readonly required: boolean;
  readonly label: string;
  /** 고르는 값(status, level, phase, domain) */
  readonly options?: readonly PropertyOption[];
  /** 다른 페이지를 가리키는 칸이면 대상 유형 */
  readonly relation?: readonly PageKind[];
  /** 화면에서 바꾸지 않는 칸(id는 id 바꾸기로, created는 정책 12.4 "고치기") */
  readonly locked?: string;
  readonly help?: string;
}

const LABEL: Record<string, string> = {
  id: 'id',
  title: '제목',
  type: '유형',
  description: '설명',
  status: '상태',
  level: '난이도',
  tags: '태그',
  aliases: '별칭',
  cover: '표지 이미지',
  created: '만든 날',
  former_ids: '옛 id',
  replaced_by: '대신할 페이지',
  phase: '단계',
  order: '순서',
  crisp_task: 'CRISP-DM 과업',
  outputs: '산출물',
  theories: '이론',
  code: '코드 레시피',
  domain: '분야',
  sources: '출처',
  prerequisites: '먼저 볼 이론',
  library: '라이브러리',
  library_version: '라이브러리 판',
  notebook: '노트북 셀',
  browser_runnable: '브라우저에서 실행',
  error_type: '에러 종류',
  error_message: '에러 메시지',
  environment: '환경',
  occurred: '겪은 날',
  resolved: '해결함',
  steps: '작업 단계',
  term_en: '영어 용어',
  abbreviation: '줄임말',
  theory: '이론',
  dataset: '데이터셋',
  duration_min: '걸리는 시간(분)',
  role: '역할',
  problem: '문제 유형',
  target: '목표 변수 종류',
  features: '받는 변수 유형',
  requires: '필요한 데이터 조건',
  ensures: '만드는 데이터 조건',
  fit: '데이터에서 값을 배움',
  params: '주요 파라미터',
  params_note: '파라미터가 적은 까닭',
  contexts: '맥락별 적합도',
  impl: '구현',
  direction: '좋은 방향',
  range: '값의 범위',
};

/**
 * 방법·방법군의 구조 속성(로드맵 편집기 정책안 2.2, 8.3, 8.4). 슬롯·레시피가 이 값에 기대므로 데이터베이스 편집기는
 * 읽기 전용으로 보이고, 로드맵 편집기의 분류 체계 화면(구축 6-2)이 고칩니다.
 */
export const STRUCTURE_FIELDS: Partial<Record<PageKind, readonly string[]>> = {
  method: ['role', 'problem', 'target', 'features', 'requires', 'ensures', 'fit', 'params', 'params_note', 'contexts', 'impl', 'direction', 'range'],
  family: ['order'],
};

const HELP: Record<string, string> = {
  description: '80자 이내 한 줄. 목록과 검색 결과에 보입니다.',
  tags: 'content/tags.json에 있는 이름만 씁니다.',
  aliases: '빠른 전환과 링크 자동완성이 별칭으로도 찾습니다.',
  former_ids: 'id 바꾸기가 채웁니다. 옛 id로 쓴 링크는 이 페이지로 이어집니다.',
  replaced_by: '폐기 예정(deprecated) 페이지를 대신할 페이지의 id입니다.',
  notebook: 'notebooks/경로.ipynb#셀-라벨',
  sources: '주소만 쓰거나 제목과 주소를 함께 씁니다.',
};

/** 관계 칸이 가리키는 유형(라이브러리 lib/kb-schema.ts의 idList 칸) */
const RELATION: Record<string, readonly PageKind[]> = {
  theories: ['theory'],
  code: ['code'],
  prerequisites: ['theory'],
  steps: ['step'],
  theory: ['theory'],
};

function optionsFor(key: string): readonly PropertyOption[] | undefined {
  switch (key) {
    case 'status':
      return (Object.keys(STATUS_LABEL) as (keyof typeof STATUS_LABEL)[]).map((value) => ({ value, label: `${STATUS_LABEL[value]}(${value})` }));
    case 'level':
      return LEVELS.map((value) => ({ value, label: `${LEVEL_LABEL[value]}(${value})` }));
    case 'phase':
      return PHASES.map((value) => ({ value, label: `${PHASE_INFO[value].title}(${value})` }));
    case 'domain':
      return THEORY_DOMAINS.map((value) => ({ value, label: `${DOMAIN_LABEL[value]}(${value})` }));
    default:
      return undefined;
  }
}

/** 유형의 속성 칸을 템플릿 순서로 돌려줍니다. */
export function propertyFields(kind: PageKind, order: readonly string[] = DEFAULT_TEMPLATE_ORDER[kind]): PropertyField[] {
  const specs = fieldSpecs(kind);
  const keys = [...order.filter((key) => key in specs), ...Object.keys(specs).filter((key) => !order.includes(key))];
  return keys.map((key) => {
    const spec = specs[key]!;
    const options = optionsFor(key);
    const relation = key === 'replaced_by' ? [kind] : RELATION[key];
    const locked =
      key === 'id'
        ? 'id는 id 바꾸기(F2)로 바꿉니다. 링크·이미지 이름·옛 id를 함께 고칩니다.'
        : key === 'created'
          ? '만든 날은 고치지 않습니다(정책 12.4).'
          : key === 'type'
            ? '유형은 페이지 폴더가 정합니다.'
            : key === 'former_ids'
              ? '옛 id는 id 바꾸기가 채웁니다.'
              : STRUCTURE_FIELDS[kind]?.includes(key)
                ? '구조 속성은 로드맵 편집기의 분류 체계 화면에서 고칩니다(다음 판). 지금은 원문 모드에서 고칠 수 있습니다.'
                : undefined;
    return {
      key,
      type: spec.type,
      required: spec.required ?? false,
      label: LABEL[key] ?? key,
      ...(options ? { options } : {}),
      ...(relation ? { relation } : {}),
      ...(locked ? { locked } : {}),
      ...(HELP[key] ? { help: HELP[key] } : {}),
    };
  });
}

/** 새 페이지 id의 문제(정책 12.4: 3~60자, 영문 소문자·숫자·하이픈, 전체에서 하나뿐, 유형별 접두어) */
export function idProblem(id: string, kind: PageKind, taken: (id: string) => boolean): string | null {
  if (id.length < ID_MIN || id.length > ID_MAX) return `id는 ${ID_MIN}~${ID_MAX}자입니다.`;
  if (!ID_PATTERN.test(id)) return 'id는 영문 소문자·숫자·하이픈만 쓰고, 하이픈으로 시작하거나 끝나지 않습니다.';
  if (kind === 'term' && !id.startsWith('term-')) return '용어 id는 term-으로 시작합니다.';
  if (kind === 'guide' && !id.startsWith('guide-')) return '튜토리얼 id는 guide-로 시작합니다.';
  if (kind === 'family' && !id.startsWith('fam-')) return '방법군 id는 fam-으로 시작합니다.';
  if (kind === 'method' && /^(?:fam|recipe|seq|phase|term|guide)-/.test(id)) return '방법 id는 다른 종류의 접두어(fam-, recipe- 등)로 시작하지 않습니다.';
  if (kind === 'step' && !PHASES.some((phase) => id.startsWith(`${phase}-`))) return `작업 단계 id는 ${PHASES.join('·')}- 가운데 하나로 시작합니다.`;
  if (taken(id)) return `id ${id}는 이미 있습니다. id는 지식 베이스 전체에서 하나뿐입니다.`;
  return null;
}

/** 작업 단계의 단계 폴더(라이브러리 lib/kb-schema.ts의 PHASE_INFO.folder) */
const STEP_FOLDER: Record<string, string> = {
  bu: 'business-understanding',
  du: 'data-understanding',
  dp: 'data-preparation',
  mo: 'modeling',
  ev: 'evaluation',
  de: 'deployment',
};

/** 하위 폴더 기본값(라이브러리 scripts/new-page.ts): 이론은 statistics, 코드·에러는 id 앞부분 */
export function defaultSubFolder(kind: PageKind, id: string): string {
  if (kind === 'theory') return 'statistics';
  if (kind === 'code' || kind === 'error') return id.split('-')[0] ?? '';
  if (kind === 'step') return STEP_FOLDER[id.split('-')[0] ?? ''] ?? '';
  return '';
}

/**
 * 새 페이지 경로. 파일은 .mdx입니다(정책 B-0e, 12.4. 2026-12-23 고침).
 * 라이브러리 사이트(fumadocs-mdx)는 .md를 MDX가 아닌 Markdown으로 읽어, 변환기 출력의 Block 컴포넌트와 MDX 주석이 깨집니다.
 */
export function newPagePath(kind: Exclude<PageKind, 'hub'>, id: string, sub: string): string {
  return ['content/kb', TYPE_FOLDER[kind], sub, `${id}.mdx`].filter(Boolean).join('/');
}

/** 하위 폴더 이름의 문제(코드·에러의 라이브러리 폴더) */
export function subFolderProblem(kind: PageKind, sub: string): string | null {
  if (kind === 'theory') return (THEORY_DOMAINS as readonly string[]).includes(sub) ? null : `이론 분야는 ${THEORY_DOMAINS.join(', ')} 가운데 하나입니다.`;
  if (kind === 'code' || kind === 'error') return ID_PATTERN.test(sub) ? null : '라이브러리 폴더는 영문 소문자·숫자·하이픈으로 씁니다(예: pandas).';
  return null;
}
