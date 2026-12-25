import { methodFields, type Vocab } from '@dsl/schema/extension';
import { METHODS_DIR } from '@dsl/validate/extension';
import { kindForPath } from '../convert/context.ts';
import type { KbIndex, KbPage } from '../kb/kb-index.ts';
import type { RoadmapFile } from './schema.ts';

// 분류 체계(로드맵 편집기 정책안 8절, 15.11): content/kb/methods/의 폴더 구조가 곧 방법군 → 하위 방법군 → 방법의 나무입니다.
// 방법군의 차례는 페이지의 order가 기준이고, 메뉴 파일(meta.json)의 pages를 그에 맞춰 씁니다(8.5, 23.2).
// 방법에는 order가 없어 폴더의 meta.json이 차례를 정합니다. 여기에는 계산만 두고, 저장은 app/taxonomy-actions.ts가 합니다.

export { METHODS_DIR };
export const METHODS_HUB = `${METHODS_DIR}/index.mdx`;
export const KB_MENU = 'content/kb/meta.json';

export interface TaxonomyNode {
  readonly kind: 'family' | 'method';
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly page: KbPage;
  /** 방법군은 자기 폴더, 방법은 들어 있는 폴더 */
  readonly folder: string;
  /** 상위 방법군 id. 맨 위면 null */
  readonly parent: string | null;
  readonly depth: number;
  readonly role: string | null;
  /** 방법군이 먼저, 방법이 다음 */
  readonly children: readonly TaxonomyNode[];
}

export interface Taxonomy {
  readonly roots: readonly TaxonomyNode[];
  readonly byId: ReadonlyMap<string, TaxonomyNode>;
}

const upper = (folder: string) => folder.split('/').slice(0, -1).join('/');
const lastPart = (path: string) => path.split('/').pop()!;

/** 메뉴 파일의 pages 가운데 이름만("...", 구분선은 뺌). 읽지 못하면 빈 목록 */
export function menuNames(text: string | null): string[] {
  if (text === null) return [];
  try {
    const pages = (JSON.parse(text) as { pages?: unknown }).pages;
    return Array.isArray(pages) ? pages.filter((item): item is string => typeof item === 'string' && /^[a-z0-9]/.test(item)) : [];
  } catch {
    return [];
  }
}

/** pages만 바꾼 메뉴 파일. 제목은 적지 않습니다(없으면 사이트가 방법군 페이지의 제목을 씀, 사실은 한 곳에만). 이름이 없으면 null */
export function writeMenu(text: string | null, names: readonly string[]): string | null {
  let data: Record<string, unknown> = {};
  if (text !== null) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }
  if (names.length === 0 && Object.keys(data).every((key) => key === 'pages')) return null;
  return `${JSON.stringify({ ...data, pages: [...names, '...'] }, null, 2)}\n`;
}

/** 지식 베이스 메뉴(content/kb/meta.json)에 methods를 이론 다음에 넣은 글. 이미 있거나 목록이 없으면 그대로 */
export function addMethodsMenu(text: string): string {
  let data: { pages?: unknown };
  try {
    data = JSON.parse(text) as { pages?: unknown };
  } catch {
    return text;
  }
  if (!Array.isArray(data.pages) || data.pages.includes('methods')) return text;
  const pages = [...(data.pages as unknown[])];
  const theory = pages.indexOf('theory');
  const rest = pages.indexOf('...');
  pages.splice(theory >= 0 ? theory + 1 : rest >= 0 ? rest : pages.length, 0, 'methods');
  return `${JSON.stringify({ ...data, pages }, null, 2)}\n`;
}

/** 폴더 구조로 나무를 만듭니다. menu는 폴더의 meta.json 글을 읽습니다. */
export function buildTaxonomy(kb: KbIndex, menu: (folder: string) => string | null): Taxonomy {
  const families = new Map<string, KbPage>();
  const methods = new Map<string, KbPage[]>();
  for (const page of kb.pages) {
    const kind = page.path.startsWith(`${METHODS_DIR}/`) ? kindForPath(page.path) : null;
    if (kind === 'family') families.set(page.folder, page);
    else if (kind === 'method') methods.set(page.folder, [...(methods.get(page.folder) ?? []), page]);
  }
  const byId = new Map<string, TaxonomyNode>();
  const build = (folder: string, parent: string | null, depth: number): TaxonomyNode[] => {
    const listed = menuNames(menu(folder));
    const rank = (name: string) => (listed.includes(name) ? listed.indexOf(name) : listed.length);
    const inner = [...families.keys()]
      .filter((path) => upper(path) === folder)
      .map((path) => families.get(path)!)
      .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || rank(lastPart(a.folder)) - rank(lastPart(b.folder)) || (a.id < b.id ? -1 : 1));
    const nodes: TaxonomyNode[] = inner.map((page) => {
      const node: TaxonomyNode = { kind: 'family', id: page.id, title: page.title, status: page.status ?? 'draft', page, folder: page.folder, parent, depth, role: null, children: build(page.folder, page.id, depth + 1) };
      byId.set(node.id, node);
      return node;
    });
    for (const page of [...(methods.get(folder) ?? [])].sort((a, b) => rank(a.fileName.replace(/\.mdx?$/, '')) - rank(b.fileName.replace(/\.mdx?$/, '')) || (a.id < b.id ? -1 : 1))) {
      const role = page.data?.role;
      const node: TaxonomyNode = { kind: 'method', id: page.id, title: page.title, status: page.status ?? 'draft', page, folder, parent, depth, role: typeof role === 'string' ? role : null, children: [] };
      byId.set(node.id, node);
      nodes.push(node);
    }
    return nodes;
  };
  return { roots: build(METHODS_DIR, null, 0), byId };
}

