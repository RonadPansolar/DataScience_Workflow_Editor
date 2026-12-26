import { VOCAB_GROUPS, vocabValueSchema, type Vocab, type VocabGroup, type VocabValue } from '@dsl/schema/extension';
import { RoadmapEditError } from './edit.ts';
import type { RoadmapFile } from './schema.ts';
import type { Taxonomy } from './taxonomy.ts';

// 통제 어휘(content/roadmap/vocab.json) 고치기(로드맵 편집기 정책안 9절). 값은 지우거나 이름을 바꾸지 않고 폐기합니다(9.3, K-2).
// 이 편집 묶음에서 막 더해 아직 main에 없는 값만 더하기를 거둘 수 있습니다.

export const termKey = (group: VocabGroup, key: string) => `${group}.${key}`;

function patchGroup(vocab: Vocab, group: VocabGroup, change: (values: VocabValue[]) => VocabValue[]): Vocab {
  return { ...vocab, [group]: change(vocab[group]) };
}

/** 빈 칸은 적지 않습니다. */
function clean(value: Record<string, unknown>): VocabValue {
  const parsed = vocabValueSchema.safeParse(Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== '' && item !== false)));
  if (!parsed.success) throw new RoadmapEditError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(', '));
  return parsed.data;
}

export function keyProblem(vocab: Vocab, group: VocabGroup, key: string): string | null {
  if (!key) return 'key를 적으세요.';
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)) return 'key는 영문 소문자, 숫자, 하이픈만 씁니다.';
  return vocab[group].some((value) => value.key === key) ? `이 묶음에 ${key}가 이미 있습니다.` : null;
}

export function addTerm(vocab: Vocab, group: VocabGroup, value: { key: string; label: string; description: string; page?: string }): Vocab {
  const problem = keyProblem(vocab, group, value.key);
  if (problem) throw new RoadmapEditError(problem);
  return patchGroup(vocab, group, (values) => [...values, clean(value)]);
}

function find(vocab: Vocab, group: VocabGroup, key: string): VocabValue {
  const value = vocab[group].find((item) => item.key === key);
  if (!value) throw new RoadmapEditError(`어휘 값 ${termKey(group, key)}를 찾지 못했습니다.`);
  return value;
}

/** 화면 이름, 설명, 설명 페이지만 고칩니다. key는 바꾸지 않습니다(9.3). */
export function updateTerm(vocab: Vocab, group: VocabGroup, key: string, patch: { label: string; description: string; page?: string }): Vocab {
  const value = find(vocab, group, key);
  return patchGroup(vocab, group, (values) => values.map((item) => (item.key === key ? clean({ ...value, ...patch, page: patch.page }) : item)));
}

/** 폐기할 수 없는 까닭(K-5). 할 수 있으면 null */
export function deprecateProblem(vocab: Vocab, group: VocabGroup, key: string, replacedBy: string | null): string | null {
  const heir = vocab[group].filter((value) => value.replaced_by === key).map((value) => value.key);
  if (heir.length > 0) return `폐기한 값 ${heir.join(', ')}의 대신 쓸 값이 이것입니다. 먼저 그 값을 고치세요.`;
  if (replacedBy === null) return null;
  const next = vocab[group].find((value) => value.key === replacedBy);
  if (!next || replacedBy === key) return '대신 쓸 값을 같은 묶음에서 고르세요.';
  return next.deprecated ? '대신 쓸 값도 폐기된 값입니다.' : null;
}

export function deprecateTerm(vocab: Vocab, group: VocabGroup, key: string, replacedBy: string | null): Vocab {
  const value = find(vocab, group, key);
  const problem = deprecateProblem(vocab, group, key, replacedBy);
  if (problem) throw new RoadmapEditError(problem);
  return patchGroup(vocab, group, (values) => values.map((item) => (item.key === key ? clean({ ...value, deprecated: true, replaced_by: replacedBy ?? undefined }) : item)));
}

