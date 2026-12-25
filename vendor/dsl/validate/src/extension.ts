/**
 * @dsl/validate/extension — 로드맵 확장의 검사 규칙 S·M·K·Q(정책안 12.5)와 방법 카탈로그 색인(구축 6-1)
 *
 * 검사 스크립트(pnpm index), 편집기 웹앱이 같은 코드를 씁니다. 파일 시스템과 네트워크를 쓰지 않습니다.
 * 기준(base, 보통 main)을 넘기면 "있던 값을 지움"처럼 견줘야 아는 규칙(K-2, K-3, S-6, M-1의 id 바꾸기, M-5)까지 봅니다.
 * 넘기지 않으면 그 규칙은 건너뜁니다. 그래도 지운 것을 쓰는 곳이 남아 있으면 S-2·M-2·Q-2가 잡습니다.
 */
import { PHASES, type RoadmapFile } from '@dsl/schema';
import {
  COMBINATION_LIMITS,
  FAMILY_ID_PATTERN,
  KEY_PATTERN,
  METHOD_BLOCKS,
  METHOD_SECTIONS,
  VOCAB_GROUPS,
  VOCAB_GROUP_LABEL,
  recipeSchema,
  slotRange,
  vocabSchema,
  type MethodStructure,
  type Recipe,
  type RoadmapSlot,
  type SlotMode,
  type Vocab,
  type VocabGroup,
  type VocabValue,
} from '@dsl/schema/extension';
import { initialConditions, methodFitness } from './fitness.ts';

export const METHODS_DIR = 'content/kb/methods';
export const VOCAB_FILE = 'content/roadmap/vocab.json';
export const ROADMAP_FILE = 'content/roadmap/crisp-dm.json';
/** 모든 조합을 같은 분할 위에서 비교하도록 하나만 고르게 하는 작업(7.2) */
const TEST_DESIGN_TASK = 'mo-generate-test-design';

export interface ExtensionFinding {
  /** 정책안 12.5의 규칙 번호 */
  readonly rule: string;
  readonly level: 'error' | 'warning' | 'notice';
  readonly message: string;
  /** 저장소 루트 기준 경로 */
  readonly file: string;
  /** 문제가 난 슬롯(`작업.슬롯`)·페이지 id·어휘 값 */
  readonly target?: string;
}

/** 방법 페이지 본문에서 공개 기준(8.6)에 쓰는 것 */
export interface MethodBody {
  /** 제목 글자와, 그 절에 글이 있는지 */
  readonly sections: readonly { readonly title: string; readonly empty: boolean }[];
  readonly blocks: readonly string[];
  /** 인용 블록 interpret의 글자 */
  readonly interpretText: string;
  readonly notebookCells: number;
  readonly collectionView: boolean;
}

/** 지식 베이스 페이지 가운데 확장이 보는 부분. 방법·방법군이 아닌 페이지는 id와 유형만 봅니다. */
export interface ExtensionPage {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly status: string;
  readonly file: string;
  readonly url?: string | undefined;
  readonly props: Readonly<Record<string, unknown>>;
  readonly formerIds?: readonly string[] | undefined;
  readonly replacedBy?: string | undefined;
  readonly body?: MethodBody | undefined;
}

export interface ExtensionBase {
  readonly roadmap?: RoadmapFile | undefined;
  readonly vocab?: unknown;
  readonly pages: readonly ExtensionPage[];
  readonly recipes: readonly { readonly file: string; readonly data: unknown }[];
}

export interface ExtensionInput extends ExtensionBase {
  /** 견줄 기준(보통 main) */
  readonly base?: ExtensionBase | undefined;
}

export interface CatalogFamily {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly order: number;
  readonly url?: string;
  readonly parent: string | null;
  readonly folder: string;
}
export interface CatalogMethod {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly url?: string;
  readonly role: string;
  readonly problem?: string;
  /** 가장 가까운 방법군부터 맨 위까지 */
  readonly families: readonly string[];
  readonly executable: boolean;
}
export interface CatalogSlot {
  /** `{작업 id}.{슬롯 id}` */
  readonly id: string;
  readonly task: string;
  readonly title: string;
  readonly role: string;
  readonly accepts: readonly string[];
  readonly modes: readonly SlotMode[];
  readonly min: number;
  readonly max: number;
  /** 고를 수 있는 공개 방법 */
  readonly published: readonly string[];
  /** 아직 공개 전인 방법 */
  readonly drafts: readonly string[];
}
/** 방법·방법군·슬롯을 합친 색인(.generated/catalog.json, 설계 초안 3절). 커버리지 표와 작업 상세 보기가 씁니다. */
export interface Catalog {
  readonly families: readonly CatalogFamily[];
  readonly methods: readonly CatalogMethod[];
  readonly slots: readonly CatalogSlot[];
}