export function childrenOf(taxonomy: Taxonomy, parent: string | null): readonly TaxonomyNode[] {
  return parent === null ? taxonomy.roots : (taxonomy.byId.get(parent)?.children ?? []);
}

/** 같은 자리의 같은 종류(방법군끼리, 방법끼리) */
export function siblingsOf(taxonomy: Taxonomy, node: TaxonomyNode): TaxonomyNode[] {
  return childrenOf(taxonomy, node.parent).filter((item) => item.kind === node.kind);
}

/** 이 방법군과 그 상위 방법군 */
export function ancestry(taxonomy: Taxonomy, id: string | null): string[] {
  const out: string[] = [];
  for (let at = id; at !== null; at = taxonomy.byId.get(at)?.parent ?? null) out.push(at);
  return out;
}

export function descendants(node: TaxonomyNode): TaxonomyNode[] {
  return node.children.flatMap((child) => [child, ...descendants(child)]);
}

/** 메뉴 파일에 적는 이름: 방법군은 폴더, 방법은 파일 이름 */
export function menuName(node: TaxonomyNode): string {
  return node.kind === 'family' ? lastPart(node.folder) : node.page.fileName.replace(/\.mdx?$/, '');
}

export function familyFolderName(id: string): string {
  return id.replace(/^fam-/, '');
}

export function folderOfParent(taxonomy: Taxonomy, parent: string | null): string {
  return parent === null ? METHODS_DIR : (taxonomy.byId.get(parent)?.folder ?? METHODS_DIR);
}

/* ---------------- 할 수 있는지(까닭) ---------------- */

export interface SlotUse {
  readonly id: string;
  readonly title: string;
  readonly role: string;
}

/** 이 방법군들 가운데 하나를 받는 슬롯 */
export function slotsAccepting(roadmap: RoadmapFile | null, families: readonly string[]): SlotUse[] {
  return (roadmap?.nodes ?? []).flatMap((node) =>
    node.type === 'task' ? (node.slots ?? []).filter((slot) => slot.accepts.some((id) => families.includes(id))).map((slot) => ({ id: `${node.id}.${slot.id}`, title: slot.title, role: slot.role })) : [],
  );
}

/** 그 자리에 방법을 둘 수 없는 까닭(M-3, S-3). 둘 수 있으면 null */
export function methodPlaceProblem(taxonomy: Taxonomy, roadmap: RoadmapFile | null, parent: string | null, role: string | null): string | null {
  if (parent === null) return '방법은 방법군 안에 둡니다. 방법군을 먼저 고르세요.';
  const wrong = slotsAccepting(roadmap, ancestry(taxonomy, parent)).find((slot) => role !== null && slot.role !== role);
  return wrong ? `이 방법군을 받는 슬롯 "${wrong.title}"(${wrong.id})의 역할은 ${wrong.role}이라, 역할이 ${role}인 방법은 둘 수 없습니다(S-3).` : null;
}

export function moveProblem(taxonomy: Taxonomy, roadmap: RoadmapFile | null, node: TaxonomyNode, parent: string | null): string | null {
  if (node.parent === parent) return '이미 그 방법군에 있습니다.';
  if (node.kind === 'family') {
    if (parent !== null && ancestry(taxonomy, parent).includes(node.id)) return '방법군을 자기 자신이나 그 아래로 옮길 수 없습니다.';
    if (childrenOf(taxonomy, parent).some((item) => menuName(item) === menuName(node))) return `그 자리에 이름이 같은 폴더(${menuName(node)})가 있습니다.`;
  }
  for (const method of [node, ...descendants(node)].filter((item) => item.kind === 'method')) {
    const problem = methodPlaceProblem(taxonomy, roadmap, parent ?? (node.kind === 'family' ? node.id : null), method.role);
    if (problem) return problem;
  }
  return null;
}

