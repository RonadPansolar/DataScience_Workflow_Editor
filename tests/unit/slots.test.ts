import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { VOCAB_GROUPS, vocabSchema, type RoadmapSlot } from '@dsl/schema/extension';
import { describe, expect, it } from 'vitest';
import { buildKbIndex } from '../../src/core/kb/kb-index.ts';
import { decideVersion, roadmapChanges } from '../../src/core/roadmap/changes.ts';
import { writeVocab } from '../../src/core/roadmap/extension.ts';
import { checkRoadmapRules } from '../../src/core/roadmap/rules.ts';
import { roadmapSchema } from '../../src/core/roadmap/schema.ts';
import { addSlot, coverageRows, familyChoices, moveSlot, recipesUsingSlot, removeSlot, SLOT_IDEAS, slotIdProblem, slotsOf, TEST_DESIGN_TASK, toggleMode, updateSlot } from '../../src/core/roadmap/slots.ts';
import { buildTaxonomy } from '../../src/core/roadmap/taxonomy.ts';
import { addTerm, deprecateProblem, deprecateTerm, keyProblem, restoreTerm, termUses, updateTerm, withdrawTerm } from '../../src/core/roadmap/vocab-edit.ts';
import { writeRoadmap } from '../../src/core/roadmap/write.ts';
import { BASE, BASE_TEXT, fixtureTexts } from '../helpers/roadmap-fixture.ts';

// 슬롯, 커버리지, 통제 어휘(정책안 7절, 9절, 15.11, 구축 6-2의 셋째).
const DIR = new URL('../../samples/extension/', import.meta.url).pathname;
const read = (name: string) => readFileSync(path.join(DIR, name), 'utf8');
const files = (dir: string, prefix: string) =>
  readdirSync(path.join(DIR, dir), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.mdx$/.test(name))
    .map((name) => ({ path: `${prefix}/${name}`, text: read(`${dir}/${name}`) }));
const METHODS = files('content/kb/methods', 'content/kb/methods');
const VOCAB = vocabSchema.parse(JSON.parse(read('base/vocab.json')));
const TASK = 'mo-build-model';
const slot = (JSON.parse(read('slots.json')) as Record<string, RoadmapSlot[]>)[TASK]![0]!;
const taxonomy = buildTaxonomy(buildKbIndex(METHODS), () => null);

const baseKb = buildKbIndex([...fixtureTexts(), ...files('base/templates', 'templates')]);
const kb = buildKbIndex([...fixtureTexts(), ...files('base/templates', 'templates'), ...METHODS]);
const base = { vocab: read('base/vocab.json'), recipes: [] };
const check = (file: typeof BASE, vocab = base.vocab) => checkRoadmapRules({ raw: JSON.parse(writeRoadmap(file, BASE)) as unknown, base: BASE, kb, extension: { base, baseKb, head: { vocab, recipes: [] } } });

