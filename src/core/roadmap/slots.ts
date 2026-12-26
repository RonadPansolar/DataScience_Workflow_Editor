import { type RoadmapSlot, type SlotMode, slotRange } from '@dsl/schema/extension';
import type { Catalog } from '@dsl/validate/extension';
import { RoadmapEditError } from './edit.ts';
import { PHASES, type RoadmapFile, type RoadmapFileNode } from './schema.ts';
import { descendants, type Taxonomy, type TaxonomyNode } from './taxonomy.ts';

// 작업 노드의 슬롯(로드맵 편집기 정책안 7절): 고치기, 받을 수 있는 방법군, 커버리지. 모두 새 로드맵을 돌려주고 받은 것은 바꾸지 않습니다.

type TaskNode = Extract<RoadmapFileNode, { type: 'task' }>;

/** 검증 설계 작업: 모든 조합을 같은 분할에서 비교하도록 single만 받습니다(7.2, S-5). */
export const TEST_DESIGN_TASK = 'mo-generate-test-design';
/** 여러 개를 고르는 방식을 처음 켤 때의 최대 개수(설계 초안 3.3의 예) */
export const DEFAULT_MANY = 5;
export const SLOT_MODE_LABEL: Record<SlotMode, { readonly label: string; readonly hint: string }> = {
  single: { label: '하나만', hint: '하나를 고릅니다' },
  set: { label: '함께 적용', hint: '여러 개를 골라 모두 적용합니다. 예: 평가 지표 여러 개' },
  variants: { label: '나란히 비교', hint: '여러 대안을 골라 같은 조건에서 견줍니다. 고른 수만큼 실험 조합이 늘어납니다' },
};

export const slotKey = (task: string, slot: string) => `${task}.${slot}`;

function taskNode(file: RoadmapFile, id: string): TaskNode {
  const node = file.nodes.find((item) => item.id === id);
  if (node?.type !== 'task') throw new RoadmapEditError(`작업 ${id}를 찾지 못했습니다. 슬롯은 작업 노드에만 둡니다.`);
  return node;
}

export function slotsOf(file: RoadmapFile | null, task: string): readonly RoadmapSlot[] {
  const node = file?.nodes.find((item) => item.id === task);
  return node?.type === 'task' ? (node.slots ?? []) : [];
}

function withSlots(file: RoadmapFile, task: string, slots: readonly RoadmapSlot[]): RoadmapFile {
  taskNode(file, task);
  return {
    ...file,
    nodes: file.nodes.map((node) => {
      if (node.id !== task || node.type !== 'task') return node;
      if (slots.length > 0) return { ...node, slots: [...slots] };
      return Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'slots')) as unknown as TaskNode;
    }),
  };
}

/** 빈 필드는 적지 않습니다(21.2의 3). min·max는 기본값(1, 1)과 같으면 적지 않습니다(7.1). */
export function cleanSlot(slot: RoadmapSlot): RoadmapSlot {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(slot)) {
    if (value === undefined || value === null || value === '') continue;
    if ((key === 'consumes' || key === 'produces') && Array.isArray(value) && value.length === 0) continue;
    if ((key === 'min' || key === 'max') && value === 1) continue;
    out[key] = value;
  }
  return out as RoadmapSlot;
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slotIdProblem(file: RoadmapFile, task: string, id: string): string | null {
  if (!id) return 'id를 적으세요.';
  if (!ID.test(id)) return 'id는 영문 소문자, 숫자, 하이픈만 씁니다.';
  return slotsOf(file, task).some((slot) => slot.id === id) ? `이 작업에 슬롯 ${id}가 이미 있습니다.` : null;
}

export function addSlot(file: RoadmapFile, task: string, slot: RoadmapSlot): RoadmapFile {
  const problem = slotIdProblem(file, task, slot.id);
  if (problem) throw new RoadmapEditError(problem);
  return withSlots(file, task, [...slotsOf(file, task), cleanSlot(slot)]);
}

export type SlotPatch = (slot: RoadmapSlot) => Partial<Record<Exclude<keyof RoadmapSlot, 'id'>, unknown>>;