/** with_prep에 이 방법군을 적은 방법 */
export function prepUsers(taxonomy: Taxonomy, family: string): string[] {
  return [...taxonomy.byId.values()].filter((node) => {
    const prep = (node.page.data?.features as { with_prep?: Record<string, unknown> } | undefined)?.with_prep;
    return node.kind === 'method' && prep !== undefined && prep !== null && Object.values(prep).includes(family);
  }).map((node) => node.id);
}

export interface NodeUse {
  /** 이 페이지를 가리키는 다른 페이지 수 */
  readonly references: number;
  /** 이 방법을 쓰는 레시피 이름 */
  readonly recipes: readonly string[];
}

/** 지울 수 없는 까닭(8.5, M-5). 지울 수 있으면 null */
export function deleteProblem(taxonomy: Taxonomy, roadmap: RoadmapFile | null, node: TaxonomyNode, use: NodeUse, isNew: boolean): string | null {
  if (node.kind === 'family') {
    if (node.children.length > 0) return `비어 있는 방법군만 지웁니다. 안에 ${node.children.length}개가 있습니다.`;
    const slot = slotsAccepting(roadmap, [node.id])[0];
    if (slot) return `슬롯 "${slot.title}"(${slot.id})이 이 방법군을 받습니다. 먼저 슬롯을 고치세요(S-2).`;
    const users = prepUsers(taxonomy, node.id);
    if (users.length > 0) return `방법 ${users.join(', ')}의 "전처리 뒤 받음"이 이 방법군을 가리킵니다.`;
  } else {
    if (use.recipes.length > 0) return `레시피 ${use.recipes.join(', ')}가 이 방법을 씁니다. 지우지 말고 폐기로 바꾸세요(M-5).`;
    if (!isNew && node.status !== 'deprecated') return '라이브러리에 이미 있는 방법은 폐기를 먼저 합니다(8.5). "본문 열기"에서 상태를 폐기로 바꾸고 대신할 페이지를 적으세요.';
  }
  return use.references > 0 ? `이 페이지를 가리키는 곳이 ${use.references}곳 있습니다. 먼저 그곳을 고치세요.` : null;
}

/** 새로 만든 것의 id를 바꿀 수 없는 까닭(F2, 8.1) */
export function renameProblem(taxonomy: Taxonomy, roadmap: RoadmapFile | null, node: TaxonomyNode, isNew: boolean): string | null {
  if (!isNew) return '라이브러리에 이미 있는 id는 여기서 바꾸지 않습니다(8.1). 방법이면 데이터베이스 편집기의 id 바꾸기가 옛 id를 남기고 바꿉니다.';
  if (node.kind === 'family' && (slotsAccepting(roadmap, [node.id]).length > 0 || prepUsers(taxonomy, node.id).length > 0)) return '슬롯이나 다른 방법의 속성이 이 방법군을 가리켜 id를 바꿀 수 없습니다.';
  return null;
}

/* ---------------- 옮길 파일 ---------------- */

export interface PageMove {
  readonly page: KbPage;
  readonly toPath: string;
  readonly fromId: string;
  readonly toId: string;
}

/** 방법이나 방법군(그 아래 모두)을 옮기거나 id를 바꿀 때 바뀌는 페이지 */
export function planMoves(taxonomy: Taxonomy, node: TaxonomyNode, to: { readonly parent: string | null; readonly id: string }): { readonly pages: PageMove[]; readonly folders: { readonly from: string; readonly to: string }[] } {
  const target = folderOfParent(taxonomy, to.parent);
  const move = (page: KbPage, toPath: string, toId: string): PageMove => ({ page, toPath, fromId: page.id, toId });
  if (node.kind === 'method') {
    const ext = node.page.path.endsWith('.mdx') ? '.mdx' : '.md';
    return { pages: [move(node.page, `${target}/${to.id}${ext}`, to.id)], folders: [] };
  }
  const folder = `${target}/${to.id === node.id ? menuName(node) : familyFolderName(to.id)}`;
  const under = (path: string) => `${folder}${path.slice(node.folder.length)}`;
  const inner = descendants(node);
  return {
    pages: [move(node.page, under(node.page.path), to.id), ...inner.map((item) => move(item.page, under(item.page.path), item.id))],
    folders: [node, ...inner.filter((item) => item.kind === 'family')].map((item) => ({ from: item.folder, to: under(item.folder) })),
  };
}

/* ---------------- 방법의 구조 속성 ---------------- */