describe('슬롯 고치기(7절)', () => {
  const one = addSlot(BASE, TASK, slot);

  it('더하고 지우면 파일이 바이트까지 처음과 같습니다', () => {
    expect(slotsOf(one, TASK)).toHaveLength(1);
    expect(roadmapSchema.safeParse(JSON.parse(writeRoadmap(one, BASE))).success).toBe(true);
    expect(writeRoadmap(removeSlot(one, TASK, slot.id), one)).toBe(BASE_TEXT);
    expect(slotsOf(BASE, TASK)).toHaveLength(0);
  });

  it('id는 겹치거나 모양이 틀리면 막고, 작업이 아닌 노드에는 두지 못합니다', () => {
    expect(() => addSlot(one, TASK, slot)).toThrow(/이미/);
    expect(slotIdProblem(BASE, TASK, 'Bad Id')).toMatch(/소문자/);
    expect(() => addSlot(BASE, 'phase-mo', slot)).toThrow(/작업/);
  });

  it('제목·설명만 바꾸면 판이 그대로이고, 나머지와 차례는 판을 올립니다', () => {
    const two = addSlot(one, TASK, { ...slot, id: 'tuning', title: '파라미터 탐색' });
    const version = (file: typeof BASE, from: typeof BASE) => decideVersion(from, roadmapChanges(from, file)) - from.version;
    expect(version(updateSlot(two, TASK, 'tuning', () => ({ title: '탐색', description: '방법을 고릅니다' })), two)).toBe(0);
    expect(version(updateSlot(two, TASK, 'tuning', () => ({ min: 0 })), two)).toBe(1);
    const moved = moveSlot(two, TASK, 'tuning', 0);
    expect(slotsOf(moved, TASK).map((item) => item.id)).toEqual(['tuning', 'algorithm']);
    expect(version(moved, two)).toBe(1);
  });

  it('기본값과 빈 값은 적지 않습니다', () => {
    const cleaned = slotsOf(updateSlot(one, TASK, 'algorithm', () => ({ min: 1, max: 1, consumes: [], description: undefined })), TASK)[0]!;
    expect(Object.keys(cleaned)).toEqual(['id', 'title', 'role', 'accepts', 'modes', 'produces']);
  });

  it('고르는 방식을 바꾸면 최대 개수도 S-4에 맞춥니다', () => {
    const edited = (patch: Partial<RoadmapSlot>) => check(updateSlot(one, TASK, 'algorithm', () => patch)).issues.filter((issue) => issue.rule === 'S-4');
    expect(edited(toggleMode(slot, 'variants', false))).toEqual([]);
    expect(edited(toggleMode({ ...slot, min: 3 }, 'variants', false))).toEqual([]);
    expect(toggleMode({ ...slot, modes: ['single'], max: undefined }, 'set', true)).toMatchObject({ modes: ['single', 'set'], max: 5 });
    expect(edited({ modes: ['single'] })).toHaveLength(1);
  });

  it('문제 목록이 슬롯과 어휘 값의 자리를 압니다(12.7)', () => {
    const wrong = check(updateSlot(one, TASK, 'algorithm', () => ({ accepts: ['fam-none'] })));
    expect(wrong.issues.find((issue) => issue.rule === 'S-2')).toMatchObject({ target: TASK, slot: 'algorithm' });
    const vocab = writeVocab({ ...VOCAB, roles: VOCAB.roles.map((value, i) => (i ? value : { ...value, deprecated: true, replaced_by: 'none' })) });
    expect(check(one, vocab).issues.find((issue) => issue.rule === 'K-5')).toMatchObject({ target: null, term: `roles.${VOCAB.roles[0]!.key}` });
  });

  it('레시피가 쓰는 슬롯을 찾습니다(S-6)', () => {
    const recipe = readdirSync(path.join(DIR, 'content/roadmap/recipes')).map((name) => ({ name, data: JSON.parse(read(`content/roadmap/recipes/${name}`)) as unknown }));
    expect(recipesUsingSlot(recipe, TASK, 'algorithm')).toHaveLength(1);
    expect(recipesUsingSlot([...recipe, { name: '깨진 것', data: null }], TASK, 'tuning')).toEqual([]);
  });

  it('첫 슬롯 안은 로드맵에 있는 작업과 어휘에 있는 역할만 씁니다', () => {
    for (const idea of SLOT_IDEAS) {
      expect(BASE.nodes.some((node) => node.type === 'task' && node.id === idea.task), idea.task).toBe(true);
      expect(VOCAB.roles.some((role) => role.key === idea.role), idea.role).toBe(true);
      expect(slotIdProblem(BASE, idea.task, idea.id)).toBeNull();
      if (idea.task === TEST_DESIGN_TASK) expect(idea.mode).toBe('single');
    }
  });
});