/** 슬롯의 필드를 고칩니다. undefined는 그 필드 지우기. id는 레시피가 가리키므로 바꾸지 않습니다(7.1). */
export function updateSlot(file: RoadmapFile, task: string, id: string, patch: SlotPatch): RoadmapFile {
  const slots = slotsOf(file, task);
  const slot = slots.find((item) => item.id === id);
  if (!slot) throw new RoadmapEditError(`슬롯 ${slotKey(task, id)}를 찾지 못했습니다.`);
  const change = patch(slot);
  return withSlots(file, task, slots.map((item) => (item.id === id ? cleanSlot({ ...item, ...change } as RoadmapSlot) : item)));
}

export function moveSlot(file: RoadmapFile, task: string, id: string, index: number): RoadmapFile {
  const slots = [...slotsOf(file, task)];
  const at = slots.findIndex((slot) => slot.id === id);
  if (at < 0) throw new RoadmapEditError(`슬롯 ${slotKey(task, id)}를 찾지 못했습니다.`);
  const [slot] = slots.splice(at, 1);
  slots.splice(Math.max(0, Math.min(index, slots.length)), 0, slot!);
  return withSlots(file, task, slots);
}

export function removeSlot(file: RoadmapFile, task: string, id: string): RoadmapFile {
  return withSlots(file, task, slotsOf(file, task).filter((slot) => slot.id !== id));
}

/** 고르는 방식을 켜고 끕니다. single뿐이면 max를 지우고(S-4), 여러 개를 고르는 방식을 처음 켜면 max를 적습니다. */
export function toggleMode(slot: RoadmapSlot, mode: SlotMode, on: boolean): Partial<RoadmapSlot> {
  const order: SlotMode[] = ['single', 'set', 'variants'];
  const modes = order.filter((item) => (item === mode ? on : slot.modes.includes(item)));
  const many = modes.some((item) => item !== 'single');
  const { max } = slotRange(slot);
  return { modes, ...(many ? (max === 1 ? { max: DEFAULT_MANY } : {}) : { max: undefined, ...(slotRange(slot).min > 1 ? { min: undefined } : {}) }) };
}

/** 이 슬롯을 쓰는 레시피의 이름. 있으면 슬롯을 지울 수 없습니다(S-6). */
export function recipesUsingSlot(recipes: readonly { readonly name: string; readonly data: unknown }[], task: string, slot: string): string[] {
  return recipes
    .filter(({ data }) => {
      const steps = (data as { steps?: unknown } | null)?.steps;
      return Array.isArray(steps) && steps.some((step: { task?: unknown; choices?: unknown } | null) => step?.task === task && Object.keys(step.choices ?? {}).includes(slot));
    })
    .map((recipe) => recipe.name);
}

/* ---------------- 받는 방법군(7.1 accepts, S-3) ---------------- */

export interface FamilyChoice {
  readonly node: TaxonomyNode;
  /** 그 역할의 방법 수(하위 방법군까지) */
  readonly methods: number;
  /** 고를 수 없는 까닭: 역할이 다른 방법이 들어 있음 */
  readonly problem: string | null;
}

/** 역할이 role인 슬롯이 받을 수 있는 방법군을 나무 차례로 */
export function familyChoices(taxonomy: Taxonomy, role: string): FamilyChoice[] {
  const out: FamilyChoice[] = [];
  const walk = (nodes: readonly TaxonomyNode[]) => {
    for (const node of nodes) {
      if (node.kind !== 'family') continue;
      const inside = descendants(node).filter((item) => item.kind === 'method');
      const other = inside.find((item) => item.role !== null && item.role !== role);
      out.push({ node, methods: inside.filter((item) => item.role === role).length, problem: other ? `역할이 다른 방법 "${other.title}"(${other.role})이 들어 있어 고를 수 없습니다(S-3).` : null });
      walk(node.children);
    }
  };
  walk(taxonomy.roots);
  return out;
}

/* ---------------- 커버리지(7.3, 15.11) ---------------- */

export interface CoverageRow {
  readonly phase: string;
  readonly task: string;
  readonly order: number;
  /** 슬롯이 없는 작업이면 null */
  readonly slot: RoadmapSlot | null;
  readonly published: number;
  readonly drafts: number;
  readonly runnable: number;
  /** none: 공개 방법 0개, few: 1개, ok: 2개 이상, empty: 슬롯 없음 */
  readonly state: 'none' | 'few' | 'ok' | 'empty';
}