export type MethodField = keyof typeof methodFields;
export const METHOD_FIELDS = Object.keys(methodFields) as MethodField[];

/** 역할이 쓰는 구조 속성(8.3의 "필수인 때"와 선택) */
export function fieldsForRole(role: string | null): Record<MethodField, 'required' | 'optional' | 'unused'> {
  const when = (roles: readonly string[], kind: 'required' | 'optional' = 'required') => (role !== null && roles.includes(role) ? kind : 'unused');
  return {
    role: 'required',
    problem: when(['model', 'metric', 'tune', 'explain']),
    target: when(['model', 'metric']),
    features: when(['model', 'transform']),
    requires: 'optional',
    ensures: when(['transform', 'sample'], 'optional'),
    fit: when(['transform', 'sample', 'model']),
    params: 'optional',
    params_note: when(['model', 'tune'], 'optional'),
    contexts: 'optional',
    impl: 'optional',
    direction: when(['metric']),
    range: when(['metric']),
  };
}

/** 새 방법: 역할과 문제 유형만 채우고, 템플릿의 예시 값은 지워 공개 기준 점검표에 "빠짐"으로 보이게 합니다. */
export function newMethodStructure(role: string, problem: string | null): Record<string, unknown> {
  const uses = fieldsForRole(role);
  return Object.fromEntries(METHOD_FIELDS.map((field) => [field, field === 'role' ? role : field === 'problem' && uses.problem !== 'unused' && problem ? problem : undefined]));
}

/* ---------------- 공개 기준 점검표(8.6) ---------------- */

export interface CheckItem {
  readonly label: string;
  /** 빠진 것. 비었으면 채움 */
  readonly gaps: readonly string[];
  /** 고치는 곳 */
  readonly where: 'form' | 'page';
}

const CHECKS: readonly { readonly label: string; readonly where: CheckItem['where']; readonly test: RegExp }[] = [
  { label: '역할에 맞는 구조 속성', where: 'form', test: /^속성 / },
  { label: '주요 파라미터와 맥락별 조언', where: 'form', test: /^(?:주요 파라미터|파라미터 |맥락별 조언)/ },
  { label: '출처 1개 이상', where: 'page', test: /^출처/ },
  { label: '본문 7개 절', where: 'page', test: /^본문 절/ },
  { label: '인용 블록 summary · params · interpret', where: 'page', test: /^인용 블록/ },
  { label: '결과 해석에서 맥락 두 가지 이상', where: 'page', test: /^결과 해석/ },
  { label: '실행할 수 있으면 노트북 셀', where: 'page', test: /^노트북 셀/ },
];

/** 저장소 검사와 같은 publishGaps의 결과를 항목으로 나눕니다. */
export function publishChecklist(gaps: readonly string[]): CheckItem[] {
  const items: CheckItem[] = CHECKS.map(({ label, where, test }) => ({ label, where, gaps: gaps.filter((gap) => test.test(gap)) }));
  const other = gaps.filter((gap) => !CHECKS.some(({ test }) => test.test(gap)));
  return other.length > 0 ? [...items, { label: '그 밖', where: 'page', gaps: other }] : items;
}

/* ---------------- 적합성 미리보기의 예시 데이터(8.7) ---------------- */

export interface ExampleProfile {
  readonly id: string;
  readonly label: string;
  readonly target: { readonly kind: string };
  readonly features: Readonly<Record<string, number>>;
  readonly missingRate: number;
}

export const EXAMPLE_PROFILES: readonly ExampleProfile[] = [
  { id: 'churn', label: '고객 이탈: 떠남·남음을 맞힘, 범주형 변수와 결측 있음', target: { kind: 'binary' }, features: { nominal: 4, ordinal: 1, discrete: 2, continuous: 3 }, missingRate: 0.05 },
  { id: 'numeric', label: '숫자 변수만: 여러 범주 가운데 하나를 맞힘, 결측 없음', target: { kind: 'multiclass' }, features: { discrete: 2, continuous: 8 }, missingRate: 0 },
  { id: 'sales', label: '매출 예측: 숫자 값을 맞힘, 범주형 변수 있음', target: { kind: 'continuous' }, features: { nominal: 3, continuous: 6 }, missingRate: 0 },
  { id: 'segment', label: '고객 나누기: 맞힐 목표 없이 묶음을 찾음', target: { kind: 'none' }, features: { discrete: 2, continuous: 4 }, missingRate: 0 },
];

/** 어휘의 보이는 이름. 없으면 값 그대로 */
export function vocabLabel(vocab: Vocab | null, group: keyof Vocab, key: string): string {
  return vocab?.[group].find((value) => value.key === key)?.label ?? key;
}