const dirOf = (file: string) => file.slice(0, file.lastIndexOf('/'));
const isIndex = (file: string) => /\/index\.mdx?$/.test(file);
const quote = (list: readonly string[]) => list.map((v) => `"${v}"`).join(', ');
const structure = (page: ExtensionPage) => page.props as Partial<MethodStructure>;

function indexPages(input: ExtensionBase) {
  const methods = input.pages.filter((p) => p.type === 'method');
  const families = input.pages.filter((p) => p.type === 'family');
  const familyByDir = new Map(families.filter((f) => isIndex(f.file)).map((f) => [dirOf(f.file), f]));
  /** 가까운 것부터 맨 위까지 */
  const familiesAbove = (dir: string) => {
    const chain: ExtensionPage[] = [];
    for (let d = dir; d.startsWith(`${METHODS_DIR}/`); d = dirOf(d)) {
      const family = familyByDir.get(d);
      if (family) chain.push(family);
    }
    return chain;
  };
  const familiesOf = new Map(methods.map((m) => [m.id, familiesAbove(dirOf(m.file)).map((f) => f.id)]));
  return { methods, families, familyByDir, familiesAbove, familiesOf };
}

function slotsOf(roadmap: RoadmapFile | undefined) {
  const out: { task: string; slot: RoadmapSlot; id: string }[] = [];
  for (const node of roadmap?.nodes ?? []) {
    if (node.type !== 'task') continue;
    for (const slot of node.slots ?? []) out.push({ task: node.id, slot, id: `${node.id}.${slot.id}` });
  }
  return out;
}

type Usage = { group: VocabGroup; key: string; at: string; rule: string; file: string; target: string };

function methodUsages(page: ExtensionPage): Usage[] {
  const s = structure(page);
  const out: Usage[] = [];
  const mark = (group: VocabGroup, at: string, keys: readonly string[] | undefined) => {
    for (const key of keys ?? []) out.push({ group, key, at, rule: 'M-2', file: page.file, target: page.id });
  };
  mark('roles', 'role', s.role ? [s.role] : []);
  mark('problems', 'problem', s.problem ? [s.problem] : []);
  mark('target_kinds', 'target', s.target);
  mark('var_types', 'features.native', s.features?.native);
  mark('var_types', 'features.with_prep', Object.keys(s.features?.with_prep ?? {}));
  mark('data_conditions', 'requires', s.requires);
  mark('data_conditions', 'ensures', s.ensures);
  mark('contexts', 'contexts', Object.keys(s.contexts ?? {}));
  for (const p of s.params ?? []) mark('contexts', `params.${p.name}.advice`, Object.keys(p.advice ?? {}));
  return out;
}

function slotUsages(roadmap: RoadmapFile | undefined): Usage[] {
  return slotsOf(roadmap).flatMap(({ slot, id }) => {
    const mark = (group: VocabGroup, at: string, keys: readonly string[]) => keys.map((key) => ({ group, key, at, rule: 'S-2', file: ROADMAP_FILE, target: id }));
    return [...mark('roles', 'role', [slot.role]), ...mark('artifacts', 'consumes', slot.consumes ?? []), ...mark('artifacts', 'produces', slot.produces ?? [])];
  });
}

function recipeUsages(file: string, recipe: Recipe): Usage[] {
  const mark = (group: VocabGroup, at: string, keys: readonly string[]) => keys.map((key) => ({ group, key, at, rule: 'Q-1', file, target: recipe.id }));
  return [
    ...mark('contexts', 'contexts', recipe.contexts),
    ...mark('target_kinds', 'dataProfile.target.kind', [recipe.dataProfile.target.kind]),
    ...mark('var_types', 'dataProfile.features', Object.keys(recipe.dataProfile.features)),
  ];
}

const usageKey = (u: Usage) => `${u.target}|${u.at}|${u.group}|${u.key}`;

/** 역할에 따라 꼭 있어야 하는 구조 속성(8.3) 가운데 빠진 것 */
export function missingStructure(s: Partial<MethodStructure>): string[] {
  const role = s.role ?? '';
  const needs = (field: keyof MethodStructure, when: boolean) => (when && s[field] === undefined ? [field] : []);
  const supervised = s.problem === 'classification' || s.problem === 'regression';
  return [
    ...needs('role', true),
    ...needs('problem', ['model', 'metric', 'tune', 'explain'].includes(role)),
    ...needs('target', (role === 'model' || role === 'metric') && supervised),
    ...needs('features', role === 'model' || role === 'transform'),
    ...needs('fit', ['transform', 'sample', 'model'].includes(role)),
    ...needs('direction', role === 'metric'),
    ...needs('range', role === 'metric'),
  ];
}

