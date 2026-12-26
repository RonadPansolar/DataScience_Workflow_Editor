import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { methodFields, vocabSchema } from '@dsl/schema/extension';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getSourceFiles } from '../../src/app/convert-library.ts';
import { renamePage } from '../../src/app/page-actions.ts';
import { appStore } from '../../src/app/store.ts';
import { createFamily, createMethod, deleteNode, isNewPage, nodeUse, readTaxonomy, relocateNode, reorderNode, restoreState, saveStructure, saveVocab, type TaxonomyResult } from '../../src/app/taxonomy-actions.ts';
import type { Workspace } from '../../src/app/workspace.ts';
import { decodeUtf8, utf8 } from '../../src/core/bytes.ts';
import { buildOverlay } from '../../src/core/edit/overlay.ts';
import { draftKind } from '../../src/core/edit/types.ts';
import { buildKbIndex } from '../../src/core/kb/kb-index.ts';
import { publishGapsOf, templateLeftovers } from '../../src/core/roadmap/extension.ts';
import { roadmapSchema } from '../../src/core/roadmap/schema.ts';
import {
  addMethodsMenu,
  buildTaxonomy,
  deleteProblem,
  EXAMPLE_PROFILES,
  fieldsForRole,
  menuNames,
  METHOD_FIELDS,
  methodPlaceProblem,
  moveProblem,
  newMethodStructure,
  publishChecklist,
  renameProblem,
  writeMenu,
  type Taxonomy,
  type TaxonomyNode,
} from '../../src/core/roadmap/taxonomy.ts';
import { fromText, parseValue, showValue } from '../../src/editors/roadmap/MethodForm.tsx';
import { addTerm } from '../../src/core/roadmap/vocab-edit.ts';
import { BASE, BASE_CHANGELOG, BASE_TEXT, fixtureTexts } from '../helpers/roadmap-fixture.ts';
import { buildGitHubZip } from '../helpers/zip-builder.ts';