describe('받는 방법군과 커버리지(7.3, 15.11)', () => {
  it('역할이 다른 방법이 든 방법군은 고를 수 없습니다(S-3)', () => {
    const model = familyChoices(taxonomy, 'model');
    expect(model.find((choice) => choice.node.id === 'fam-supervised')).toMatchObject({ problem: null });
    expect(model.find((choice) => choice.node.id === 'fam-supervised')!.methods).toBeGreaterThan(0);
    expect(familyChoices(taxonomy, 'metric').find((choice) => choice.node.id === 'fam-supervised')!.problem).toMatch(/S-3/);
  });

  it('작업마다 한 줄이고, 슬롯은 공개·작성 중·실행 가능한 방법을 셉니다', () => {
    const file = addSlot(BASE, TASK, slot);
    const { catalog } = check(file);
    const rows = coverageRows(file, catalog!, taxonomy, () => 0);
    expect(rows).toHaveLength(BASE.nodes.filter((node) => node.type === 'task').length);
    const row = rows.find((item) => item.slot)!;
    const found = catalog!.slots[0]!;
    expect(row).toMatchObject({ task: TASK, published: found.published.length, drafts: found.drafts.length });
    expect(row.published + row.drafts).toBeGreaterThan(0);
    expect(row.runnable).toBeLessThanOrEqual(row.published);
    expect(rows.filter((item) => item.state === 'empty')).toHaveLength(rows.length - 1);
  });
});

describe('통제 어휘 고치기(9절)', () => {
  it('더하고 거두면 파일이 처음과 같고, main에 있던 값은 지우지 못합니다(K-2)', () => {
    const added = addTerm(VOCAB, 'contexts', { key: 'edge-device', label: '작은 기기', description: '메모리가 적은 기기에서 돌립니다' });
    expect(added.contexts.at(-1)).toEqual({ key: 'edge-device', label: '작은 기기', description: '메모리가 적은 기기에서 돌립니다' });
    expect(writeVocab(withdrawTerm(added, VOCAB, 'contexts', 'edge-device'))).toBe(base.vocab);
    expect(() => withdrawTerm(added, VOCAB, 'contexts', VOCAB.contexts[0]!.key)).toThrow(/폐기/);
    expect(keyProblem(added, 'contexts', 'edge-device')).toMatch(/이미/);
  });

  it('폐기는 같은 묶음의 쓰는 값으로만 이어지고(K-5), 풀면 처음과 같습니다', () => {
    const [a, b, c] = VOCAB.problems.map((value) => value.key) as [string, string, string];
    const gone = deprecateTerm(VOCAB, 'problems', a, b);
    expect(gone.problems[0]).toMatchObject({ deprecated: true, replaced_by: b });
    expect(deprecateProblem(gone, 'problems', c, a)).toMatch(/폐기된/);
    expect(deprecateProblem(gone, 'problems', b, null)).toMatch(new RegExp(a));
    expect(deprecateProblem(VOCAB, 'problems', a, a)).toMatch(/고르세요/);
    expect(writeVocab(restoreTerm(gone, 'problems', a))).toBe(base.vocab);
    expect(check(BASE, writeVocab(gone)).issues.some((issue) => issue.rule === 'K-5' || issue.rule === 'K-2')).toBe(false);
  });

  it('이름과 설명을 고쳐도 key는 그대로입니다', () => {
    const key = VOCAB.roles[0]!.key;
    expect(updateTerm(VOCAB, 'roles', key, { label: '새 이름', description: '새 설명' }).roles[0]).toMatchObject({ key, label: '새 이름', description: '새 설명' });
  });

  it('쓰는 곳은 저장소 검사가 아는 자리와 같습니다', () => {
    const file = addSlot(BASE, TASK, slot);
    const uses = termUses(taxonomy, file, []);
    expect(uses.get('roles.model')!.map((item) => item.kind)).toContain('slot');
    expect(uses.get('artifacts.dataset')).toEqual([{ kind: 'slot', id: `${TASK}.algorithm`, title: '학습 알고리즘', at: 'consumes' }]);
    // 쓰는 값을 모두 폐기하면, 폐기된 값을 알리는 문제(K-3·K-4)의 수가 센 자리의 수보다 적지 않아야 합니다.
    for (const group of VOCAB_GROUPS) {
      for (const { key } of VOCAB[group]) {
        const vocab = writeVocab({ ...VOCAB, [group]: VOCAB[group].map((value) => (value.key === key ? { ...value, deprecated: true } : value)) });
        const issues = check(file, vocab).issues.filter((issue) => (issue.rule === 'K-3' || issue.rule === 'K-4') && issue.message.includes(`"${key}"`));
        expect(issues.length > 0, `${group}.${key}`).toBe((uses.get(`${group}.${key}`) ?? []).length > 0);
      }
    }
  });
});