/** 공개 기준(8.6)에서 빠진 것. 비어 있으면 공개할 수 있습니다. contexts는 어휘의 맥락 값 */
export function publishGaps(page: ExtensionPage, contexts: readonly VocabValue[]): string[] {
  const s = structure(page);
  const gaps = missingStructure(s).map((f) => `속성 ${f}`);
  if (s.requires === undefined) gaps.push('속성 requires(없으면 [])');
  const params = s.params ?? [];
  if ((s.role === 'model' || s.role === 'tune') && params.length < 3 && !s.params_note) gaps.push(`주요 파라미터 3개 이상(지금 ${params.length}개, 구현에 더 없으면 params_note에 까닭)`);
  if (params.length) {
    const incomplete = params.filter((p) => p.default === undefined || (!p.range && !p.options && p.type !== 'bool' && p.type !== 'str')).map((p) => p.name);
    if (incomplete.length) gaps.push(`파라미터 ${incomplete.join(', ')}의 기본값과 범위(또는 선택지)`);
    if (!params.some((p) => Object.keys(p.advice ?? {}).length)) gaps.push('맥락별 조언(params의 advice) 1개 이상');
  }
  const sources = page.props.sources;
  if (!Array.isArray(sources) || !sources.length) gaps.push('출처(sources) 1개 이상');
  const body = page.body;
  if (body) {
    for (const title of METHOD_SECTIONS) {
      const section = body.sections.find((x) => x.title === title || x.title.startsWith(`${title}:`));
      if (!section) gaps.push(`본문 절 "${title}"`);
      else if (section.empty) gaps.push(`본문 절 "${title}"의 내용`);
    }
    for (const block of METHOD_BLOCKS) if (!body.blocks.includes(block)) gaps.push(`인용 블록 ${block}`);
    const covered = contexts.filter((c) => body.interpretText.includes(c.label) || body.interpretText.includes(c.key));
    if (covered.length < 2) gaps.push(`결과 해석에서 다루는 맥락 두 가지 이상(어휘의 이름 그대로, 지금 ${covered.length}가지)`);
    if (s.impl && body.notebookCells === 0) gaps.push('노트북 셀 1개 이상(impl이 있는 방법)');
  }
  return gaps;
}

/** 조합 수(10.2): variants로 고른 수의 곱(또는 고른 조합 수) × 시드 수. set은 늘리지 않습니다. */
export function combinationCount(recipe: Pick<Recipe, 'steps' | 'comparison'>): number {
  const { strategy, combinations, seeds } = recipe.comparison;
  if (strategy === 'selected') return (combinations?.length ?? 0) * seeds.length;
  let n = seeds.length;
  for (const step of recipe.steps) for (const c of Object.values(step.choices)) if (c.mode === 'variants') n *= Math.max(1, c.options.length);
  return n;
}

