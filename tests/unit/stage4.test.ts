import { bundledLanguagesInfo } from 'shiki';
import shikiPackage from 'shiki/package.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';
import { exportWorkArchive, parseWorkArchive, replaceWithWorkArchive } from '../../src/core/archive/work-archive.ts';
import { decodeUtf8, utf8 } from '../../src/core/bytes.ts';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { buildConvertLibrary, contextFor } from '../../src/core/convert/context.ts';
import { convertPage } from '../../src/core/convert/convert.ts';
import { SHIKI_LANGUAGES, SHIKI_VERSION } from '../../src/core/convert/shiki-languages.ts';
import { CONVERTER_VERSION, outputLineOf, sourceLineOf } from '../../src/core/convert/types.ts';
import { exportBundle, planBundle } from '../../src/core/edit/export.ts';
import { conflictMarkers, merge3, MARK_MINE, MARK_THEIRS } from '../../src/core/edit/merge.ts';
import { buildOverlay } from '../../src/core/edit/overlay.ts';
import { fillTemplate, findReferences, readProperties, rewriteReferences, splitFront, writeProperties } from '../../src/core/edit/page-ops.ts';
import { bundleFromChangeZip } from '../../src/core/edit/restore.ts';
import {
  applyDraftChanges,
  closeMergedBundles,
  createBundle,
  deleteBundle,
  listAssets,
  listDrafts,
  listSnapshots,
  pruneSnapshots,
  rebaseBundle,
  recordExport,
  saveDraft,
  saveSnapshot,
} from '../../src/core/edit/store.ts';
import { EMPTY_SHA256 } from '../../src/core/edit/types.ts';
import { assetName, assetPath, descFromFileName, imageSize, isAnimatedGif, sanitizeSvg, sniffImage, stripMetadata, uniqueDesc } from '../../src/core/image/image.ts';
import { buildKbIndex } from '../../src/core/kb/kb-index.ts';
import { defaultSubFolder, idProblem, newPagePath, propertyFields } from '../../src/core/kb/page-schema.ts';
import { loadLibraryData } from '../../src/core/library/load.ts';
import { blockBody, imageNames, renderPreview } from '../../src/core/preview/render.ts';
import { FRAME_SANDBOX, FRAME_SCRIPT, FRAME_STYLE, frameDocument } from '../../src/core/preview/frame.ts';
import { loadFromRepoZip } from '../../src/core/source/repo-zip.ts';
import type { LoadedSource } from '../../src/core/source/types.ts';
import { openEditorDB, type EditorDB } from '../../src/core/store/db.ts';
import { saveLoadedSource } from '../../src/core/store/sources.ts';
import { extractZip } from '../../src/core/zip/read.ts';
import { writeZip } from '../../src/core/zip/write.ts';
import { CSP_DIRECTIVES, cspHash } from '../../vite/csp.ts';
import { FIXTURE_REPO, fixtureFiles } from '../helpers/fixture-library.ts';
import { pngBytes } from '../helpers/png.ts';
import { buildGitHubZip } from '../helpers/zip-builder.ts';

// 4단계(데이터베이스 편집기 1차): 3-way 합치기, 페이지 작업, 겹친 색인, 이미지, 빠른 미리보기, 스냅숏, 작업 보관 3판
// (데이터베이스 편집기 정책 3.1, 6.1, 7.3, 10절 V 규칙, 12.2~12.4, 13.2)

const TODAY = '2026-12-14';
const BUNDLE = 'bnd-01M9RY5WZ4M1SGMM49YQ51AD2Q';
let count = 0;
function freshDb(): Promise<EditorDB> {
  count += 1;
  return openEditorDB({ name: `dsl-editor-stage4-${count}-${Math.random().toString(36).slice(2)}` });
}

