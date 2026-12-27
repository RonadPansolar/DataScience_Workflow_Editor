import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { recipeSchema, vocabSchema } from '@dsl/schema/extension';
import { describe, expect, it } from 'vitest';
import { buildConvertLibrary, contextFor, kindForPath } from '../../src/core/convert/context.ts';
import { convertPage } from '../../src/core/convert/convert.ts';
import { reversePage } from '../../src/core/convert/reverse.ts';
import type { Draft } from '../../src/core/edit/types.ts';
import { buildKbIndex } from '../../src/core/kb/kb-index.ts';
import { propertyFields } from '../../src/core/kb/page-schema.ts';
import { summarizeKb } from '../../src/core/kb/summary.ts';
import { changelogLine, roadmapChanges } from '../../src/core/roadmap/changes.ts';
import { acceptsExtension, checkExtensionRules, extensionChangeLine, methodBody, overlayExtensionFiles, writeRecipe, writeVocab, type ExtensionFiles } from '../../src/core/roadmap/extension.ts';
import { appendExtensionRow, extensionEntry } from '../../src/core/roadmap/files.ts';
import { prepareRoadmapExport } from '../../src/core/roadmap/prepare.ts';
import { checkMethodPages, checkRoadmapRules } from '../../src/core/roadmap/rules.ts';
import { roadmapSchema, type RoadmapFile } from '../../src/core/roadmap/schema.ts';
import { writeRoadmap } from '../../src/core/roadmap/write.ts';
import { BASE, BASE_CHANGELOG, BASE_TEXT, fixtureTexts } from '../helpers/roadmap-fixture.ts';