// 분류 체계(정책안 8.5~8.7, 15.11, 구축 6-2의 둘째): 나무 읽기, 할 수 없는 까닭, 저장과 되돌리기.
const DIR = new URL('../../samples/extension/', import.meta.url).pathname;
const sample = (name: string) => readFileSync(path.join(DIR, name), 'utf8');
const VOCAB = vocabSchema.parse(JSON.parse(sample('base/vocab.json')));
const METHODS = readdirSync(path.join(DIR, 'content/kb/methods'), { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.mdx'))
  .map((name) => ({ path: `content/kb/methods/${name}`, text: sample(`content/kb/methods/${name}`) }));
const slots = JSON.parse(sample('slots.json')) as Record<string, Record<string, unknown>[]>;
const WITH_SLOTS = roadmapSchema.parse({ ...BASE, nodes: BASE.nodes.map((node) => (slots[node.id] ? { ...node, slots: slots[node.id] } : node)) });
const KB_MENU_TEXT = `${JSON.stringify({ title: '지식 베이스', pages: ['index', 'steps', 'theory', 'code', '...'] }, null, 2)}\n`;
const get = (taxonomy: Taxonomy, id: string): TaxonomyNode => taxonomy.byId.get(id)!;

describe('나무 읽기와 규칙', () => {
  const taxonomy = buildTaxonomy(buildKbIndex(METHODS), (folder) => (folder.endsWith('/classification') ? '{ "pages": ["random-forest-classifier", "knn-classifier", "..."] }' : null));

  it('폴더가 층, 방법군은 order, 방법은 meta.json이 차례를 정합니다', () => {
    expect(taxonomy.byId.size).toBe(8);
    const classification = get(taxonomy, 'fam-classification');
    expect(classification).toMatchObject({ kind: 'family', depth: 2 });
    expect(classification.children.map((node) => node.id)).toEqual(['random-forest-classifier', 'knn-classifier', 'logistic-regression']);
    expect(taxonomy.roots.map((node) => node.page.order)).toEqual([...taxonomy.roots.map((node) => node.page.order)].sort());
  });

  it('메뉴 파일은 pages만 바꾸고, 지식 베이스 메뉴에는 이론 다음에 methods를 넣습니다', () => {
    expect(writeMenu(null, ['b', 'a'])).toBe('{\n  "pages": [\n    "b",\n    "a",\n    "..."\n  ]\n}\n');
    expect(JSON.parse(writeMenu('{ "title": "가", "pages": ["x"] }', [])!)).toEqual({ title: '가', pages: ['...'] });
    expect(writeMenu('{ "pages": ["x"] }', [])).toBeNull();
    expect(menuNames(addMethodsMenu(KB_MENU_TEXT))).toEqual(['index', 'steps', 'theory', 'methods', 'code']);
    expect(addMethodsMenu(addMethodsMenu(KB_MENU_TEXT))).toBe(addMethodsMenu(KB_MENU_TEXT));
  });

  it('슬롯의 역할과 다른 방법은 두지 못하고(S-3), 방법군을 자기 아래로 옮기지 못합니다', () => {
    expect(methodPlaceProblem(taxonomy, WITH_SLOTS, 'fam-classification', 'metric')).toMatch(/S-3/);
    expect(methodPlaceProblem(taxonomy, WITH_SLOTS, 'fam-classification', 'model')).toBeNull();
    expect(methodPlaceProblem(taxonomy, null, null, 'model')).toMatch(/방법군 안에/);
    expect(moveProblem(taxonomy, null, get(taxonomy, 'fam-supervised'), 'fam-classification')).toMatch(/아래로/);
    expect(moveProblem(taxonomy, null, get(taxonomy, 'knn-classifier'), 'fam-classification')).toMatch(/이미/);
    expect(moveProblem(taxonomy, null, get(taxonomy, 'knn-classifier'), 'fam-encoding')).toBeNull();
  });

  it('지우기는 빈 방법군만, 방법은 폐기한 뒤에만. 가리키는 곳이 있으면 막습니다', () => {
    const none = { references: 0, recipes: [] };
    expect(deleteProblem(taxonomy, null, get(taxonomy, 'fam-classification'), none, true)).toMatch(/비어 있는/);
    expect(deleteProblem(taxonomy, null, get(taxonomy, 'fam-encoding'), none, true)).toMatch(/전처리/);
    expect(deleteProblem(taxonomy, null, get(taxonomy, 'knn-classifier'), none, false)).toMatch(/폐기를 먼저/);
    expect(deleteProblem(taxonomy, null, get(taxonomy, 'knn-classifier'), none, true)).toBeNull();
    expect(deleteProblem(taxonomy, null, get(taxonomy, 'knn-classifier'), { references: 0, recipes: ['기준'] }, true)).toMatch(/M-5/);
    expect(deleteProblem(taxonomy, null, get(taxonomy, 'knn-classifier'), { references: 2, recipes: [] }, true)).toMatch(/2곳/);
    expect(renameProblem(taxonomy, null, get(taxonomy, 'knn-classifier'), false)).toMatch(/8\.1/);
  });

  it('역할이 쓰는 속성은 스키마의 속성을 빠짐없이 나누고, 새 방법에는 템플릿의 예시 값이 남지 않습니다', () => {
    expect(METHOD_FIELDS).toEqual(Object.keys(methodFields));
    for (const role of VOCAB.roles) expect(Object.keys(fieldsForRole(role.key)).sort()).toEqual([...METHOD_FIELDS].sort());
    expect(Object.entries(newMethodStructure('model', 'regression')).filter(([, value]) => value !== undefined)).toEqual([['role', 'model'], ['problem', 'regression']]);
    expect(newMethodStructure('transform', 'regression').problem).toBeUndefined();
  });

  it('공개 기준 점검표는 저장소 검사의 빠진 것을 모두 어느 항목에 넣습니다', () => {
    const kb = buildKbIndex([{ path: 'content/kb/methods/a/x-y.mdx', text: '---\nid: x-y\ntitle: 가\ntype: method\nrole: model\nimpl: { python: a.b }\nparams: [{ name: k, type: int }]\n---\n\n본문\n' }]);
    const gaps = publishGapsOf(kb.pages[0]!, VOCAB);
    const checks = publishChecklist(gaps);
    expect(checks.map((item) => item.label)).not.toContain('그 밖');
    expect(checks.every((item) => item.gaps.length > 0)).toBe(true);
    expect(checks.flatMap((item) => item.gaps)).toHaveLength(gaps.length);
    const knn = get(taxonomy, 'logistic-regression').page;
    expect(publishChecklist(publishGapsOf(knn, VOCAB)).flatMap((item) => item.gaps)).toEqual([]);
  });

  it('새 방법의 본문은 템플릿 안내 글뿐이라 채운 것으로 세지 않습니다', () => {
    const template = buildKbIndex([{ path: 'templates/method.mdx', text: sample('base/templates/method.mdx') }]);
    const fresh = template.pages[0]!;
    expect(templateLeftovers(fresh.body, fresh.body)).toHaveLength(6);
    expect(publishGapsOf(fresh, VOCAB, template).filter((gap) => gap.includes('템플릿'))).toHaveLength(6);
    expect(templateLeftovers(get(taxonomy, 'logistic-regression').page.body, fresh.body)).toEqual([]);
  });

  it('예시 데이터는 어휘에 있는 값만 씁니다', () => {
    for (const profile of EXAMPLE_PROFILES) {
      expect(VOCAB.target_kinds.map((value) => value.key)).toContain(profile.target.kind);
      for (const type of Object.keys(profile.features)) expect(VOCAB.var_types.map((value) => value.key)).toContain(type);
    }
  });

  it('파라미터 창의 글자를 값으로: null·숫자·참거짓·따옴표', () => {
    expect(['null', '1.5', 'true', '"5"', 'l2', ' '].map(parseValue)).toEqual([null, 1.5, true, '5', 'l2', undefined]);
    for (const value of [null, 1.5, false, '5', 'null', 'l2']) expect(parseValue(showValue(value))).toBe(value);
    const text = { name: 'C', label: '', type: 'float' as const, default: '1.0', min: '0', max: '', options: '', advice: [{ context: 'imbalanced', value: '', reason: '까닭' }] };
    expect(fromText(text)).toEqual({ name: 'C', type: 'float', default: 1, range: [0, null], advice: { imbalanced: { reason: '까닭' } } });
    expect(fromText({ ...text, type: 'enum', default: 'null', options: 'null, balanced', advice: [] })).toEqual({ name: 'C', type: 'enum', default: null, options: [null, 'balanced'] });
  });
});

/* ---------------- 저장: 실제 편집 묶음(IndexedDB) 위에서 ---------------- */

const LINKER = 'content/kb/theory/statistics/data-types.mdx';
const CARDS = 'content/kb/theory/statistics/cards-page.mdx';

async function open(withMethods: boolean): Promise<string> {
  const files = new Map<string, Uint8Array>([
    ['content/roadmap/crisp-dm.json', utf8(BASE_TEXT)],
    ['content/roadmap/CHANGELOG.md', utf8(BASE_CHANGELOG)],
    ['content/roadmap/vocab.json', utf8(sample('base/vocab.json'))],
    ['content/tags.json', utf8('{ "groups": [] }\n')],
    ['content/kb/meta.json', utf8(KB_MENU_TEXT)],
    ['templates/method.mdx', utf8(sample('base/templates/method.mdx'))],
    ['templates/family.mdx', utf8(sample('base/templates/family.mdx'))],
    [LINKER, utf8('---\nid: data-types\ntitle: 데이터 유형\ntype: theory\ndescription: 측정 수준입니다\nstatus: published\ndomain: statistics\ncreated: 2026-12-01\n---\n\n[[knn-classifier]]와 [이웃](/kb/methods/machine-learning/supervised/classification/knn-classifier)을 봅니다.\n')],
    ['content/kb/theory/preprocessing/missing-values.mdx', utf8('---\nid: missing-values\ntitle: 결측치\ntype: theory\ndescription: 빈 값입니다\nstatus: published\ndomain: preprocessing\ncreated: 2026-12-01\n---\n\n본문\n')],
    [CARDS, utf8('---\nid: cards-page\ntitle: 카드\ntype: theory\ndescription: 카드입니다\nstatus: published\ndomain: statistics\ncreated: 2026-12-01\n---\n\n[결측](/kb/theory/preprocessing/missing-values)을 봅니다.\n\n<Cards>\n  <Card title="결측치" href="/kb/theory/preprocessing/missing-values">빈 값</Card>\n</Cards>\n')],
    ...fixtureTexts().map((page) => [page.path, utf8(page.text)] as const),
    ...(withMethods ? METHODS.map((page) => [page.path, utf8(page.text)] as const) : []),
  ]);
  if (withMethods) {
    files.set('content/kb/methods/machine-learning/supervised/classification/meta.json', utf8(writeMenu(null, ['knn-classifier', 'logistic-regression', 'random-forest-classifier'])!));
    files.set('content/kb/methods/machine-learning/supervised/classification/_assets/knn-classifier/knn-classifier--map.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]));
  }
  const commit = (withMethods ? 'a' : 'b').repeat(40);
  await appStore.loadFromZip(new File([buildGitHubZip(files, { commit })], 'DataScience_Workflow_Library-main.zip'));
  // 앞 시험의 묶음이 남긴 초안이 같은 파일을 잠그지 않게 지웁니다(정책 12.1).
  for (const old of appStore.getState().bundles) await appStore.discardBundle(old.id);
  expect(appStore.getState().sources.find((item) => item.id === appStore.getState().activeId)?.commit).toBe(commit);
  return (await appStore.createEditBundle('방법', 'methods'))!.id;
}

async function now(bundleId: string): Promise<Workspace> {
  const bundle = appStore.getState().bundles.find((item) => item.id === bundleId)!;
  const source = appStore.getState().sources.find((item) => item.id === bundle.sourceId)!;
  const files = await getSourceFiles(source);
  const drafts = await appStore.bundleDrafts(bundleId);
  const assets = await appStore.bundleAssets(bundleId);
  const overlay = buildOverlay({ base: { kb: files.kb, library: files.library, paths: source.files.map((file) => file.path) }, drafts, assets, today: '2026-12-26' });
  return { source, files, bundle, drafts, assets, overlay, today: '2026-12-26', checkMath: undefined, checkMermaid: undefined, stamp: '', loadedStamp: null };
}

describe('저장과 되돌리기', () => {
  beforeAll(async () => {
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined, setTimeout, clearTimeout });
    await appStore.init();
  });

  const step = async (id: string, run: (workspace: Workspace, taxonomy: Taxonomy) => Promise<TaxonomyResult | null>) => {
    const workspace = await now(id);
    const result = await run(workspace, readTaxonomy(workspace).taxonomy);
    expect(result, JSON.stringify(appStore.getState().toasts.at(-1))).not.toBeNull();
    const after = await now(id);
    return { result: result!, workspace: after, taxonomy: readTaxonomy(after).taxonomy };
  };
  const textOf = (workspace: Workspace, file: string) => workspace.drafts.find((draft) => draft.path === file && draftKind(draft) !== 'delete')?.source ?? null;

  it('어휘를 이어서 고쳐도 앞의 것을 잃지 않고, 되돌리거나 거두면 초안이 없어집니다', async () => {
    const id = await open(true);
    const add = (key: string) => (vocab: typeof VOCAB) => addTerm(vocab, 'contexts', { key, label: key, description: key });
    // 화면이 다시 그려지기 전의 같은 workspace로 두 번 저장합니다.
    const stale = await now(id);
    const one = await saveVocab(stale, add('first-term'), '더하기');
    const two = await saveVocab(stale, add('second-term'), '더하기');
    const after = await now(id);
    expect(readTaxonomy(after).vocab!.contexts.slice(-2).map((value) => value.key)).toEqual(['first-term', 'second-term']);
    expect(readTaxonomy(after).baseVocab!.contexts).toHaveLength(VOCAB.contexts.length);
    expect(await restoreState(after, two!.before, two!.after, '되돌리기')).toBe(true);
    expect(await restoreState(after, one!.before, one!.after, '되돌리기')).toBe(true);
    expect((await now(id)).drafts).toEqual([]);
  });

  it('방법을 받기 전의 옛 기준이면 묶음 이름과 할 일을 알려 줍니다', async () => {
    const workspace = await now(await open(true));
    const old = { ...workspace, source: { ...workspace.source, files: workspace.source.files.filter((file) => !file.path.startsWith('templates/') && !file.path.endsWith('vocab.json')) }, files: { ...workspace.files, kb: buildKbIndex(METHODS) } };
    expect(readTaxonomy(old as Workspace).blocked).toMatch(/"방법".*옛 기준\(main@aaaaaaa\).*새 기준으로 옮기기/);
    expect(readTaxonomy({ ...old, bundle: null } as Workspace).blocked).toMatch(/최신 main을 불러오면/);
  });

  it('빈 라이브러리에서 방법군과 방법을 만들면 개요·메뉴가 함께 생기고, 되돌리면 초안이 하나도 남지 않습니다', async () => {
    const id = await open(false);
    const one = await step(id, (w, t) => createFamily(w, t, { id: 'fam-machine-learning', title: '기계 학습', description: '데이터로 배웁니다', parent: null }));
    const two = await step(id, (w, t) => createFamily(w, t, { id: 'fam-classification', title: '분류', description: '범주를 맞힙니다', parent: 'fam-machine-learning' }));
    const three = await step(id, (w, t) => createMethod(w, t, { id: 'logistic-regression', title: '로지스틱 회귀', description: '확률로 범주를 맞힙니다', parent: 'fam-classification', role: 'model', problem: 'classification' }));
    expect(three.result.select).toBe('logistic-regression');
    expect(three.workspace.drafts.map((draft) => draft.path).sort()).toEqual([
      'content/kb/meta.json',
      'content/kb/methods/index.mdx',
      'content/kb/methods/machine-learning/classification/index.mdx',
      'content/kb/methods/machine-learning/classification/logistic-regression.mdx',
      'content/kb/methods/machine-learning/classification/meta.json',
      'content/kb/methods/machine-learning/index.mdx',
      'content/kb/methods/machine-learning/meta.json',
      'content/kb/methods/meta.json',
    ]);
    expect(JSON.parse(textOf(three.workspace, 'content/kb/methods/meta.json')!)).toEqual({ icon: 'Shapes', pages: ['machine-learning', '...'] });
    const method = get(three.taxonomy, 'logistic-regression');
    expect(method.page.data).toMatchObject({ role: 'model', problem: 'classification', status: 'draft', created: '2026-12-26' });
    expect(method.page.data).not.toHaveProperty('target');
    expect(three.workspace.overlay.results.get(method.page.path)!.diagnostics.filter((item) => item.level === 'error')).toEqual([]);
    for (const item of [three, two, one]) expect(await restoreState(await now(id), item.result.before, item.result.after, '되돌리기')).toBe(true);
    expect((await now(id)).drafts).toEqual([]);
  });

  it('구조 속성만 바꾸고 본문은 그대로 둡니다. 처음 값으로 돌리면 초안이 없어집니다', async () => {
    const id = await open(true);
    const file = 'content/kb/methods/machine-learning/supervised/classification/knn-classifier.mdx';
    const before = (await now(id)).overlay.kb.byPath.get(file)!;
    const changed = await step(id, (w, t) => saveStructure(w, get(t, 'knn-classifier'), () => ({ fit: false, contexts: { 'small-data': 'prefer' } }), '고치기'));
    const page = changed.workspace.overlay.kb.byPath.get(file)!;
    expect(page.data).toMatchObject({ fit: false, contexts: { 'small-data': 'prefer' } });
    expect(page.body).toBe(before.body);
    expect(page.data!.sources).toEqual(before.data!.sources);
    await step(id, (w, t) => saveStructure(w, get(t, 'knn-classifier'), () => ({ fit: before.data!.fit, contexts: before.data!.contexts }), '고치기'));
    expect((await now(id)).overlay.kb.byPath.get(file)!.data).toEqual(before.data);
  });

  it('방법을 옮기면 파일·이미지·주소 링크·두 폴더의 메뉴가 함께 바뀌고, 제자리로 옮기면 지우기 초안이 남지 않습니다', async () => {
    const id = await open(true);
    const old = 'content/kb/methods/machine-learning/supervised/classification';
    const moved = await step(id, (w, t) => relocateNode(w, t, get(t, 'knn-classifier'), { parent: 'fam-encoding', id: 'knn-classifier' }));
    const target = 'content/kb/methods/preprocessing/encoding';
    expect(get(moved.taxonomy, 'knn-classifier')).toMatchObject({ parent: 'fam-encoding', folder: target });
    expect(moved.workspace.drafts.find((draft) => draft.path === `${target}/knn-classifier.mdx`)).toMatchObject({ renamedFrom: `${old}/knn-classifier.mdx`, isNew: false });
    expect(moved.workspace.overlay.paths).toContain(`${target}/_assets/knn-classifier/knn-classifier--map.png`);
    expect(moved.workspace.overlay.paths).not.toContain(`${old}/_assets/knn-classifier/knn-classifier--map.png`);
    // 주소로 적은 링크도 새 주소로 내보냅니다(편집 원문에서는 [[id|글자]]라 글은 그대로).
    const linker = moved.workspace.overlay.kb.byPath.get(LINKER)!;
    expect(linker.body).not.toContain('/supervised/classification/knn-classifier');
    expect(moved.workspace.overlay.results.get(LINKER)!.diagnostics.filter((item) => item.level === 'error')).toEqual([]);
    expect(menuNames(textOf(moved.workspace, `${old}/meta.json`))).toEqual(['logistic-regression', 'random-forest-classifier']);
    expect(menuNames(textOf(moved.workspace, `${target}/meta.json`))).toEqual(['knn-classifier']);
    const back = await step(id, (w, t) => relocateNode(w, t, get(t, 'knn-classifier'), { parent: 'fam-classification', id: 'knn-classifier' }));
    expect(back.workspace.assets).toEqual([]);
    expect(back.workspace.drafts.map((draft) => draft.path)).toEqual([`${old}/meta.json`]);
    const first = await step(id, (w, t) => reorderNode(w, t, get(t, 'knn-classifier'), 0));
    expect(first.workspace.drafts).toEqual([]);
  });

  it('방법군을 옮기면 그 아래 페이지와 메뉴 파일이 모두 따라가고, 한 번에 되돌아갑니다', async () => {
    const id = await open(true);
    const moved = await step(id, (w, t) => relocateNode(w, t, get(t, 'fam-classification'), { parent: null, id: 'fam-classification' }));
    expect(get(moved.taxonomy, 'fam-classification')).toMatchObject({ parent: null, folder: 'content/kb/methods/classification' });
    expect(get(moved.taxonomy, 'fam-classification').children.map((node) => node.id)).toEqual(['knn-classifier', 'logistic-regression', 'random-forest-classifier']);
    expect(get(moved.taxonomy, 'fam-classification').page.order).toBe(moved.taxonomy.roots.length);
    expect(moved.taxonomy.roots.at(-1)!.id).toBe('fam-classification');
    expect(moved.workspace.overlay.deleted).toContain('content/kb/methods/machine-learning/supervised/classification/meta.json');
    expect(await restoreState(await now(id), moved.result.before, moved.result.after, '되돌리기')).toBe(true);
    const undone = await now(id);
    expect(undone.drafts).toEqual([]);
    expect(undone.assets).toEqual([]);
  });

  it('차례를 바꾸면 방법군의 order와 meta.json이 함께 바뀝니다', async () => {
    const id = await open(true);
    const start = readTaxonomy(await now(id)).taxonomy.roots.map((node) => node.id);
    const result = await step(id, (w, t) => reorderNode(w, t, t.roots.at(-1)!, 0));
    expect(result.taxonomy.roots.map((node) => node.id)).toEqual([start.at(-1), ...start.slice(0, -1)]);
    expect(result.taxonomy.roots.map((node) => node.page.order)).toEqual(start.map((_, index) => index + 1));
    expect(menuNames(textOf(result.workspace, 'content/kb/methods/meta.json'))).toEqual(result.taxonomy.roots.map((node) => node.folder.split('/').pop()));
  });

  it('새로 만든 것의 id를 바꾸면 옛 id를 남기지 않고, 그 뒤에 다른 곳에서 고친 것은 되돌리지 않습니다', async () => {
    const id = await open(true);
    await step(id, (w, t) => createMethod(w, t, { id: 'naive-bais', title: '나이브 베이즈', description: '확률로 맞힙니다', parent: 'fam-classification', role: 'model', problem: 'classification' }));
    const renamed = await step(id, (w, t) => relocateNode(w, t, get(t, 'naive-bais'), { parent: 'fam-classification', id: 'naive-bayes' }));
    const node = get(renamed.taxonomy, 'naive-bayes');
    expect(isNewPage(renamed.workspace, node.page)).toBe(true);
    expect(node.page.formerIds).toEqual([]);
    expect(renamed.taxonomy.byId.has('naive-bais')).toBe(false);
    expect(nodeUse(renamed.workspace, readTaxonomy(renamed.workspace), node)).toEqual({ references: 0, recipes: [] });
    const draft = renamed.workspace.drafts.find((item) => item.path === node.page.path)!;
    await appStore.saveDraft({ ...draft, source: `${draft.source}\n덧붙임\n` });
    expect(await restoreState(await now(id), renamed.result.before, renamed.result.after, '되돌리기')).toBe(false);
    const gone = await step(id, (w, t) => deleteNode(w, t, get(t, 'naive-bayes')));
    expect(gone.workspace.drafts).toEqual([]);
  });

  it('데이터베이스 편집기의 폴더 옮기기도 주소로 적은 카드와 링크를 새 주소로 내보냅니다', async () => {
    const id = await open(true);
    const workspace = await now(id);
    const target = workspace.overlay.kb.byId.get('missing-values')!;
    expect(await renamePage(workspace, target, { id: 'missing-values', sub: 'statistics' })).not.toBeNull();
    const after = (await now(id)).overlay.kb;
    expect(after.byId.get('missing-values')!.folder).toBe('content/kb/theory/statistics');
    expect(after.byPath.get(CARDS)!.body).toContain('href="/kb/theory/statistics/missing-values"');
    expect(after.byPath.get(CARDS)!.body).not.toContain('/preprocessing/');
  });

  it('메뉴 글은 저장소의 다른 메뉴 파일과 같은 모양입니다', async () => {
    const id = await open(false);
    const { workspace } = await step(id, (w, t) => createFamily(w, t, { id: 'fam-a-b', title: '가', description: '나', parent: null }));
    expect(textOf(workspace, 'content/kb/meta.json')).toBe(addMethodsMenu(decodeUtf8(workspace.files.read('content/kb/meta.json')!, false)));
  });
});