/** 확장 전체를 검사하고 카탈로그 색인을 만듭니다. 로드맵 파일이 스키마를 통과하지 못했으면(N-1, S-1) 부르지 않습니다. */
export function checkExtension(input: ExtensionInput): { findings: ExtensionFinding[]; catalog: Catalog } {
  const findings: ExtensionFinding[] = [];
  const add = (level: ExtensionFinding['level']) => (rule: string, file: string, message: string, target?: string) =>
    findings.push({ rule, level, file, message, ...(target ? { target } : {}) });
  const [err, warn, note] = [add('error'), add('warning'), add('notice')];

  const { methods, families, familyByDir, familiesOf } = indexPages(input);
  const pageById = new Map(input.pages.map((p) => [p.id, p]));
  const methodById = new Map(methods.map((m) => [m.id, m]));
  const familyIds = new Set(families.map((f) => f.id));
  const slots = slotsOf(input.roadmap);
  const slotById = new Map<string, (typeof slots)[number]>(slots.map((s) => [s.id, s]));

  /* ---------------- K 통제 어휘 ---------------- */
  let vocab: Vocab | undefined;
  if (input.vocab === undefined) {
    if (methods.length || slots.length || input.recipes.length) err('K-1', VOCAB_FILE, '방법·슬롯·레시피를 쓰려면 통제 어휘 파일이 있어야 합니다');
  } else {
    const parsed = vocabSchema.safeParse(input.vocab);
    if (parsed.success) vocab = parsed.data;
    else for (const i of parsed.error.issues) err('K-1', VOCAB_FILE, `${i.path.join('.') || '(전체)'} — ${i.message}`);
  }
  const terms = new Map<string, VocabValue>();
  if (vocab) {
    for (const group of VOCAB_GROUPS) {
      const own = new Map<string, VocabValue>();
      for (const v of vocab[group]) {
        if (own.has(v.key)) err('K-1', VOCAB_FILE, `${VOCAB_GROUP_LABEL[group]}(${group})에 "${v.key}"가 두 번 있습니다`, `${group}.${v.key}`);
        own.set(v.key, v);
        terms.set(`${group}.${v.key}`, v);
        if (v.page && !pageById.has(v.page)) err('K-1', VOCAB_FILE, `"${v.key}"의 설명 페이지 "${v.page}"가 없습니다`, `${group}.${v.key}`);
      }
      for (const v of vocab[group]) {
        if (!v.replaced_by) continue;
        const next = own.get(v.replaced_by);
        if (!next) err('K-5', VOCAB_FILE, `"${v.key}"를 대신할 "${v.replaced_by}"가 ${VOCAB_GROUP_LABEL[group]}에 없습니다`, `${group}.${v.key}`);
        else if (next.deprecated) err('K-5', VOCAB_FILE, `"${v.key}"를 대신할 "${v.replaced_by}"도 폐기된 값입니다`, `${group}.${v.key}`);
      }
    }
    const before = input.base?.vocab === undefined ? undefined : vocabSchema.safeParse(input.base.vocab);
    if (before?.success) {
      for (const group of VOCAB_GROUPS)
        for (const v of before.data[group])
          if (!terms.has(`${group}.${v.key}`)) err('K-2', VOCAB_FILE, `${VOCAB_GROUP_LABEL[group]}의 "${v.key}"를 지우거나 이름을 바꿨습니다. 지우지 않고 폐기(deprecated)로 표시합니다`, `${group}.${v.key}`);
    }
  }

  /* ---------------- Q-1 레시피 모양 ---------------- */
  const recipes: { file: string; recipe: Recipe }[] = [];
  const recipeIds = new Set<string>();
  for (const { file, data } of input.recipes) {
    const parsed = recipeSchema.safeParse(data);
    if (!parsed.success) {
      for (const i of parsed.error.issues) err('Q-1', file, `${i.path.join('.') || '(전체)'} — ${i.message}`);
      continue;
    }
    const recipe = parsed.data;
    const name = file.slice(file.lastIndexOf('/') + 1).replace(/\.json$/, '');
    if (name !== recipe.id) err('Q-1', file, `레시피 id "${recipe.id}"가 파일 이름 "${name}"과 다릅니다`, recipe.id);
    if (recipeIds.has(recipe.id)) err('Q-1', file, `레시피 id "${recipe.id}"가 겹칩니다`, recipe.id);
    recipeIds.add(recipe.id);
    if (recipe.guide && pageById.get(recipe.guide)?.type !== 'guide') err('Q-1', file, `튜토리얼 페이지 "${recipe.guide}"가 없습니다`, recipe.id);
    recipes.push({ file, recipe });
  }

  /* ---------------- 어휘를 쓰는 곳(S-2, M-2, Q-1, K-3, K-4) ---------------- */
  if (vocab) {
    const usages = [...slotUsages(input.roadmap), ...methods.flatMap(methodUsages), ...recipes.flatMap((r) => recipeUsages(r.file, r.recipe))];
    const old = input.base
      ? new Set(
          [
            ...slotUsages(input.base.roadmap),
            ...input.base.pages.filter((p) => p.type === 'method').flatMap(methodUsages),
            ...input.base.recipes.flatMap(({ file, data }) => {
              const parsed = recipeSchema.safeParse(data);
              return parsed.success ? recipeUsages(file, parsed.data) : [];
            }),
          ].map(usageKey),
        )
      : undefined;
    for (const u of usages) {
      const term = terms.get(`${u.group}.${u.key}`);
      if (!term) err(u.rule, u.file, `${u.target}의 ${u.at} "${u.key}"이(가) 어휘 ${VOCAB_GROUP_LABEL[u.group]}(${u.group})에 없습니다`, u.target);
      else if (term.deprecated) {
        const hint = term.replaced_by ? ` "${term.replaced_by}"(으)로 바꿉니다` : '';
        if (old && !old.has(usageKey(u))) err('K-3', u.file, `${u.target}의 ${u.at}에 폐기된 값 "${u.key}"를 새로 썼습니다.${hint}`, u.target);
        else warn('K-4', u.file, `${u.target}의 ${u.at}에 폐기된 값 "${u.key}"가 남아 있습니다.${hint}`, u.target);
      }
    }
  }

  /* ---------------- M 방법·방법군 ---------------- */
  for (const f of families) {
    if (!FAMILY_ID_PATTERN.test(f.id)) err('M-1', f.file, `방법군 id "${f.id}"는 fam- 으로 시작합니다`, f.id);
    if (f.body?.collectionView) warn('M-8', f.file, '방법군 본문에 목록 뷰가 있습니다. 목록은 빌드가 붙이므로 지웁니다', f.id);
    const theory = f.props.theory;
    if (typeof theory === 'string' && pageById.get(theory)?.type !== 'theory') err('M-2', f.file, `theory "${theory}"에 해당하는 이론 페이지가 없습니다`, f.id);
  }
  const reported = new Set<string>();
  for (const p of [...methods, ...families]) {
    if (dirOf(p.file) === METHODS_DIR) {
      if (p.type === 'method') err('M-3', p.file, '방법은 방법군 폴더 안에 둡니다', p.id);
      continue;
    }
    for (let d = dirOf(p.file); d.startsWith(`${METHODS_DIR}/`); d = dirOf(d)) {
      if (familyByDir.has(d) || reported.has(d)) continue;
      reported.add(d);
      err('M-3', `${d}/index.mdx`, '방법 폴더에 방법군 페이지(index.mdx, type: family)가 없습니다', d);
    }
  }
  for (const m of methods) {
    const s = structure(m);
    if (!KEY_PATTERN.test(m.id) || /^(?:fam|recipe|seq|phase|term|guide)-/.test(m.id)) err('M-1', m.file, `방법 id "${m.id}"는 다른 종류의 접두어(fam-, recipe- 등)로 시작하지 않습니다`, m.id);
    for (const [type, family] of Object.entries(s.features?.with_prep ?? {}))
      if (!familyIds.has(family)) err('M-2', m.file, `features.with_prep의 ${type}에 적은 방법군 "${family}"가 없습니다`, m.id);
    const twice = (s.params ?? []).map((p) => p.name).filter((n, i, all) => all.indexOf(n) !== i);
    if (twice.length) err('M-2', m.file, `파라미터 ${quote([...new Set(twice)])}가 두 번 있습니다`, m.id);
    if (m.status === 'published') {
      const gaps = publishGaps(m, vocab?.contexts ?? []);
      if (gaps.length) err('M-6', m.file, `공개 기준에서 빠진 것: ${gaps.join(', ')}`, m.id);
    } else if (m.status !== 'deprecated') {
      const gaps = missingStructure(s);
      if (gaps.length) warn('M-7', m.file, `아직 비어 있는 구조 속성: ${gaps.join(', ')}`, m.id);
    }
    if (!s.impl) note('M-10', m.file, 'impl이 없어 "실행 불가"로 표시됩니다', m.id);
  }
  const publishedIn = (familyId: string) => methods.filter((m) => m.status === 'published' && familiesOf.get(m.id)!.includes(familyId));
  for (const f of families) if (f.status !== 'deprecated' && !publishedIn(f.id).length) warn('M-9', f.file, '공개 방법이 하나도 없어 라이브러리 목록에서 숨겨집니다', f.id);

  /* ---------------- S 슬롯 ---------------- */
  const catalogSlots: CatalogSlot[] = [];
  const slotCount = new Map<string, number>();
  for (const { task, slot, id } of slots) {
    slotCount.set(id, (slotCount.get(id) ?? 0) + 1);
    if (slotCount.get(id) === 2) err('S-1', ROADMAP_FILE, `작업 "${task}"에 슬롯 "${slot.id}"가 두 번 있습니다`, id);
    const { min, max } = slotRange(slot);
    if (!slot.accepts.length) err('S-2', ROADMAP_FILE, `슬롯 "${id}"가 받는 방법군(accepts)이 비어 있습니다`, id);
    for (const family of slot.accepts) if (!familyIds.has(family)) err('S-2', ROADMAP_FILE, `슬롯 "${id}"의 accepts "${family}"에 해당하는 방법군이 없습니다`, id);
    if (!slot.modes.length || new Set(slot.modes).size !== slot.modes.length) err('S-4', ROADMAP_FILE, `슬롯 "${id}"의 modes는 겹치지 않게 1개 이상 적습니다`, id);
    if (min < 0 || max < 1 || min > max) err('S-4', ROADMAP_FILE, `슬롯 "${id}"의 min ${min}, max ${max}가 맞지 않습니다(0 ≤ min ≤ max, max ≥ 1)`, id);
    else if (slot.modes.length === 1 && slot.modes[0] === 'single' && max !== 1) err('S-4', ROADMAP_FILE, `슬롯 "${id}"는 하나만 고르므로(single) max가 1이어야 합니다`, id);
    if (task === TEST_DESIGN_TASK && slot.modes.some((m) => m !== 'single')) err('S-5', ROADMAP_FILE, `검증 설계 작업의 슬롯 "${id}"는 single만 씁니다(모든 조합을 같은 분할에서 비교)`, id);

    const accepted = methods.filter((m) => familiesOf.get(m.id)!.some((f) => slot.accepts.includes(f)));
    const wrong = accepted.filter((m) => structure(m).role && structure(m).role !== slot.role);
    if (wrong.length) err('S-3', ROADMAP_FILE, `슬롯 "${id}"(역할 ${slot.role})가 받는 방법군에 역할이 다른 방법이 있습니다: ${wrong.map((m) => `${m.id}(${structure(m).role})`).join(', ')}`, id);
    const published = accepted.filter((m) => m.status === 'published').map((m) => m.id);
    if (published.length < 2) warn('S-7', ROADMAP_FILE, `슬롯 "${id}"에서 고를 수 있는 공개 방법이 ${published.length}개입니다(2개 이상 권장)`, id);
    catalogSlots.push({
      id, task, title: slot.title, role: slot.role, accepts: slot.accepts, modes: slot.modes, min, max, published,
      drafts: accepted.filter((m) => m.status === 'draft' || m.status === 'review').map((m) => m.id),
    });
  }

  /* ---------------- 기준과 견주는 규칙: M-1(id 바꾸기), M-5, S-6 ---------------- */
  const formerMethod = new Map(methods.flatMap((m) => (m.formerIds ?? []).map((id) => [id, m.id] as const)));
  const usedMethods = new Set(recipes.flatMap(({ recipe }) => recipe.steps.flatMap((s) => Object.values(s.choices).flatMap((c) => c.options.map((o) => o.method)))));
  const removedSlots = new Set<string>();
  if (input.base) {
    const baseIds = new Set(input.base.pages.map((p) => p.id));
    const former = new Set(input.pages.flatMap((p) => p.formerIds ?? []));
    for (const old of input.base.pages) {
      if ((old.type !== 'method' && old.type !== 'family') || pageById.has(old.id) || former.has(old.id)) continue;
      const renamed = input.pages.find((p) => p.type === old.type && !baseIds.has(p.id) && p.title === old.title);
      if (renamed && old.status === 'published') err('M-1', renamed.file, `공개된 id "${old.id}"를 "${renamed.id}"(으)로 바꿨습니다. former_ids에 옛 id를 남깁니다`, renamed.id);
      else if (old.type === 'method' && usedMethods.has(old.id)) err('M-5', old.file, `레시피가 쓰는 방법 "${old.id}"를 지웠습니다. 지우지 않고 폐기(deprecated, replaced_by)로 바꿉니다`, old.id);
    }
    const usedSlots = new Map<string, string>(recipes.flatMap(({ recipe }) => recipe.steps.flatMap((s) => Object.keys(s.choices).map((c) => [`${s.task}.${c}`, recipe.id] as const))));
    for (const { id } of slotsOf(input.base.roadmap)) {
      if (slotById.has(id) || !usedSlots.has(id)) continue;
      removedSlots.add(id);
      err('S-6', ROADMAP_FILE, `레시피 "${usedSlots.get(id)}"가 쓰는 슬롯 "${id}"를 지웠습니다. 먼저 레시피를 고칩니다`, id);
    }
  }

  /* ---------------- Q 레시피 ---------------- */
  for (const { file, recipe } of recipes) checkRecipe(file, recipe);

  function checkRecipe(file: string, recipe: Recipe) {
    const roadmap = input.roadmap;
    if (!roadmap) return;
    const at = recipe.id;
    if (recipe.basedOn.roadmap !== roadmap.id) err('Q-1', file, `basedOn.roadmap "${recipe.basedOn.roadmap}"가 로드맵 id "${roadmap.id}"와 다릅니다`, at);
    if (recipe.basedOn.roadmapVersion !== roadmap.version) err('Q-9', file, `basedOn.roadmapVersion ${recipe.basedOn.roadmapVersion}이(가) 로드맵 판 ${roadmap.version}과 다릅니다. 다시 검사하고 판을 고칩니다`, at);
    const phaseOfNode = new Map(roadmap.nodes.flatMap((n) => (n.type === 'phase' ? [[n.id, PHASES.indexOf(n.phase)] as const] : [])));
    const tasks = roadmap.nodes.filter((n) => n.type === 'task');
    const orderOf = (id: string) => Number(pageById.get(id)?.props.order ?? 0);
    const place = new Map(tasks.map((t) => [t.id, { phase: phaseOfNode.get(t.parent) ?? 0, order: orderOf(t.id) }]));

    const keys = new Set<string>();
    for (const step of recipe.steps) {
      if (keys.has(step.key)) err('Q-1', file, `단계 key "${step.key}"가 두 번 있습니다`, at);
      keys.add(step.key);
    }

    // 고른 방법과 슬롯
    const met = initialConditions(recipe.dataProfile);
    const applied = new Set<string>();
    for (const step of recipe.steps) {
      if (!place.has(step.task)) {
        err('Q-2', file, `단계 ${step.key}의 작업 "${step.task}"가 로드맵에 없습니다`, at);
        continue;
      }
      const own = slots.filter((s) => s.task === step.task);
      for (const { slot, id } of own) {
        if (slotRange(slot).min > 0 && !step.choices[slot.id]?.options.length) err('Q-3', file, `단계 ${step.key}: 슬롯 "${id}"에서 ${slotRange(slot).min}개 이상 골라야 합니다`, at);
      }
      // 화면의 순서(슬롯 목록의 순서)대로 데이터 조건을 쌓습니다.
      const names = [...own.map((s) => s.slot.id).filter((id) => step.choices[id]), ...Object.keys(step.choices).filter((id) => !own.some((s) => s.slot.id === id))];
      for (const name of names) {
        const picked = step.choices[name]!;
        const id = `${step.task}.${name}`;
        const slot = slotById.get(id)?.slot;
        if (!slot) {
          if (!removedSlots.has(id)) err('Q-2', file, `단계 ${step.key}: 슬롯 "${id}"가 없습니다`, at);
          continue;
        }
        const { min, max } = slotRange(slot);
        const n = picked.options.length;
        if (!slot.modes.includes(picked.mode)) err('Q-3', file, `단계 ${step.key}: 슬롯 "${id}"는 ${picked.mode} 방식을 받지 않습니다(${slot.modes.join(', ')})`, at);
        if (picked.mode === 'single' && n > 1) err('Q-3', file, `단계 ${step.key}: 슬롯 "${id}"는 하나만 고릅니다(지금 ${n}개)`, at);
        if (n > max || (n > 0 && n < min)) err('Q-3', file, `단계 ${step.key}: 슬롯 "${id}"는 ${min}~${max}개를 고릅니다(지금 ${n}개)`, at);

        const chosen: ExtensionPage[] = [];
        for (const option of picked.options) {
          const renamed = methodById.has(option.method) ? undefined : formerMethod.get(option.method);
          if (renamed) note('Q-11', file, `이름이 바뀐 방법 "${option.method}"를 "${renamed}"(으)로 읽습니다`, at);
          const method = methodById.get(renamed ?? option.method);
          if (!method) {
            err('Q-2', file, `단계 ${step.key}: 방법 "${option.method}"가 없습니다`, at);
            continue;
          }
          if (method.status === 'deprecated') warn('Q-10', file, `단계 ${step.key}: 폐기된 방법 "${method.id}"를 씁니다${method.replacedBy ? `. "${method.replacedBy}"(으)로 바꿉니다` : ''}`, at);
          else if (method.status !== 'published') err('Q-2', file, `단계 ${step.key}: 방법 "${method.id}"가 공개 상태가 아닙니다`, at);
          if (!familiesOf.get(method.id)!.some((f) => slot.accepts.includes(f))) err('Q-2', file, `단계 ${step.key}: 방법 "${method.id}"는 슬롯 "${id}"가 받는 방법군에 없습니다`, at);
          const known = new Set((structure(method).params ?? []).map((p) => p.name));
          const unknown = Object.keys(option.params ?? {}).filter((p) => !known.has(p));
          if (unknown.length) err('Q-2', file, `단계 ${step.key}: 방법 "${method.id}"에 없는 파라미터 ${quote(unknown)}`, at);
          const fit = methodFitness(structure(method), recipe.dataProfile, { satisfied: met, families: applied });
          if (fit.badge === 'unfit') {
            const why = [fit.target ? `목표 변수 종류 ${fit.target}` : '', fit.unsupported.length ? `변수 유형 ${fit.unsupported.join(', ')}` : ''].filter(Boolean).join(', ');
            err('Q-4', file, `단계 ${step.key}: 방법 "${method.id}"는 이 데이터에 부적합합니다(${why})`, at);
          }
          if (structure(method).fit && structure(method).role !== 'model') note('Q-12', file, `단계 ${step.key}: "${method.id}"는 데이터에서 값을 배우므로 실행할 때 모델 파이프라인 안으로 옮깁니다`, at);
          chosen.push(method);
        }
        // 여럿을 함께 쓰면(set) 하나라도, 견주면(variants) 모두가 채워야 충족된 것으로 봅니다.
        const every = picked.mode !== 'set';
        const holds = (get: (m: ExtensionPage) => readonly string[]) =>
          [...new Set(chosen.flatMap(get))].filter((v) => (every ? chosen.every((m) => get(m).includes(v)) : true));
        for (const c of holds((m) => structure(m).ensures ?? [])) met.add(c);
        for (const f of holds((m) => familiesOf.get(m.id)!)) applied.add(f);
      }
    }

    // 조합 수
    const n = combinationCount(recipe);
    if (recipe.comparison.strategy === 'selected' && !recipe.comparison.combinations) err('Q-1', file, 'strategy가 selected이면 combinations를 적습니다', at);
    for (const combo of recipe.comparison.combinations ?? []) {
      for (const [ref, i] of Object.entries(combo)) {
        const [key, name] = ref.split('.');
        const c = recipe.steps.find((s) => s.key === key)?.choices[name ?? ''];
        if (c?.mode !== 'variants' || i >= c.options.length) err('Q-1', file, `combinations의 "${ref}": ${i}에 해당하는 선택이 없습니다`, at);
      }
    }
    if (n > COMBINATION_LIMITS.max) err('Q-6', file, `조합 수 ${n}이(가) 최대치 ${COMBINATION_LIMITS.max}을 넘습니다`, at);
    else if (n > COMBINATION_LIMITS.warn) warn('Q-5', file, `조합 수 ${n}이(가) 기본 상한 ${COMBINATION_LIMITS.warn}를 넘습니다`, at);
    if (recipe.comparison.primaryMetric && !methodById.has(recipe.comparison.primaryMetric)) err('Q-2', file, `주 지표 "${recipe.comparison.primaryMetric}"에 해당하는 방법이 없습니다`, at);

    // 산출물 계약: 뒤에서 만드는 것을 앞에서 쓰면 안 됩니다.
    const contract = recipe.steps.map((step) => slots.filter((s) => s.task === step.task && step.choices[s.slot.id]?.options.length).map((s) => s.slot));
    recipe.steps.forEach((step, i) => {
      const made = new Set(contract.slice(0, i).flat().flatMap((s) => s.produces ?? []));
      for (const slot of contract[i]!) {
        for (const need of slot.consumes ?? []) {
          if (made.has(need)) continue;
          const later = recipe.steps[contract.findIndex((list, j) => j > i && list.some((s) => s.produces?.includes(need)))];
          if (later) err('Q-7', file, `단계 ${step.key}(${step.task})가 쓰는 산출물 "${need}"을(를) 뒤의 단계 ${later.key}(${later.task})가 만듭니다`, at);
        }
        for (const p of slot.produces ?? []) made.add(p);
      }
    });

    // 되돌아가기: 로드맵에 그 방향의 feedback이나 branch가 있어야 합니다. 같은 단계 안에서 처음 하는 작업의 차례 바꾸기는 됩니다.
    const seen = new Set<string>();
    recipe.steps.forEach((step, i) => {
      const prev = recipe.steps[i - 1];
      const to = place.get(step.task);
      const from = prev && place.get(prev.task);
      if (from && to) {
        const back = to.phase < from.phase || (to.phase === from.phase && seen.has(step.task));
        const lands = (id: string) => {
          const node = roadmap.nodes.find((x) => x.id === id);
          if (node?.type === 'phase') return phaseOfNode.get(id) === to.phase;
          return node?.type === 'task' && place.get(id)!.phase === to.phase && place.get(id)!.order <= to.order;
        };
        const leaves = (id: string) => {
          const node = roadmap.nodes.find((x) => x.id === id);
          if (id === prev.task) return true;
          return node?.type === 'phase' ? phaseOfNode.get(id) === from.phase : node?.type === 'decision' && phaseOfNode.get(node.parent) === from.phase;
        };
        if (back && !roadmap.edges.some((e) => e.type !== 'sequence' && leaves(e.from) && lands(e.to))) {
          err('Q-7', file, `단계 ${prev.key}(${prev.task})에서 ${step.key}(${step.task})로 되돌아가는 길이 로드맵에 없습니다`, at);
        }
      }
      seen.add(step.task);
    });

    // 뺀 필수 작업
    const reasons = new Map((recipe.omitted ?? []).map((o) => [o.task, o.reason?.trim()]));
    const skipped = tasks.filter((t) => !t.optional && !recipe.steps.some((s) => s.task === t.id) && !reasons.get(t.id)).map((t) => t.id);
    if (skipped.length) warn('Q-8', file, `뺀 필수 작업의 까닭이 없습니다(omitted): ${skipped.join(', ')}`, at);
    for (const task of reasons.keys()) if (!place.has(task)) err('Q-2', file, `omitted의 작업 "${task}"가 로드맵에 없습니다`, at);
  }

  /* ---------------- 카탈로그 ---------------- */
  const parentOf = (f: ExtensionPage) => {
    for (let d = dirOf(dirOf(f.file)); d.startsWith(`${METHODS_DIR}/`); d = dirOf(d)) if (familyByDir.has(d)) return familyByDir.get(d)!.id;
    return null;
  };
  const catalog: Catalog = {
    families: families
      .map((f) => ({
        id: f.id, title: f.title, status: f.status, order: Number(f.props.order ?? 0), ...(f.url ? { url: f.url } : {}),
        parent: parentOf(f), folder: dirOf(f.file).slice(METHODS_DIR.length + 1),
      }))
      .sort((a, b) => (a.parent ?? '').localeCompare(b.parent ?? '') || a.order - b.order || a.id.localeCompare(b.id)),
    methods: methods
      .map((m) => {
        const s = structure(m);
        return {
          id: m.id, title: m.title, status: m.status, ...(m.url ? { url: m.url } : {}), role: s.role ?? '', ...(s.problem ? { problem: s.problem } : {}),
          families: familiesOf.get(m.id)!, executable: !!s.impl,
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id)),
    slots: catalogSlots,
  };
  return { findings, catalog };
}
