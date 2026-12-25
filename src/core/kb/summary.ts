import { PHASE_INFO, PHASES, type Phase } from '../roadmap/schema.ts';
import { listProp, stringProp } from './front-matter.ts';
import type { KbIndex, KbPage } from './kb-index.ts';

// 첫 화면 "데이터베이스 구조 요약"의 숫자(데이터베이스 편집기 설계 초안 5절, 계획 7절 2단계).
// 숫자는 라이브러리 사이트가 보여 주는 기준과 같게 셉니다(f1d89ff의 components/kb/collection-view.tsx).
// - 작성 현황: 지식 베이스 첫 화면의 작성 현황 보드. 개요(hub)와 폐기 예정(deprecated) 페이지는 빼고 상태별로 셈
// - 컬렉션 목록: 각 컬렉션 개요 페이지의 목록. 작업 단계는 작성 중도 보이고(includeDrafts), 나머지는 공개·검수 중만 보임

export const KB_STATUSES = ['draft', 'review', 'published', 'deprecated'] as const;
export type KbStatus = (typeof KB_STATUSES)[number];

/** 라이브러리 lib/kb-schema.ts의 STATUS_LABEL */
export const STATUS_LABEL: Record<KbStatus, string> = {
  draft: '작성 중',
  review: '검수 중',
  published: '공개',
  deprecated: '폐기 예정',
};

export interface CollectionDef {
  readonly type: string;
  /** 지식 베이스 첫 화면의 컬렉션 카드 이름 */
  readonly title: string;
  /** 사이트 주소(지식 베이스 아래) */
  readonly sitePath: string;
  /** 사이트의 컬렉션 목록이 작성 중 페이지도 보이는지(steps/index.mdx의 includeDrafts) */
  readonly listsDrafts: boolean;
  /** 페이지가 하나도 없으면 목록에서 뺌 */
  readonly optional?: boolean;
}

/** 지식 베이스 첫 화면(content/kb/index.mdx)의 컬렉션 6개와, 방법 카탈로그(페이지가 있을 때만 보임) */
export const COLLECTIONS: readonly CollectionDef[] = [
  { type: 'step', title: '작업 단계', sitePath: 'kb/steps/', listsDrafts: true },
  { type: 'theory', title: '이론', sitePath: 'kb/theory/', listsDrafts: false },
  { type: 'code', title: '코드 레시피', sitePath: 'kb/code/', listsDrafts: false },
  { type: 'error', title: '에러 복기', sitePath: 'kb/errors/', listsDrafts: false },
  { type: 'term', title: '용어집', sitePath: 'kb/glossary/', listsDrafts: false },
  { type: 'guide', title: '튜토리얼', sitePath: 'kb/guides/', listsDrafts: false },
  { type: 'method', title: '방법', sitePath: 'kb/methods/', listsDrafts: false, optional: true },
  { type: 'family', title: '방법군', sitePath: 'kb/methods/', listsDrafts: false, optional: true },
];

/** 관계 속성(라이브러리 lib/kb-schema.ts): 페이지 유형마다 다른 페이지를 가리키는 칸 */
export const RELATION_FIELDS = ['theories', 'code', 'prerequisites', 'steps', 'theory'] as const;

export type StatusCounts = Record<KbStatus | 'none', number>;

export interface CollectionSummary extends CollectionDef {
  readonly total: number;
  readonly byStatus: StatusCounts;
  /** 사이트의 컬렉션 목록에 보이는 수 */
  readonly listed: number;
  readonly pages: readonly KbPage[];
}

export interface PhaseSummary {
  readonly phase: Phase;
  readonly title: string;
  readonly color: string;
  /** 폐기 예정을 뺀 작업 단계 페이지 수(사이트 /kb/steps/의 단계별 묶음 수와 같음) */
  readonly total: number;
  readonly byStatus: StatusCounts;
  readonly pages: readonly KbPage[];
}

export interface LinkSummary {
  /** 관계 속성에 적힌 대상 수 */
  readonly relations: number;
  /** 관계 속성의 대상 가운데 찾지 못한 것 */
  readonly relationsMissing: number;
  /** 본문의 페이지 링크 [[id]] */
  readonly links: number;
  /** 본문의 삽입 ![[id#블록]] */
  readonly embeds: number;
  /** 대상 페이지를 찾지 못한 본문 링크·삽입 */
  readonly unresolved: number;
  /** 속성 블록을 읽지 못한 페이지 */
  readonly frontMatterErrors: number;
  /** 유형(type)이 없거나 모르는 유형인 페이지(개요 제외) */
  readonly untyped: number;
}

export interface KbSummary {
  /** content/kb 아래 페이지 수 */
  readonly total: number;
  /** 개요 페이지(type: hub) */
  readonly hubs: number;
  /** 개요가 아닌 본문 페이지 */
  readonly body: number;
  readonly templates: number;
  /** 작성 현황 보드와 같은 기준(개요·폐기 예정 제외) */
  readonly board: Record<'draft' | 'review' | 'published', number>;
  readonly boardPages: Record<'draft' | 'review' | 'published', readonly KbPage[]>;
  /** 보드에 나오지 않는 폐기 예정 페이지 */
  readonly deprecated: readonly KbPage[];
  /** 상태가 없거나 모르는 상태인 본문 페이지 */
  readonly unknownStatus: readonly KbPage[];
  readonly collections: readonly CollectionSummary[];
  readonly phases: readonly PhaseSummary[];
  readonly links: LinkSummary;
}