export function restoreTerm(vocab: Vocab, group: VocabGroup, key: string): Vocab {
  const value = find(vocab, group, key);
  return patchGroup(vocab, group, (values) => values.map((item) => (item.key === key ? clean({ ...value, deprecated: undefined, replaced_by: undefined }) : item)));
}

/** 이 묶음에서 더한 값의 더하기를 거둡니다. main에 있던 값은 지울 수 없습니다(K-2). */
export function withdrawTerm(vocab: Vocab, base: Vocab | null, group: VocabGroup, key: string): Vocab {
  if (!base || base[group].some((value) => value.key === key)) throw new RoadmapEditError('라이브러리에 있는 값은 지우지 않고 폐기합니다(9.3, K-2).');
  return patchGroup(vocab, group, (values) => values.filter((value) => value.key !== key));
}

/* ---------------- 사용처(15.11) ---------------- */

export interface TermUse {
  readonly kind: 'method' | 'slot' | 'recipe';
  /** 방법 id, `{작업}.{슬롯}`, 레시피 경로 */
  readonly id: string;
  readonly title: string;
  /** 쓴 필드 */
  readonly at: string;
}

const strings = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
const keys = (value: unknown): string[] => (value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : []);

/** 어휘 값마다 쓰는 곳. 키는 `{묶음}.{값}` */
export function termUses(taxonomy: Taxonomy, roadmap: RoadmapFile | null, recipes: readonly { readonly path: string; readonly name: string; readonly data: unknown }[]): Map<string, TermUse[]> {
  const uses = new Map<string, TermUse[]>();
  const mark = (group: VocabGroup, values: readonly string[], place: TermUse) => {
    for (const key of new Set(values)) {
      const at = termKey(group, key);
      const now = uses.get(at) ?? [];
      if (!now.some((item) => item.id === place.id && item.at === place.at)) uses.set(at, [...now, place]);
    }
  };
  for (const node of taxonomy.byId.values()) {
    if (node.kind !== 'method') continue;
    const data = node.page.data ?? {};
    const features = data.features as { native?: unknown; with_prep?: unknown } | undefined;
    const usage = (at: string): TermUse => ({ kind: 'method', id: node.id, title: node.title, at });
    mark('roles', strings(data.role), usage('role'));
    mark('problems', strings(data.problem), usage('problem'));
    mark('target_kinds', strings(data.target), usage('target'));
    mark('var_types', [...strings(features?.native), ...keys(features?.with_prep)], usage('features'));
    mark('data_conditions', strings(data.requires), usage('requires'));
    mark('data_conditions', strings(data.ensures), usage('ensures'));
    mark('contexts', keys(data.contexts), usage('contexts'));
    mark('contexts', (Array.isArray(data.params) ? data.params : []).flatMap((param) => keys((param as { advice?: unknown } | null)?.advice)), usage('params.advice'));
  }
  for (const node of roadmap?.nodes ?? []) {
    if (node.type !== 'task') continue;
    for (const slot of node.slots ?? []) {
      const usage = (at: string): TermUse => ({ kind: 'slot', id: `${node.id}.${slot.id}`, title: slot.title, at });
      mark('roles', [slot.role], usage('role'));
      mark('artifacts', slot.consumes ?? [], usage('consumes'));
      mark('artifacts', slot.produces ?? [], usage('produces'));
    }
  }
  for (const recipe of recipes) {
    const data = recipe.data as { contexts?: unknown; dataProfile?: { target?: { kind?: unknown }; features?: unknown } } | null;
    const usage = (at: string): TermUse => ({ kind: 'recipe', id: recipe.path, title: recipe.name, at });
    mark('contexts', strings(data?.contexts), usage('contexts'));
    mark('target_kinds', strings(data?.dataProfile?.target?.kind), usage('dataProfile.target'));
    mark('var_types', keys(data?.dataProfile?.features), usage('dataProfile.features'));
  }
  return uses;
}

export function groupOfTerm(at: string): VocabGroup | null {
  const group = at.split('.')[0];
  return VOCAB_GROUPS.find((item) => item === group) ?? null;
}