async function loadFixture(files = fixtureFiles()): Promise<LoadedSource> {
  return loadFromRepoZip(buildGitHubZip(files, { commit: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00' }), { fileName: 'lib.zip', expectedRepo: FIXTURE_REPO });
}

async function libraryOf(loaded: LoadedSource) {
  const sha = new Map(loaded.bundle.files.map((file) => [file.path, file.sha256]));
  const read = (path: string) => {
    const key = sha.get(path);
    return key ? loaded.contents.get(key) : undefined;
  };
  const data = await loadLibraryData(loaded.bundle, async (key) => loaded.contents.get(key));
  const paths = loaded.bundle.files.map((file) => file.path);
  return { read, data, paths, library: buildConvertLibrary({ kb: data.kb, read, paths }) };
}

describe('3-way 합치기(정책 12.3)', () => {
  const base = 'a\nb\nc\nd\ne\n';
  it('겹치지 않게 바꾼 두 쪽을 저절로 합칩니다', () => {
    expect(merge3(base, 'a\nB\nc\nd\ne\n', 'a\nb\nc\nd\nE\n')).toEqual({ text: 'a\nB\nc\nd\nE\n', conflicts: 0 });
    expect(merge3(base, 'a\nb\nc\nd\ne\nf\n', 'z\na\nb\nc\nd\ne\n')).toEqual({ text: 'z\na\nb\nc\nd\ne\nf\n', conflicts: 0 });
  });
  it('같게 바꾼 곳은 한 번만, 한쪽만 바꿨으면 그쪽을 씁니다', () => {
    expect(merge3(base, 'a\nX\nc\nd\ne\n', 'a\nX\nc\nd\ne\n').conflicts).toBe(0);
    expect(merge3(base, base, 'q\n')).toEqual({ text: 'q\n', conflicts: 0 });
    expect(merge3(base, 'q\n', base)).toEqual({ text: 'q\n', conflicts: 0 });
  });
  it('같은 곳을 다르게 고쳤으면 충돌 표시를 넣고, 표시가 남으면 찾아냅니다', () => {
    const result = merge3(base, 'a\nmine\nc\nd\ne\n', 'a\ntheirs\nc\nd\ne\n');
    expect(result.conflicts).toBe(1);
    expect(result.text).toBe(`a\n${MARK_MINE}\nmine\n||||||| 초안을 시작할 때\nb\n=======\ntheirs\n${MARK_THEIRS}\nc\nd\ne\n`);
    expect(conflictMarkers(result.text)).toEqual([2, 4, 6, 8]);
    // Setext 제목 밑줄 ======= 하나는 충돌이 아닙니다.
    expect(conflictMarkers('제목\n=======\n본문\n')).toEqual([]);
  });
});

describe('편집 원문의 속성 고치기와 템플릿(정책 3.1, 12.4)', () => {
  const source = '---\nid: x-page\ntitle: 제목\nstatus: draft\ncreated: 2026-12-01\n---\n\n본문입니다.\n';
  it('머리말을 나누고 읽습니다', () => {
    expect(splitFront(source).yaml).toBe('id: x-page\ntitle: 제목\nstatus: draft\ncreated: 2026-12-01');
    expect(splitFront(source).body).toBe('\n본문입니다.\n');
    expect(readProperties(source).data).toMatchObject({ id: 'x-page', status: 'draft' });
    expect(readProperties('---\nid: [\n---\n').error).not.toBeNull();
    expect(readProperties('본문만').data).toBeNull();
  });
  it('값을 바꾸고, 새 칸은 템플릿 순서의 자리에, undefined는 지웁니다', () => {
    const order = ['id', 'title', 'description', 'status', 'tags', 'created'];
    const next = writeProperties(source, { status: 'review', description: '한 줄 설명', tags: ['통계', '기초'] }, order);
    expect(next).toBe('---\nid: x-page\ntitle: 제목\ndescription: 한 줄 설명\nstatus: review\ntags:\n  - 통계\n  - 기초\ncreated: 2026-12-01\n---\n\n본문입니다.\n');
    expect(writeProperties(next, { tags: undefined, description: undefined }, order)).toBe('---\nid: x-page\ntitle: 제목\nstatus: review\ncreated: 2026-12-01\n---\n\n본문입니다.\n');
    expect(writeProperties('본문만\n', { id: 'new-id' })).toBe('---\nid: new-id\n---\n\n본문만\n');
  });
  it('템플릿의 {{id}}·{{date}}와 제목·분야를 채웁니다', () => {
    const template = '---\nid: {{id}}\ntitle: 개념 이름(한국어)\ntype: theory\ndomain: statistics\ncreated: {{date}}\n---\n\n{/* {{id}} */}\n';
    const filled = fillTemplate(template, { id: 'feature-scaling', title: '특성: 스케일링 #1', today: TODAY, kind: 'theory', sub: 'preprocessing' });
    expect(filled).toBe(`---\nid: feature-scaling\ntitle: "특성: 스케일링 #1"\ntype: theory\ndomain: preprocessing\ncreated: ${TODAY}\n---\n\n{/* feature-scaling */}\n`);
  });
});

describe('id 바꾸기의 참조 다시 쓰기(정책 12.4)', () => {
  const change = { from: 'data-types', to: 'data-kinds', fromUrl: '/kb/theory/statistics/data-types', toUrl: '/kb/theory/statistics/data-kinds' };
  it('링크·삽입·관계·카드·이미지 이름을 바꾸고 코드는 그대로 둡니다', () => {
    const source = [
      '---',
      'id: du-explore-data',
      'theories:',
      '  - data-types',
      '  - other',
      'replaced_by: data-types',
      'cover: data-types--cover.webp',
      '---',
      '',
      '[[data-types]], [[data-types|별칭]], [[Data-Types#제목]], [[theory/statistics/data-types.md#^summary|요약]]',
      '![[data-types#^summary]] ![[data-types--diagram.png|그림|300]] [[data-typesx]]',
      '`[[data-types]]`는 코드입니다. [글자](/kb/theory/statistics/data-types#a)',
      '```python',
      'x = "[[data-types]]"',
      '```',
      '```cards',
      '- title: 유형',
      '  page: data-types',
      '- title: 주소',
      '  href: /kb/theory/statistics/data-types',
      '```',
      '',
    ].join('\n');
    const result = rewriteReferences(source, change);
    expect(result.changed).toBe(true);
    expect(result.text).toBe(
      [
        '---',
        'id: du-explore-data',
        'theories:',
        '  - data-kinds',
        '  - other',
        'replaced_by: data-kinds',
        'cover: data-kinds--cover.webp',
        '---',
        '',
        '[[data-kinds]], [[data-kinds|별칭]], [[data-kinds#제목]], [[data-kinds#^summary|요약]]',
        '![[data-kinds#^summary]] ![[data-kinds--diagram.png|그림|300]] [[data-typesx]]',
        '`[[data-types]]`는 코드입니다. [글자](/kb/theory/statistics/data-kinds#a)',
        '```python',
        'x = "[[data-types]]"',
        '```',
        '```cards',
        '- title: 유형',
        '  page: data-kinds',
        '- title: 주소',
        '  href: /kb/theory/statistics/data-kinds',
        '```',
        '',
      ].join('\n'),
    );
    expect(rewriteReferences('[[other]]\n', change)).toEqual({ text: '[[other]]\n', changed: false });
  });
  it('그 페이지 자신은 id를 바꾸고 옛 id를 former_ids에 더합니다', () => {
    const own = '---\nid: data-types\ntitle: 데이터 유형\ncreated: 2026-12-01\n---\n\n[[data-types#명목형]]\n';
    expect(rewriteReferences(own, { ...change, self: true }).text).toBe(
      '---\nid: data-kinds\ntitle: 데이터 유형\nformer_ids:\n  - data-types\ncreated: 2026-12-01\n---\n\n[[data-kinds#명목형]]\n',
    );
    const again = '---\nid: data-types\nformer_ids:\n  - older\n---\n';
    expect(rewriteReferences(again, { ...change, self: true }).text).toBe('---\nid: data-kinds\nformer_ids:\n  - older\n  - data-types\n---\n');
  });
  it('지우기 전에 가리키는 곳을 찾습니다(링크, 관계, 카드 주소)', async () => {
    const lib = await libraryOf(await loadFixture());
    const target = lib.data.kb.byId.get('data-types')!;
    const found = findReferences(lib.data.kb, target);
    expect(found.map((item) => `${item.page.id}:${item.kind}`).sort()).toEqual(['du-explore-data:link', 'du-explore-data:property']);
  });
});

describe('새 페이지 규칙과 속성 칸(정책 12.4, 3.1)', () => {
  it('id 규칙: 3~60자, 모양, 유형 접두어, 하나뿐', () => {
    const taken = (id: string) => id === 'data-types';
    expect(idProblem('ab', 'theory', taken)).toMatch('3~60자');
    expect(idProblem('Bad_Id', 'theory', taken)).toMatch('영문 소문자');
    expect(idProblem('data-types', 'theory', taken)).toMatch('이미 있습니다');
    expect(idProblem('scaling', 'term', taken)).toMatch('term-');
    expect(idProblem('scaling', 'guide', taken)).toMatch('guide-');
    expect(idProblem('feature-scaling', 'theory', taken)).toBeNull();
  });
  it('폴더와 경로: 이론은 분야, 코드·에러는 라이브러리, 파일은 .mdx(B-0e)', () => {
    expect(defaultSubFolder('theory', 'x')).toBe('statistics');
    expect(defaultSubFolder('code', 'pandas-fillna')).toBe('pandas');
    expect(newPagePath('theory', 'feature-scaling', 'preprocessing')).toBe('content/kb/theory/preprocessing/feature-scaling.mdx');
    expect(newPagePath('term', 'term-mean', '')).toBe('content/kb/glossary/term-mean.mdx');
    expect(newPagePath('error', 'pandas-key-error', 'pandas')).toBe('content/kb/errors/pandas/pandas-key-error.mdx');
  });
  it('속성 칸: 고른 값, 관계 대상, 잠긴 칸', () => {
    const fields = propertyFields('theory');
    const domain = fields.find((field) => field.key === 'domain')!;
    expect(domain.options?.map((option) => option.value)).toEqual(['business', 'statistics', 'preprocessing', 'visualization', 'modeling', 'evaluation']);
    expect(fields.find((field) => field.key === 'prerequisites')!.relation).toEqual(['theory']);
    expect(fields.find((field) => field.key === 'id')!.locked).toMatch('id 바꾸기');
    expect(fields.find((field) => field.key === 'created')!.locked).toMatch('고치지 않습니다');
    expect(propertyFields('step').find((field) => field.key === 'theories')!.relation).toEqual(['theory']);
  });
});

describe('겹친 색인과 내보내기(정책 V-2, 12.4, 7.3)', () => {
  it('새 페이지·이미지는 들어가고 지운 페이지는 빠지며, 링크 대상이 새 색인으로 풀립니다', async () => {
    const loaded = await loadFixture();
    const lib = await libraryOf(loaded);
    const now = new Date().toISOString();
    const newPath = 'content/kb/theory/preprocessing/feature-scaling.mdx';
    const image = 'content/kb/theory/preprocessing/_assets/feature-scaling/feature-scaling--chart.png';
    const draft = (path: string, source: string, extra: object = {}) => ({ key: `${BUNDLE}|${path}`, bundleId: BUNDLE, path, source, baseSha256: null, isNew: true, updatedAt: now, ...extra });
    const drafts = [
      draft(newPath, `---\nid: feature-scaling\ntitle: 특성 스케일링\ntype: theory\ndescription: 범위를 맞춥니다\nstatus: draft\ndomain: preprocessing\ncreated: ${TODAY}\n---\n\n[[data-types]]를 봅니다. ![[feature-scaling--chart.png|차트]]\n`),
    ];
    const assets = [{ path: image, deleted: false }];
    const overlay = buildOverlay({ base: { kb: lib.data.kb, library: lib.library, paths: lib.paths }, drafts, assets, today: TODAY });
    expect(overlay.kb.byId.get('feature-scaling')?.title).toBe('특성 스케일링');
    expect(overlay.library.index.resolve('feature-scaling')?.page.title).toBe('특성 스케일링');
    expect(overlay.library.index.assets.get('feature-scaling--chart.png')).toBe(image);
    expect(overlay.results.get(newPath)?.diagnostics.filter((item) => item.level === 'error')).toEqual([]);
    // 지우기
    const original = loaded.bundle.files.find((file) => file.path === 'content/kb/steps/du/du-explore-data.mdx')!;
    const withDelete = buildOverlay({
      base: { kb: lib.data.kb, library: lib.library, paths: lib.paths },
      drafts: [{ ...draft(original.path, ''), isNew: false, baseSha256: original.sha256, kind: 'delete' as const }],
      assets: [],
      today: TODAY,
    });
    expect(withDelete.kb.byId.has('du-explore-data')).toBe(false);
    expect(withDelete.deleted.has(original.path)).toBe(true);
  });

  it('A-16: 이 묶음에서 마지막 참조가 사라진 저장소 이미지를 경고하고, 다른 페이지가 쓰면 경고하지 않습니다', async () => {
    const page = 'content/kb/theory/statistics/data-types.mdx';
    const image = 'content/kb/theory/statistics/_assets/data-types/data-types--diagram.png';
    const files = fixtureFiles();
    const withImage = `${decodeUtf8(files.get(page)!, false)}\n![[data-types--diagram.png|척도 그림]]\n`;
    files.set(page, utf8(withImage));
    const loaded = await loadFixture(files);
    const lib = await libraryOf(loaded);
    const sha = loaded.bundle.files.find((file) => file.path === page)!.sha256;
    const now = new Date().toISOString();
    const removed = withImage.replace('\n![[data-types--diagram.png|척도 그림]]\n', '\n');
    const draft = { key: `${BUNDLE}|${page}`, bundleId: BUNDLE, path: page, source: removed, baseSha256: sha, isNew: false, updatedAt: now };
    const overlay = buildOverlay({ base: { kb: lib.data.kb, library: lib.library, paths: lib.paths }, drafts: [draft], assets: [], today: TODAY });
    const plan = await planBundle({ drafts: [draft], assets: [], source: loaded.bundle, read: lib.read, library: overlay.library, today: TODAY });
    expect(plan.checks.items.filter((item) => item.rule === 'A-16').map((item) => item.path)).toEqual([image]);

    // 다른 페이지가 같은 이미지를 쓰면 지울 이미지가 아닙니다.
    const other = 'content/kb/steps/du/du-explore-data.mdx';
    files.set(other, utf8(`${decodeUtf8(files.get(other)!, false)}\n![[data-types--diagram.png|척도 그림]]\n`));
    const loaded2 = await loadFixture(files);
    const lib2 = await libraryOf(loaded2);
    const draft2 = { ...draft, baseSha256: loaded2.bundle.files.find((file) => file.path === page)!.sha256 };
    const overlay2 = buildOverlay({ base: { kb: lib2.data.kb, library: lib2.library, paths: lib2.paths }, drafts: [draft2], assets: [], today: TODAY });
    const plan2 = await planBundle({ drafts: [draft2], assets: [], source: loaded2.bundle, read: lib2.read, library: overlay2.library, today: TODAY });
    expect(plan2.checks.items.filter((item) => item.rule === 'A-16')).toEqual([]);
  });

  it('내보내기: 이름 바꾸기·지우기·글 파일·이미지를 반영 zip의 동작으로 만듭니다', async () => {
    const loaded = await loadFixture();
    const lib = await libraryOf(loaded);
    const sha = (path: string) => loaded.bundle.files.find((file) => file.path === path)!.sha256;
    const now = new Date().toISOString();
    const oldPage = 'content/kb/theory/statistics/data-types.mdx';
    const newPage = 'content/kb/theory/statistics/data-kinds.mdx';
    const oldImage = 'content/kb/theory/statistics/_assets/data-types/data-types--diagram.png';
    const newImage = 'content/kb/theory/statistics/_assets/data-kinds/data-kinds--diagram.png';
    const added = 'content/kb/theory/statistics/_assets/data-kinds/data-kinds--extra.png';
    const reversed = rewriteReferences(
      '---\nid: data-types\ntitle: 데이터 유형\ntype: theory\ndescription: 변수를 측정 수준으로 나눕니다.\nstatus: published\ndomain: statistics\ncreated: 2026-12-01\n---\n\n## 명목형\n\n범주에 **이름**만 붙인 변수입니다. ![[data-kinds--extra.png|추가 그림]]\n',
      { from: 'data-types', to: 'data-kinds', fromUrl: '', toUrl: '', self: true },
    ).text;
    const drafts = [
      { key: `${BUNDLE}|${newPage}`, bundleId: BUNDLE, path: newPage, source: reversed, baseSha256: sha(oldPage), isNew: false, updatedAt: now, renamedFrom: oldPage },
      { key: `${BUNDLE}|${oldPage}`, bundleId: BUNDLE, path: oldPage, source: '', baseSha256: sha(oldPage), isNew: false, updatedAt: now, kind: 'delete' as const },
      { key: `${BUNDLE}|content/kb/theory/meta.json`, bundleId: BUNDLE, path: 'content/kb/theory/meta.json', source: '{ "pages": ["statistics", "..."] }\n', baseSha256: null, isNew: true, updatedAt: now, kind: 'text' as const },
    ];
    const png = new Uint8Array(pngBytes(4, 4));
    const imageBase = lib.read(oldImage)!;
    const assets = [
      { key: `${BUNDLE}|${newImage}`, bundleId: BUNDLE, path: newImage, data: imageBase, sha256: sha(oldImage), size: imageBase.byteLength, type: 'image/png', baseSha256: sha(oldImage), deleted: false, renamedFrom: oldImage, updatedAt: now },
      { key: `${BUNDLE}|${oldImage}`, bundleId: BUNDLE, path: oldImage, data: new Uint8Array(0), sha256: EMPTY_SHA256, size: 0, type: 'image/png', baseSha256: sha(oldImage), deleted: true, updatedAt: now },
      { key: `${BUNDLE}|${added}`, bundleId: BUNDLE, path: added, data: png, sha256: 'a'.repeat(64), size: png.byteLength, type: 'image/png', baseSha256: null, deleted: false, updatedAt: now },
    ];
    const overlay = buildOverlay({ base: { kb: lib.data.kb, library: lib.library, paths: lib.paths }, drafts, assets, today: TODAY });
    const plan = await planBundle({ drafts, assets, source: loaded.bundle, read: lib.read, library: overlay.library, today: TODAY });
    expect(plan.files.map((file) => `${file.action} ${file.path}${file.action === 'rename' ? ` <- ${file.from}` : ''}`)).toEqual([
      'add content/kb/theory/meta.json',
      `rename ${newImage} <- ${oldImage}`,
      `add ${added}`,
      `rename ${newPage} <- ${oldPage}`,
    ]);
    const errors = plan.checks.items.filter((item) => item.level === 'error');
    // du-explore-data는 아직 옛 id를 가리키지만 former_ids로 이어지므로 경고(L-2)만 납니다(그 페이지는 이 묶음에 없음).
    expect(errors).toEqual([]);
    const bundle = {
      id: BUNDLE,
      name: '이름 바꾸기',
      summary: 'rename',
      kind: 'content' as const,
      sourceId: loaded.bundle.id,
      repo: 'RonadPansolar/DataScience_Workflow_Library',
      ref: 'main',
      baseCommit: loaded.bundle.commit,
      createdAt: now,
      updatedAt: now,
      status: 'editing' as const,
      exportedAt: null,
      exported: null,
      branch: null,
      prNumber: null,
      report: null,
    };
    const written = await exportBundle({ bundle, plan, source: loaded.bundle, editorVersion: '1.1.0', applicable: true, now: new Date(2026, 11, 14, 9, 0) });
    const read = await readChangeBundle(written.bytes, '1.1.0');
    expect(read.manifest.pullRequest.body).toContain(`옮기기 \`${newPage}\` ← \`${oldPage}\``);
    expect(read.manifest.pullRequest.body).toContain(`새 이미지 \`${added}\``);
    // 다시 가져오면 옮기기는 새 경로의 초안과 옛 경로의 지우기, 이미지는 이미지 초안이 됩니다.
    const restored = bundleFromChangeZip(read, loaded.bundle.id, new Date(2026, 11, 14, 9, 5));
    expect(restored.drafts.map((item) => `${item.kind ?? 'page'} ${item.path}${item.renamedFrom ? ` <- ${item.renamedFrom}` : ''}`).sort()).toEqual([
      'delete content/kb/theory/statistics/data-types.mdx',
      `page ${newPage} <- ${oldPage}`,
      'text content/kb/theory/meta.json',
    ]);
    expect(restored.assets.map((item) => `${item.deleted ? 'delete' : 'keep'} ${item.path}${item.renamedFrom ? ` <- ${item.renamedFrom}` : ''}`).sort()).toEqual([
      `delete ${oldImage}`,
      `keep ${newImage} <- ${oldImage}`,
      `keep ${added}`,
    ]);
    expect(restored.bundle.exported?.filter((item) => item.deleted).map((item) => item.path).sort()).toEqual([oldImage, oldPage]);
  });

  it('충돌 표시, 기준이 바뀐 파일, 이미지 크기와 쓰지 않는 이미지를 검사합니다', async () => {
    const loaded = await loadFixture();
    const lib = await libraryOf(loaded);
    const now = new Date().toISOString();
    const page = 'content/kb/theory/statistics/data-types.mdx';
    const drafts = [{ key: `${BUNDLE}|${page}`, bundleId: BUNDLE, path: page, source: `---\nid: data-types\n---\n\n${MARK_MINE}\n가\n=======\n나\n${MARK_THEIRS}\n`, baseSha256: '0'.repeat(64), isNew: false, updatedAt: now }];
    const big = new Uint8Array(1100 * 1024);
    const assets = [{ key: `${BUNDLE}|x`, bundleId: BUNDLE, path: 'content/kb/theory/statistics/_assets/data-types/data-types--big.png', data: big, sha256: 'b'.repeat(64), size: big.byteLength, type: 'image/png', baseSha256: null, deleted: false, updatedAt: now }];
    const plan = await planBundle({ drafts, assets, source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
    const rules = plan.checks.items.map((item) => `${item.level}:${item.rule}`);
    expect(rules.filter((rule) => rule === 'error:12.3')).toHaveLength(2);
    expect(rules).toContain('warning:A-9');
    expect(rules).toContain('warning:A-16');
  });
});

describe('편집 저장소: 여러 파일 바꾸기, 이미지 초안, 스냅숏, 합쳐짐(정책 12.1~12.4)', () => {
  it('잠긴 파일이 하나라도 있으면 아무것도 바꾸지 않습니다', async () => {
    const db = await freshDb();
    const loaded = await loadFixture();
    await saveLoadedSource(db, loaded);
    const first = await createBundle(db, { name: '첫 묶음', summary: 'first', source: loaded.bundle });
    const second = await createBundle(db, { name: '둘째 묶음', summary: 'second', source: loaded.bundle });
    const page = 'content/kb/theory/statistics/data-types.mdx';
    await saveDraft(db, { bundleId: first.id, path: page, source: '가', baseSha256: null, isNew: false });
    await expect(
      applyDraftChanges(db, second.id, {
        drafts: [{ bundleId: second.id, path: 'content/kb/steps/du/du-explore-data.mdx', source: '나', baseSha256: null, isNew: false }],
        replaceDrafts: [{ bundleId: second.id, path: page, source: '', baseSha256: null, isNew: false, kind: 'delete' }],
      }),
    ).rejects.toMatchObject({ code: 'edit.locked' });
    expect(await listDrafts(db, second.id)).toEqual([]);
    const png = new Uint8Array(pngBytes(2, 2));
    await applyDraftChanges(db, second.id, { assets: [{ bundleId: second.id, path: 'content/kb/theory/statistics/_assets/data-types/data-types--x.png', data: png, type: 'image/png', baseSha256: null }] });
    const assets = await listAssets(db, second.id);
    expect(assets).toHaveLength(1);
    expect(assets[0]!.size).toBe(png.byteLength);
    await deleteBundle(db, second.id);
    expect(await listAssets(db, second.id)).toEqual([]);
  });

  it('스냅숏은 바뀌었을 때만 남고 7일 지나면 지워집니다', async () => {
    const db = await freshDb();
    const path = 'content/kb/theory/statistics/data-types.mdx';
    const b = 'bnd-01M9RY5WZ4M1SGMM49YQ51AD2Q';
    expect(await saveSnapshot(db, { bundleId: b, path, source: '하나', now: new Date(2026, 11, 1, 9, 0) })).not.toBeNull();
    expect(await saveSnapshot(db, { bundleId: b, path, source: '하나', now: new Date(2026, 11, 1, 9, 5) })).toBeNull();
    // 새로 남길 때 7일 지난 것은 지웁니다.
    await saveSnapshot(db, { bundleId: b, path, source: '둘', now: new Date(2026, 11, 10, 9, 0) });
    expect((await listSnapshots(db, b, path)).map((item) => item.source)).toEqual(['둘']);
    await saveSnapshot(db, { bundleId: b, path, source: '셋', now: new Date(2026, 11, 13, 9, 0) });
    expect((await listSnapshots(db, b, path)).map((item) => item.source)).toEqual(['셋', '둘']);
    // 열 때 한 번 지우기
    expect(await pruneSnapshots(db, new Date(2026, 11, 18, 9, 0))).toBe(1);
    expect((await listSnapshots(db, b, path)).map((item) => item.source)).toEqual(['셋']);
  });

  it('기준을 옮길 때 합치기 결과로 초안을 바꾸고, 지운 파일은 main에 없을 때 합쳐짐으로 봅니다', async () => {
    const db = await freshDb();
    const loaded = await loadFixture();
    await saveLoadedSource(db, loaded);
    const bundle = await createBundle(db, { name: '합치기', summary: 'merge', source: loaded.bundle });
    const page = 'content/kb/theory/statistics/data-types.mdx';
    const sha = loaded.bundle.files.find((file) => file.path === page)!.sha256;
    await saveDraft(db, { bundleId: bundle.id, path: page, source: '내 글', baseSha256: sha, isNew: false, baseSource: '처음 글' });
    const files = fixtureFiles();
    files.set(page, utf8(`${decodeUtf8(files.get(page)!)}\n더한 줄\n`));
    const next = await loadFromRepoZip(buildGitHubZip(files, { commit: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee01' }), { fileName: 'lib.zip', expectedRepo: FIXTURE_REPO });
    await saveLoadedSource(db, next);
    const result = await rebaseBundle(db, bundle.id, next.bundle, { merged: new Map([[page, { source: '합친 글', baseSource: '새 기준 글', conflicts: 0 }]]) });
    expect(result.merged).toEqual([page]);
    const [draft] = await listDrafts(db, bundle.id);
    expect(draft).toMatchObject({ source: '합친 글', baseSource: '새 기준 글', baseSha256: next.bundle.files.find((file) => file.path === page)!.sha256 });

    // 지운 파일의 합쳐짐
    await recordExport(db, result.bundle, { branch: 'content/2026-12-14-merge', files: [{ path: 'content/kb/gone.mdx', sha256: EMPTY_SHA256, deleted: true }], originals: [], converter: CONVERTER_VERSION });
    const closed = await closeMergedBundles(db, next.bundle);
    expect(closed.map((item) => item.id)).toEqual([bundle.id]);
  });
});

describe('작업 보관 3판: 이미지 초안과 지난 상태(정책 12.2)', () => {
  it('이미지 초안과 지난 상태를 담고, 바이트가 바뀌면 거부합니다', async () => {
    const db = await freshDb();
    const loaded = await loadFixture();
    await saveLoadedSource(db, loaded);
    const bundle = await createBundle(db, { name: '그림', summary: 'image', source: loaded.bundle });
    const png = new Uint8Array(pngBytes(3, 3));
    await applyDraftChanges(db, bundle.id, { assets: [{ bundleId: bundle.id, path: 'content/kb/theory/statistics/_assets/data-types/data-types--x.png', data: png, type: 'image/png', baseSha256: null }] });
    await saveSnapshot(db, { bundleId: bundle.id, path: 'content/kb/theory/statistics/data-types.mdx', source: '지난 글' });
    const exported = await exportWorkArchive(db, '1.1.0', new Date(2026, 11, 14));
    const content = await parseWorkArchive(exported.bytes, '1.1.0');
    expect(content.manifest.counts.assets).toBe(1);
    expect(content.assets[0]!.data).toEqual(png);
    expect(content.manifest.counts.snapshots).toBe(1);
    expect(content.snapshots.map((item) => item.source)).toEqual(['지난 글']);
    // 다른 브라우저에 가져오면 지난 상태도 돌아옵니다.
    const other = await freshDb();
    await replaceWithWorkArchive(other, content);
    expect((await listSnapshots(other, bundle.id, 'content/kb/theory/statistics/data-types.mdx')).map((item) => item.source)).toEqual(['지난 글']);
    // 이미지 바이트를 바꾼 파일은 거부합니다(SHA-256 다시 계산).
    const { files } = extractZip(exported.bytes);
    const assets = JSON.parse(decodeUtf8(files.get('stores/assets.json')!)) as { base64: string }[];
    assets[0]!.base64 = Buffer.from(pngBytes(3, 4)).toString('base64');
    const tampered = writeZip([...files].map(([path, data]) => ({ path, data: path === 'stores/assets.json' ? utf8(JSON.stringify(assets)) : data })));
    await expect(parseWorkArchive(tampered, '1.1.0')).rejects.toMatchObject({ code: 'archive.integrity' });
  });
});

describe('이미지 바이트(정책 7.3, A-8~A-14)', () => {
  it('형식과 크기를 알아봅니다', () => {
    const png = new Uint8Array(pngBytes(320, 200));
    expect(sniffImage(png)).toBe('png');
    expect(imageSize(png, 'png')).toEqual({ width: 320, height: 200 });
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(sniffImage(utf8('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('svg');
    expect(sniffImage(utf8('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(sniffImage(new Uint8Array([0, 0, 0, 0x1c, ...utf8('ftypavif')]))).toBe('avif');
    expect(sniffImage(utf8('그냥 글'))).toBeNull();
  });
  it('움직이는 GIF를 알아봅니다', () => {
    const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0x02, 0x02, 0x44, 0x01, 0x00];
    const head = [...utf8('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff];
    expect(isAnimatedGif(new Uint8Array([...head, ...frame, 0x3b]))).toBe(false);
    expect(isAnimatedGif(new Uint8Array([...head, ...frame, ...frame, 0x3b]))).toBe(true);
  });
  it('PNG의 글 덩어리와 JPEG의 EXIF를 지우고 그림은 그대로 둡니다', () => {
    const png = new Uint8Array(pngBytes(8, 8, { text: 'GPS 37.5,127.0' }));
    const stripped = stripMetadata(png, 'png');
    expect(stripped.removed).toBe(1);
    expect(Buffer.from(stripped.bytes).includes(Buffer.from('GPS'))).toBe(false);
    expect(imageSize(stripped.bytes, 'png')).toEqual({ width: 8, height: 8 });
    const exif = [0xff, 0xe1, 0x00, 0x08, ...utf8('Exif\0\0')];
    const jfif = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
    const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x20, 0x01, 0x01, 0x11, 0x00];
    const jpeg = new Uint8Array([0xff, 0xd8, ...jfif, ...exif, ...sof, 0xff, 0xda, 0x00, 0x02, 0x01, 0x02, 0xff, 0xd9]);
    const cleaned = stripMetadata(jpeg, 'jpeg');
    expect(cleaned.removed).toBe(1);
    expect(Buffer.from(cleaned.bytes).includes(Buffer.from('Exif'))).toBe(false);
    expect(imageSize(cleaned.bytes, 'jpeg')).toEqual({ width: 32, height: 16 });
  });
  it('이름을 짓습니다: <id>--<설명>.<확장자>, 겹치면 번호', () => {
    expect(descFromFileName('Scale Chart (최종).PNG')).toBe('scale-chart');
    expect(descFromFileName('IMG_2041.jpg')).toBeNull();
    expect(descFromFileName('스크린샷.png')).toBeNull();
    expect(assetName('feature-scaling', 'chart', 'webp')).toBe('feature-scaling--chart.webp');
    expect(uniqueDesc('p', 'chart', 'png', (name) => name === 'p--chart.png')).toBe('chart-1');
    expect(uniqueDesc('p', null, 'png', () => false)).toBe('image-1');
    expect(assetPath('content/kb/theory/statistics/data-types.mdx', 'data-types', 'data-types--x.png')).toBe('content/kb/theory/statistics/_assets/data-types/data-types--x.png');
  });
  it('SVG의 스크립트·이벤트·바깥 참조를 지웁니다(A-11)', () => {
    const svg = [
      '<?xml version="1.0"?>',
      '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)">',
      '<script>alert(1)</script>',
      '<style>@import url(https://evil.example/a.css); .a { fill: url(#g); background: url(https://evil.example/x.png) }</style>',
      '<foreignObject><iframe src="https://evil.example"></iframe></foreignObject>',
      '<a href="javascript:alert(1)"><text>링크</text></a>',
      '<use xlink:href="#shape"/><image href="https://evil.example/x.png"/><image href="data:image/png;base64,iVBORw0KGgo="/>',
      '<rect width="10" height="10" style="fill: url(https://evil.example/y)" onclick="x()"/>',
      '</svg>',
    ].join('\n');
    const { svg: clean, removed } = sanitizeSvg(svg);
    expect(clean).not.toMatch(/script|onload|onclick|evil\.example|javascript:|foreignObject|ENTITY|@import/i);
    expect(clean).toContain('<use xlink:href="#shape" />');
    expect(clean).toContain('href="data:image/png;base64,iVBORw0KGgo="');
    expect(clean).toContain('fill: url(#g)');
    expect(removed.length).toBeGreaterThanOrEqual(8);
  });
});

describe('빠른 미리보기(정책 V-3~V-10)', () => {
  const ctx = {
    resolve: (target: string) => (target === 'data-types' ? { id: 'data-types', title: '데이터 유형', url: '/kb/theory/statistics/data-types' } : null),
    image: (name: string) => (name === 'a--b.png' ? 'data:image/png;base64,AAAA' : null),
    math: (tex: string, display: boolean) => `<math data-display="${display}">${tex}</math>`,
    block: () => '이것은 요약입니다.',
  };
  it('사이트 컴포넌트를 비슷한 HTML로, 빌드가 채우는 것은 표시로 그립니다', () => {
    const mdx = [
      '---',
      'title: 제목',
      'description: 설명',
      'type: theory',
      'status: draft',
      '---',
      '',
      '## 첫 제목',
      '',
      '[[data-types]]와 [[data-types|별칭]], [[없는-페이지]], $x^2$, ==없음==, 각주[^1]',
      '',
      '<Callout type="warn" title="조심">',
      '',
      '경고 본문',
      '',
      '</Callout>',
      '',
      '<Tabs items={[\'pandas\', \'SQL\']}>',
      '',
      '<Tab value="pandas">',
      '',
      '```python',
      'df.fillna(0)',
      '```',
      '',
      '</Tab>',
      '',
      '</Tabs>',
      '',
      '<NotebookCell src="notebooks/pandas/a.ipynb#x" hideCode />',
      '',
      '<CollectionView collection="step" layout="table" />',
      '',
      '![[a--b.png|그림 설명|300]]',
      '',
      '![[data-types#summary]]',
      '',
      '$$',
      '\\frac{1}{2}',
      '$$',
      '',
      '```mermaid',
      'graph TD; A-->B',
      '```',
      '',
      '<Cards>',
      '  <Card title="유형" href="/kb/theory/statistics/data-types">**굵게**</Card>',
      '</Cards>',
      '',
      '{/* 주석 */}',
      '',
      '[^1]: 각주 글',
      '',
    ].join('\n');
    const html = renderPreview(mdx, null, ctx);
    expect(html).toContain('<h1>제목</h1>');
    expect(html).toContain('<h2 id="첫-제목">첫 제목</h2>');
    expect(html).toContain('data-wiki="data-types">데이터 유형</a>');
    expect(html).toContain('>별칭</a>');
    expect(html).toContain('class="pv-wiki is-missing" href="#" data-wiki="없는-페이지" data-missing="1"');
    expect(html).toContain('<math data-display="false">x^2</math>');
    expect(html).toContain('<div class="pv-callout pv-callout-warn"><p class="pv-callout-title">조심</p>');
    expect(html).toContain('<p class="pv-tab-label">pandas</p>');
    expect(html).toContain('노트북 셀 <code>notebooks/pandas/a.ipynb#x</code> (코드 숨김)');
    expect(html).toContain('목록 뷰: step · table');
    expect(html).toContain('<img class="pv-img" src="data:image/png;base64,AAAA" alt="그림 설명" width="300" />');
    expect(html).toContain('이것은 요약입니다.');
    expect(html).toContain('<math data-display="true">\\frac{1}{2}</math>');
    expect(html).toContain('Mermaid 그림');
    expect(html).toContain('<strong>굵게</strong>');
    expect(html).not.toContain('주석');
    expect(html).toContain('<div class="pv-footnote" id="fn-1"><sup>1</sup> 각주 글</div>');
  });
  it('맨 위 덩어리마다 편집 원문 줄을 답니다(V-5 소스 맵)', () => {
    const source = '---\nid: x-page\ntitle: 가\n---\n\n문단 하나 ^aa\n\n## 제목\n\n둘째 문단\n';
    const lib = buildConvertLibrary({ kb: buildKbIndex([]), read: () => undefined, paths: [] });
    const result = convertPage(source, contextFor(lib, 'content/kb/theory/statistics/x-page.md', { isNew: true, today: TODAY }));
    const lines = result.output.split('\n');
    const headingOut = lines.indexOf('## 제목') + 1;
    expect(sourceLineOf(result.map, headingOut)).toBe(8);
    expect(outputLineOf(result.map, 10)).toBe(lines.indexOf('둘째 문단') + 1);
    const html = renderPreview(result.output, result.map, ctx);
    expect(html).toContain('data-src="8"');
    expect(html).toContain('data-src="10"');
  });
  it('블록 본문과 이미지 이름을 꺼냅니다', () => {
    expect(blockBody('<Block id="summary">\n\n요약\n\n</Block>\n', 'summary')).toBe('\n요약\n');
    expect(blockBody('본문', 'x')).toBeNull();
    expect(imageNames('![[a--b.png|x]] ![[page#^c]] ![[c--d.webp]]')).toEqual(['a--b.png', 'c--d.webp']);
  });
  it('틀은 allow-same-origin 없이 격리되고, 틀의 스크립트·스타일만 CSP 해시로 허용합니다(V-10)', () => {
    expect(FRAME_SANDBOX).not.toContain('allow-same-origin');
    expect(frameDocument()).toContain(`<script>${FRAME_SCRIPT}</script>`);
    expect(frameDocument()).toContain(`<style>${FRAME_STYLE}</style>`);
    expect(FRAME_SCRIPT).not.toContain('${');
    expect(CSP_DIRECTIVES['script-src']).toEqual(["'self'", cspHash(FRAME_SCRIPT)]);
    expect(CSP_DIRECTIVES['style-src']).toEqual(["'self'", cspHash(FRAME_STYLE)]);
    expect(CSP_DIRECTIVES['frame-src']).toEqual(["'none'"]);
  });
});

describe('사이트의 Shiki와 Mermaid(정책 B-26, B-33)', () => {
  it('언어 목록이 설치된 shiki와 같습니다(라이브러리와 같은 판)', () => {
    const expected = new Set(['plaintext', 'txt', 'text', 'plain', 'ansi']);
    for (const lang of bundledLanguagesInfo) {
      expected.add(lang.id.toLowerCase());
      for (const alias of lang.aliases ?? []) expected.add(alias.toLowerCase());
    }
    expect([...SHIKI_LANGUAGES].sort()).toEqual([...expected].sort());
    expect(SHIKI_VERSION).toBe(shikiPackage.version);
  });
  it('Shiki가 모르는 언어는 언어 없이 내고, Mermaid가 읽지 못하면 막습니다', () => {
    const lib = buildConvertLibrary({ kb: buildKbIndex([]), read: () => undefined, paths: [] });
    const page = 'content/kb/theory/statistics/x-page.md';
    const head = '---\nid: x-page\ntitle: 가\ntype: theory\ndescription: 나\nstatus: draft\ndomain: statistics\n---\n\n';
    const unknown = convertPage(`${head}\`\`\`ipython\nx = 1\n\`\`\`\n`, contextFor(lib, page, { isNew: true, today: TODAY }));
    expect(unknown.output).toContain('```\nx = 1\n```');
    expect(unknown.diagnostics.some((item) => item.rule === 'B-26')).toBe(true);
    const mermaid = `${head}\`\`\`mermaid\ngraph TD; A-->\n\`\`\`\n`;
    const checked = convertPage(mermaid, contextFor(lib, page, { isNew: true, today: TODAY, checkMermaid: (code) => (code.includes('A-->') ? 'Parse error' : null) }));
    expect(checked.diagnostics.find((item) => item.rule === 'B-33')).toMatchObject({ level: 'error', line: 10 });
    expect(convertPage(mermaid, contextFor(lib, page, { isNew: true, today: TODAY })).diagnostics.some((item) => item.rule === 'B-33')).toBe(false);
  });
});