// 로드맵 확장(정책안 7~10절, 12.5, 구축 6-2). samples/extension은 라이브러리의 시험 자료(견본 방법 3개)와 템플릿·어휘의 사본입니다.
const DIR = new URL('../../samples/extension/', import.meta.url).pathname;
const sample = (name: string) => readFileSync(path.join(DIR, name), 'utf8');
const VOCAB = sample('base/vocab.json');
const RECIPE_PATH = 'content/roadmap/recipes/recipe-churn-baseline.json';
const METHODS = readdirSync(path.join(DIR, 'content/kb/methods'), { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.mdx'))
  .map((name) => ({ path: `content/kb/methods/${name}`, text: sample(`content/kb/methods/${name}`) }));
const KNN = METHODS.find((page) => page.path.endsWith('knn-classifier.mdx'))!;
const GUIDE = { path: 'content/kb/guides/guide-customer-churn-eda.mdx', text: '---\nid: guide-customer-churn-eda\ntitle: 고객 이탈\ntype: guide\nstatus: published\n---\n\n본문\n' };
const TEMPLATES = ['method', 'family'].map((name) => ({ path: `templates/${name}.mdx`, text: sample(`base/templates/${name}.mdx`) }));

const baseTexts = [...fixtureTexts(), GUIDE, ...TEMPLATES];
const baseKb = buildKbIndex(baseTexts);
const kbWith = (pages: { path: string; text: string }[]) => buildKbIndex([...baseTexts, ...pages]);
const main: ExtensionFiles = { vocab: VOCAB, recipes: [] };
const slots = JSON.parse(sample('slots.json')) as Record<string, Record<string, unknown>[]>;
const withSlots = (change: (slot: Record<string, unknown>) => Record<string, unknown> = (slot) => slot): RoadmapFile =>
  roadmapSchema.parse({ ...BASE, nodes: BASE.nodes.map((node) => (slots[node.id] ? { ...node, slots: slots[node.id]!.map(change) } : node)) });
const recipe = (version = BASE.version) => {
  const data = JSON.parse(sample(RECIPE_PATH)) as { basedOn: Record<string, unknown> };
  return writeRecipe({ ...data, basedOn: { ...data.basedOn, roadmapVersion: version } });
};
const run = (input: { roadmap?: RoadmapFile; pages?: { path: string; text: string }[]; head?: ExtensionFiles; base?: ExtensionFiles }) =>
  checkExtensionRules({ roadmap: input.roadmap ?? withSlots(), baseRoadmap: BASE, kb: kbWith(input.pages ?? METHODS), baseKb, base: input.base ?? main, head: input.head ?? main });
const rulesOf = (result: ReturnType<typeof run>, level = 'error') => result.issues.filter((issue) => issue.level === level).map((issue) => issue.rule);

describe('확장 검사(12.5): 저장소 검사와 같은 부품', () => {
  it('견본 방법 3개, 슬롯 1개, 레시피 1개가 오류 없이 통과하고 카탈로그가 나옵니다', () => {
    const result = run({ head: { vocab: VOCAB, recipes: [{ path: RECIPE_PATH, text: recipe() }] } });
    expect(result.issues.filter((issue) => issue.level === 'error')).toEqual([]);
    expect(result.catalog.methods).toHaveLength(3);
    expect(result.catalog.families).toHaveLength(5);
    expect(result.catalog.slots[0]).toMatchObject({ id: 'mo-build-model.algorithm', drafts: ['random-forest-classifier'] });
    expect(result.catalog.slots[0]!.published).toHaveLength(2);
  });

  it('슬롯 문제는 그 작업 노드를 가리킵니다(S-2, S-3)', () => {
    const bad = run({ roadmap: withSlots((slot) => ({ ...slot, accepts: ['fam-none'], role: 'metric' })) });
    expect(bad.issues.find((issue) => issue.rule === 'S-2')).toMatchObject({ level: 'error', target: 'mo-build-model' });
    expect(rulesOf(run({ roadmap: withSlots((slot) => ({ ...slot, role: 'metric' })) }))).toContain('S-3');
  });

  it('방법 속성의 모양과 어휘(M-2), 공개 기준(M-6), 방법군 폴더(M-3)', () => {
    const swap = (from: string, to: string) => METHODS.map((page) => (page === KNN ? { ...page, text: page.text.replace(from, to) } : page));
    expect(rulesOf(run({ pages: swap('problem: classification', 'problem: guessing') }))).toContain('M-2');
    expect(run({ pages: swap('range: [1, null]', 'range: [9, null]') }).issues.find((issue) => issue.rule === 'M-2')?.message).toMatch(/범위/);
    expect(rulesOf(run({ pages: swap('## 흔한 실수', '## 다른 이름') }))).toContain('M-6');
    expect(rulesOf(run({ pages: METHODS.filter((page) => !page.path.endsWith('classification/index.mdx')) }))).toContain('M-3');
  });

  it('main과 견주는 규칙: 어휘를 지우면 K-2, 읽지 못하는 JSON은 K-1 하나', () => {
    const vocab = vocabSchema.parse(JSON.parse(VOCAB));
    const less = writeVocab({ ...vocab, contexts: vocab.contexts.slice(1) });
    expect(rulesOf(run({ head: { vocab: less, recipes: [] } }))).toContain('K-2');
    expect(run({ pages: [], roadmap: BASE, head: { vocab: '{', recipes: [] } }).issues.filter((issue) => /JSON/.test(issue.message))).toHaveLength(1);
  });

  it('본문에서 절, 인용 블록, 노트북 셀을 셉니다(주석과 코드 안은 뺌)', () => {
    const body = methodBody('## 한눈에 보기\n\n{/* ## 가짜 */}\n\n<Block id="summary">\n\n</Block>\n\n## 코드\n\n```md\n## 코드 안\n```\n<NotebookCell notebook="a.ipynb#x" />\n<Block id="interpret">\n미탐 비용이 큼\n</Block>\n');
    expect(body.sections).toEqual([{ title: '한눈에 보기', empty: true }, { title: '코드', empty: false }]);
    expect(body).toMatchObject({ blocks: ['summary', 'interpret'], interpretText: '미탐 비용이 큼', notebookCells: 1, collectionView: false });
  });
});

describe('H-5(L6-13): 불러온 main이 확장을 받는지', () => {
  const extension = { base: main, baseKb, head: main };
  it('어휘와 두 템플릿이 모두 있으면 받습니다', () => {
    expect(acceptsExtension(main, baseKb)).toBe(true);
    expect(acceptsExtension({ vocab: null, recipes: [] }, baseKb)).toBe(false);
    expect(acceptsExtension(main, buildKbIndex(fixtureTexts()))).toBe(false);
  });
  it('받으면 슬롯을 S 규칙으로 보고, 받지 않으면 H-5로 막습니다', () => {
    const rules = (value: typeof extension) => checkRoadmapRules({ raw: withSlots(), base: BASE, kb: kbWith(METHODS), extension: value }).issues.filter((issue) => issue.level === 'error').map((issue) => issue.rule);
    expect(rules(extension)).toEqual([]);
    const old = { base: { vocab: null, recipes: [] }, baseKb: buildKbIndex(fixtureTexts()), head: { vocab: VOCAB, recipes: [] } };
    expect(new Set(rules(old))).toEqual(new Set(['H-5']));
  });
  it('방법 페이지만 고친 묶음도 같은 검사를 거칩니다', () => {
    const broken = [{ ...KNN, text: KNN.text.replace('role: model', 'role: nothing') }];
    expect(checkMethodPages({ extension, roadmap: BASE, kb: kbWith(broken) }).map((issue) => issue.rule)).toEqual(expect.arrayContaining(['M-2', 'M-3']));
    expect(checkMethodPages({ extension: { ...extension, base: { vocab: null, recipes: [] } }, roadmap: BASE, kb: kbWith([KNN]) }).map((issue) => issue.rule)).toContain('H-5');
  });
});

describe('쓰기 규칙(21.2)', () => {
  it('슬롯은 7.1의 차례로 펼치고, 배열은 쉼표 뒤에 공백을 둡니다', () => {
    const shuffled = withSlots((slot) => Object.fromEntries(Object.entries(slot).reverse()));
    const text = writeRoadmap(shuffled, BASE);
    expect(text).toContain('          "accepts": ["fam-supervised"],\n          "modes": ["single", "variants"],\n          "min": 1,\n          "max": 5,\n          "consumes": ["dataset", "split"],');
    expect(roadmapSchema.parse(JSON.parse(text))).toEqual(withSlots());
    const bent = { ...BASE, edges: BASE.edges.map((edge) => (edge.id === 'p-bu-du' ? { ...edge, bends: [10, -40, 20] } : edge)) } as RoadmapFile;
    expect(writeRoadmap(bent, BASE)).toContain('"bends": [10, -40, 20] }');
    expect(writeRoadmap(BASE)).toBe(BASE_TEXT);
  });
  it('어휘 파일은 읽어서 그대로 쓰면 바이트까지 같습니다', () => {
    expect(writeVocab(vocabSchema.parse(JSON.parse(VOCAB)))).toBe(VOCAB);
  });
  it('슬롯의 제목·설명만 바뀌면 판을 올리지 않습니다(11.1)', () => {
    const bumps = (to: RoadmapFile) => roadmapChanges(withSlots(), to).map((change) => change.bumps);
    expect(bumps(withSlots((slot) => ({ ...slot, title: '새 이름' })))).toEqual([false]);
    expect(bumps(withSlots((slot) => ({ ...slot, max: 3 })))).toEqual([true]);
    const added = roadmapChanges(BASE, withSlots());
    expect(added.map((change) => change.bumps)).toEqual([true]);
    expect(changelogLine(BASE, withSlots(), added)).toBe('슬롯 mo-build-model.algorithm 추가');
  });
});

describe('내보내기 준비: 레시피의 판과 CHANGELOG 두 번째 표(10.1, 11.2)', () => {
  const draft = (file: string, source: string): Draft => ({ key: `b|${file}`, bundleId: 'b', path: file, source, baseSha256: 'x', isNew: false, updatedAt: '2026-12-25T00:00:00Z', kind: 'text' });
  const prepare = (drafts: Draft[], base: ExtensionFiles) => {
    const head = overlayExtensionFiles(base, drafts.map((item) => ({ path: item.path, source: item.source, deleted: false })));
    return prepareRoadmapExport({
      drafts, baseRoadmap: BASE_TEXT, baseChangelog: BASE_CHANGELOG, baseChangelogSha256: 'c', kb: kbWith(METHODS), today: '2026-12-26', summary: 'add-slot', converter: null, openPullRequests: [],
      extension: { base, baseKb: kbWith(METHODS), head }, baseSha256: () => 'r',
    });
  };
  it('판이 오르면 main의 레시피도 새 판으로 고쳐 같은 묶음에 담습니다', () => {
    const base = { vocab: VOCAB, recipes: [{ path: RECIPE_PATH, text: recipe() }] };
    const prepared = prepare([draft('content/roadmap/crisp-dm.json', writeRoadmap(withSlots(), BASE))], base);
    expect(prepared.issues.filter((issue) => issue.level === 'error')).toEqual([]);
    expect(prepared.to).toBe(BASE.version + 1);
    const written = prepared.drafts.find((item) => item.path === RECIPE_PATH)!;
    expect(recipeSchema.parse(JSON.parse(written.source)).basedOn.roadmapVersion).toBe(prepared.to);
    expect(written.baseSha256).toBe('r');
    expect(prepared.extensionChangelog).toBeNull();
  });
  it('어휘만 더하면 판은 그대로이고 "어휘·레시피 변경" 표에만 적습니다', () => {
    const vocab = vocabSchema.parse(JSON.parse(VOCAB));
    const next = writeVocab({ ...vocab, contexts: [...vocab.contexts, { key: 'long-horizon', label: '긴 예측 구간', description: '먼 앞날을 예측합니다' }] });
    const prepared = prepare([draft('content/roadmap/vocab.json', next)], main);
    expect([prepared.from, prepared.to, prepared.changelog]).toEqual([1, 1, null]);
    expect(prepared.extensionChangelog).toBe('비즈니스 맥락 long-horizon 추가');
    const log = prepared.drafts.find((item) => item.path === 'content/roadmap/CHANGELOG.md')!.source;
    expect(log.startsWith(BASE_CHANGELOG.trimEnd())).toBe(true);
    expect(log.endsWith('## 어휘·레시피 변경\n\n| 날짜 | 바뀐 점 |\n| --- | --- |\n| 2026-12-26 | 비즈니스 맥락 long-horizon 추가 |\n')).toBe(true);
    expect(appendExtensionRow(log, '2026-12-27', '레시피 a 추가').trimEnd().split('\n').slice(-2)).toEqual(['| 2026-12-26 | 비즈니스 맥락 long-horizon 추가 |', '| 2026-12-27 | 레시피 a 추가 |']);
    // 초안이 main보다 더 적은 줄만 이 묶음의 글로 읽습니다(21-5).
    expect(extensionEntry(log, log)).toBeNull();
    expect(extensionEntry(appendExtensionRow(log, '2026-12-27', '값 a|b 추가'), log)).toBe('값 a|b 추가');
    expect(prepared.commit).toContain('update vocab.json');
  });
  it('폐기는 따로 적습니다', () => {
    const vocab = vocabSchema.parse(JSON.parse(VOCAB));
    const next = writeVocab({ ...vocab, contexts: vocab.contexts.map((value, i) => (i === 0 ? { ...value, deprecated: true as const } : value)) });
    expect(extensionChangeLine(main, { vocab: next, recipes: [{ path: RECIPE_PATH, text: recipe() }] })).toBe(`비즈니스 맥락 ${vocab.contexts[0]!.key} 폐기, 레시피 recipe-churn-baseline 추가`);
  });
});

describe('방법·방법군 페이지(데이터베이스 편집기)', () => {
  it('폴더에서 유형을 정합니다', () => {
    expect(kindForPath('content/kb/methods/index.mdx')).toBe('hub');
    expect(kindForPath('content/kb/methods/a/index.mdx')).toBe('family');
    expect(kindForPath(KNN.path)).toBe('method');
  });
  it('여러 층의 구조 속성을 잃지 않고 왕복합니다', () => {
    const bytes = new Map(TEMPLATES.map((item) => [item.path, new TextEncoder().encode(item.text)]));
    const kb = kbWith(METHODS);
    const library = buildConvertLibrary({ kb, read: (file) => bytes.get(file), paths: [...METHODS.map((page) => page.path), 'notebooks/sklearn/knn-classifier.ipynb'] });
    for (const page of METHODS) {
      const ctx = contextFor(library, page.path, { today: '2026-12-25' });
      const once = convertPage(reversePage(page.text, { fileId: ctx.fileId, index: library.index }).source, ctx);
      expect(once.diagnostics.filter((item) => item.level === 'error' && item.rule.startsWith('P-')), page.path).toEqual([]);
      const before = buildKbIndex([page]).pages[0]!.data;
      expect(buildKbIndex([{ path: page.path, text: once.output }]).pages[0]!.data, page.path).toEqual(before);
      const twice = convertPage(reversePage(once.output, { fileId: ctx.fileId, index: library.index }).source, ctx);
      expect(twice.output).toBe(once.output);
    }
    // 빈 목록은 "없음"이라는 뜻이라 지우지 않습니다(P-3, M-6). 랜덤 포레스트처럼 필요한 조건이 없는 방법
    const none = KNN.text.replace('requires: [no-missing, scaled]', 'requires: []');
    const at = contextFor(library, KNN.path, { today: '2026-12-25' });
    expect(convertPage(reversePage(none, { fileId: at.fileId, index: library.index }).source, at).output).toContain('\nrequires: []\n');
    const ctx = contextFor(library, KNN.path, { today: '2026-12-25' });
    const output = convertPage(reversePage(KNN.text, { fileId: ctx.fileId, index: library.index }).source, ctx).output;
    expect(output).toContain('  with_prep:\n    nominal: fam-encoding\n');
    expect(output).toContain('    range: [1, null]\n    advice:\n      small-data: { value: 3, reason: ');
  });
  it('구조 속성은 읽기 전용으로 보이고, 구조 요약은 방법이 있을 때만 셉니다', () => {
    const fields = new Map(propertyFields('method').map((field) => [field.key, field]));
    expect(fields.get('params')?.locked).toMatch(/로드맵 편집기/);
    expect(fields.get('title')?.locked).toBeUndefined();
    expect(summarizeKb(baseKb).collections.map((item) => item.type)).not.toContain('method');
    expect(summarizeKb(kbWith(METHODS)).collections.find((item) => item.type === 'method')?.total).toBe(3);
  });
});

describe('N-9의 예외(L6-17)', () => {
  it('단계의 되돌아가기가 "아니오"를 대신하면 오류가 아니라 알림입니다', () => {
    const levels = (file: RoadmapFile) => checkRoadmapRules({ raw: file, base: file, kb: baseKb }).issues.filter((issue) => issue.rule === 'N-9').map((issue) => issue.level);
    const one = { ...BASE, edges: BASE.edges.filter((edge) => edge.id !== 'b-model-no') };
    expect(levels(one)).toEqual(['notice']);
    expect(levels({ ...one, edges: one.edges.filter((edge) => edge.id !== 'f-mo-dp') })).toEqual(['error']);
    expect(levels(BASE)).toEqual([]);
  });
});

describe('도움말(20.4, 20.7)', () => {
  it('확장 규칙 S·M·K·Q 34개마다 설명 글이 있습니다', () => {
    const help = readFileSync(new URL('../../help/roadmap/02-rules.md', import.meta.url), 'utf8');
    const count = { S: 7, M: 10, K: 5, Q: 12 };
    const missing = Object.entries(count).flatMap(([prefix, n]) => Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`)).filter((rule) => !help.includes(`### ${rule}\n`));
    expect(missing).toEqual([]);
  });
});