function emptyCounts(): StatusCounts {
  return { draft: 0, review: 0, published: 0, deprecated: 0, none: 0 };
}

function statusOf(page: KbPage): KbStatus | 'none' {
  return (KB_STATUSES as readonly string[]).includes(page.status ?? '') ? (page.status as KbStatus) : 'none';
}

function isPublic(page: KbPage): boolean {
  return page.status === 'published' || page.status === 'review';
}

function byTitle(a: KbPage, b: KbPage): number {
  return a.title.localeCompare(b.title, 'ko');
}

function byOrder(a: KbPage, b: KbPage): number {
  const orderA = a.order ?? Number.POSITIVE_INFINITY;
  const orderB = b.order ?? Number.POSITIVE_INFINITY;
  return orderA - orderB || byTitle(a, b);
}

export function summarizeKb(kb: KbIndex): KbSummary {
  const pages = kb.pages.filter((page) => page.root === 'content/kb');
  const hubs = pages.filter((page) => page.type === 'hub');
  const body = pages.filter((page) => page.type !== 'hub');

  const boardPages = { draft: [] as KbPage[], review: [] as KbPage[], published: [] as KbPage[] };
  const deprecated: KbPage[] = [];
  const unknownStatus: KbPage[] = [];
  for (const page of body) {
    const status = statusOf(page);
    if (status === 'deprecated') deprecated.push(page);
    else if (status === 'none') unknownStatus.push(page);
    else boardPages[status].push(page);
  }
  for (const list of Object.values(boardPages)) list.sort(byTitle);

  const collections = COLLECTIONS.map((def): CollectionSummary => {
    const members = body.filter((page) => page.type === def.type).sort(def.type === 'step' ? byPhaseAndOrder : byTitle);
    const byStatus = emptyCounts();
    for (const page of members) byStatus[statusOf(page)] += 1;
    const listed = members.filter((page) => page.status !== 'deprecated' && (def.listsDrafts || isPublic(page))).length;
    return { ...def, total: members.length, byStatus, listed, pages: members };
  }).filter((item) => !item.optional || item.total > 0);

  const steps = body.filter((page) => page.type === 'step' && page.status !== 'deprecated');
  const phases = PHASES.map((phase): PhaseSummary => {
    const members = steps.filter((page) => stringProp(page.data, 'phase') === phase).sort(byOrder);
    const byStatus = emptyCounts();
    for (const page of members) byStatus[statusOf(page)] += 1;
    return { phase, title: PHASE_INFO[phase].title, color: PHASE_INFO[phase].color, total: members.length, byStatus, pages: members };
  });

  let relations = 0;
  let relationsMissing = 0;
  let links = 0;
  let embeds = 0;
  let unresolved = 0;
  for (const page of pages) {
    for (const field of RELATION_FIELDS) {
      for (const target of listProp(page.data, field)) {
        relations += 1;
        if (!kb.resolve(target)) relationsMissing += 1;
      }
    }
    for (const link of page.scan.links) {
      if (link.embed) embeds += 1;
      else links += 1;
      // 같은 페이지 안 제목 링크([[#제목]])는 대상 페이지가 자기 자신입니다.
      if (link.target !== '' && !kb.resolve(link.target)) unresolved += 1;
    }
  }
  const knownTypes = new Set(COLLECTIONS.map((def) => def.type));

  return {
    total: pages.length,
    hubs: hubs.length,
    body: body.length,
    templates: kb.pages.filter((page) => page.root === 'templates').length,
    board: { draft: boardPages.draft.length, review: boardPages.review.length, published: boardPages.published.length },
    boardPages,
    deprecated: deprecated.sort(byTitle),
    unknownStatus: unknownStatus.sort(byTitle),
    collections,
    phases,
    links: {
      relations,
      relationsMissing,
      links,
      embeds,
      unresolved,
      frontMatterErrors: pages.filter((page) => page.frontMatterError !== null).length,
      untyped: body.filter((page) => !knownTypes.has(page.type ?? '')).length,
    },
  };
}

function byPhaseAndOrder(a: KbPage, b: KbPage): number {
  const phaseA = PHASES.indexOf(stringProp(a.data, 'phase') as Phase);
  const phaseB = PHASES.indexOf(stringProp(b.data, 'phase') as Phase);
  const rankA = phaseA < 0 ? PHASES.length : phaseA;
  const rankB = phaseB < 0 ? PHASES.length : phaseB;
  return rankA - rankB || byOrder(a, b);
}

/** 라이브러리 사이트 주소. GitHub Pages 프로젝트 사이트의 기본 주소(https://<계정>.github.io/<저장소>/)를 씁니다. */
export function librarySiteUrl(repo: { readonly owner: string; readonly name: string }): string {
  return `https://${repo.owner.toLowerCase()}.github.io/${repo.name}/`;
}