/** 작업 × 슬롯 표. 방법 수는 저장소 검사와 같은 카탈로그 색인에서 셉니다. */
export function coverageRows(file: RoadmapFile, catalog: Catalog, taxonomy: Taxonomy, orderOf: (id: string) => number | null): CoverageRow[] {
  const phaseOf = new Map(file.nodes.flatMap((node) => (node.type === 'phase' ? [[node.id, node.phase] as const] : [])));
  const index = new Map(catalog.slots.map((slot) => [slot.id, slot]));
  const runnable = (id: string) => {
    const impl = taxonomy.byId.get(id)?.page.data?.impl;
    return impl !== undefined && impl !== null;
  };
  return file.nodes
    .filter((node): node is TaskNode => node.type === 'task')
    .map((node) => ({ node, phase: PHASES.indexOf(phaseOf.get(node.parent) ?? 'bu'), order: orderOf(node.id) ?? 0 }))
    .sort((a, b) => a.phase - b.phase || a.order - b.order)
    .flatMap(({ node, order }): CoverageRow[] => {
      const slots = node.slots ?? [];
      if (slots.length === 0) return [{ phase: node.parent, task: node.id, order, slot: null, published: 0, drafts: 0, runnable: 0, state: 'empty' }];
      return slots.map((slot) => {
        const found = index.get(slotKey(node.id, slot.id));
        const published = found?.published.length ?? 0;
        return {
          phase: node.parent,
          task: node.id,
          order,
          slot,
          published,
          drafts: found?.drafts.length ?? 0,
          runnable: (found?.published ?? []).filter(runnable).length,
          state: published === 0 ? 'none' : published === 1 ? 'few' : 'ok',
        };
      });
    });
}

/* ---------------- 첫 슬롯 안(설계 초안 4.1의 표, 7.3) ---------------- */

export interface SlotIdea {
  readonly task: string;
  readonly id: string;
  readonly title: string;
  readonly role: string;
  readonly mode: SlotMode;
  /** 받는 방법군의 이름(아직 없을 수 있어 글로만) */
  readonly families: string;
  readonly consumes?: readonly string[];
  readonly produces?: readonly string[];
}

export const SLOT_IDEAS: readonly SlotIdea[] = [
  { task: 'bu-determine-business-objectives', id: 'success-criteria', title: '성공 기준 정의', role: 'procedure', mode: 'set', families: '목표 설정 기법' },
  { task: 'bu-assess-situation', id: 'cost-benefit', title: '비용·편익 분석', role: 'analysis', mode: 'single', families: '의사결정 분석' },
  { task: 'du-explore-data', id: 'exploration', title: '탐색 기법', role: 'analysis', mode: 'set', families: '기술 통계, 시각화' },
  { task: 'du-verify-data-quality', id: 'outliers', title: '이상치 탐지', role: 'analysis', mode: 'variants', families: '이상치 탐지' },
  { task: 'dp-select-data', id: 'sampling', title: '샘플링', role: 'sample', mode: 'variants', families: '표본 추출, 리샘플링' },
  { task: 'dp-clean-data', id: 'missing', title: '결측 처리', role: 'transform', mode: 'variants', families: '결측 대체' },
  { task: 'dp-format-data', id: 'encoding-scaling', title: '인코딩·척도 맞춤', role: 'transform', mode: 'set', families: '인코딩, 스케일링' },
  { task: TEST_DESIGN_TASK, id: 'split', title: '검증 설계', role: 'split', mode: 'single', families: '데이터 분할' },
  { task: 'mo-build-model', id: 'algorithm', title: '학습 알고리즘', role: 'model', mode: 'variants', families: '지도 학습, 비지도 학습', consumes: ['dataset', 'split'], produces: ['model', 'predictions'] },
  { task: 'mo-build-model', id: 'tuning', title: '파라미터 탐색', role: 'tune', mode: 'single', families: '하이퍼파라미터 탐색' },
  { task: 'mo-assess-model', id: 'metrics', title: '평가 지표', role: 'metric', mode: 'set', families: '분류 지표, 회귀 지표, 군집 지표' },
  { task: 'ev-evaluate-results', id: 'business-evaluation', title: '비즈니스 평가', role: 'metric', mode: 'set', families: '비즈니스 평가' },
  { task: 'de-plan-deployment', id: 'pattern', title: '배포 방식', role: 'deploy', mode: 'single', families: '배포 패턴' },
  { task: 'de-plan-monitoring-maintenance', id: 'monitoring', title: '모니터링', role: 'deploy', mode: 'set', families: '모니터링' },
];
