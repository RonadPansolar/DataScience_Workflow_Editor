import { mergedAfterExport } from '../../src/app/edit-actions.ts';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import { draftBacklog } from '../../src/app/save-status.ts';
import { exportWorkArchive, parseWorkArchive, replaceWithWorkArchive } from '../../src/core/archive/work-archive.ts';
import { decodeUtf8, utf8 } from '../../src/core/bytes.ts';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { buildConvertLibrary } from '../../src/core/convert/context.ts';
import { reversePage } from '../../src/core/convert/reverse.ts';
import { exportBundle, planBundle } from '../../src/core/edit/export.ts';
import { checkMainForBundle } from '../../src/core/edit/main-check.ts';
import { bundleFromChangeZip, readCheckReport } from '../../src/core/edit/restore.ts';
import {
  closeExportedBundle,
  closeMergedBundles,
  createBundle,
  deleteBundle,
  getOriginal,
  listBundles,
  listDrafts,
  putRestoredBundle,
  rebaseBundle,
  recordExport,
  saveDraft,
} from '../../src/core/edit/store.ts';
import { EditorError } from '../../src/core/errors.ts';
import { loadLibraryData } from '../../src/core/library/load.ts';
import { loadFromRepoZip } from '../../src/core/source/repo-zip.ts';
import type { LoadedSource } from '../../src/core/source/types.ts';
import { openEditorDB, type EditorDB } from '../../src/core/store/db.ts';
import { listSources, saveLoadedSource } from '../../src/core/store/sources.ts';
import { extractZip } from '../../src/core/zip/read.ts';
import { writeZip } from '../../src/core/zip/write.ts';
import { FIXTURE_COMMIT, FIXTURE_REPO, fixtureFiles, mockGitHub } from '../helpers/fixture-library.ts';
import { buildGitHubZip } from '../helpers/zip-builder.ts';

// 3단계: 편집 묶음, 초안, 반영 zip 내보내기, 다시 가져오기, 합쳐짐, 기준 옮기기, 작업 보관 2판
// (데이터베이스 편집기 정책 2절·11절·12.1~12.3·12.9·12.10)

const PAGE = 'content/kb/theory/statistics/data-types.mdx';
const TODAY = '2026-12-13';
const NOW = new Date(2026, 11, 13, 10, 30);

let count = 0;
function freshDb(): Promise<EditorDB> {
  count += 1;
  return openEditorDB({ name: `dsl-editor-edit-${count}-${Math.random().toString(36).slice(2)}` });
}

async function loadFixture(files = fixtureFiles(), commit: string | null = FIXTURE_COMMIT): Promise<LoadedSource> {
  return loadFromRepoZip(buildGitHubZip(files, { commit }), { fileName: 'lib.zip', expectedRepo: FIXTURE_REPO });
}

async function libraryOf(loaded: LoadedSource) {
  const sha = new Map(loaded.bundle.files.map((file) => [file.path, file.sha256]));
  const read = (path: string) => {
    const key = sha.get(path);
    return key ? loaded.contents.get(key) : undefined;
  };
  const data = await loadLibraryData(loaded.bundle, async (key) => loaded.contents.get(key));
  return { read, data, library: buildConvertLibrary({ kb: data.kb, read, paths: loaded.bundle.files.map((file) => file.path) }) };
}

async function setup() {
  const db = await freshDb();
  const loaded = await loadFixture();
  await saveLoadedSource(db, loaded);
  const lib = await libraryOf(loaded);
  const bundle = await createBundle(db, { name: '데이터 유형 다듬기', summary: 'data-types', source: loaded.bundle, now: NOW });
  const page = lib.data.kb.byPath.get(PAGE)!;
  const canonical = reversePage(page.text, { fileId: 'data-types', index: lib.library.index }).source;
  const fileSha = loaded.bundle.files.find((file) => file.path === PAGE)!.sha256;
  return { db, loaded, lib, bundle, canonical, fileSha };
}

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof EditorError) return error.code;
    throw error;
  }
}

describe('편집 묶음과 초안', () => {
  it('묶음을 만들면 지금 묶음이 되고, 초안은 한 페이지를 열린 묶음 하나에만 둡니다', async () => {
    const { db, loaded, bundle, canonical, fileSha } = await setup();
    expect(bundle).toMatchObject({ status: 'editing', sourceId: loaded.bundle.id, baseCommit: FIXTURE_COMMIT, repo: 'RonadPansolar/DataScience_Workflow_Library' });
    expect((await db.get('settings', 'activeBundleId'))?.value).toBe(bundle.id);
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source: `${canonical}\n더한 문단\n`, baseSha256: fileSha, isNew: false });
    // 두 번째 저장은 처음 기준을 그대로 둡니다.
    const again = await saveDraft(db, { bundleId: bundle.id, path: PAGE, source: `${canonical}\n고친 문단\n`, baseSha256: 'f'.repeat(64), isNew: false });
    expect(again.baseSha256).toBe(fileSha);
    expect(await listDrafts(db, bundle.id)).toHaveLength(1);

    const other = await createBundle(db, { name: '다른 묶음', summary: 'other', source: loaded.bundle });
    expect(await codeOf(saveDraft(db, { bundleId: other.id, path: PAGE, source: 'x', baseSha256: fileSha, isNew: false }))).toBe('edit.locked');
    await deleteBundle(db, bundle.id);
    expect(await listDrafts(db, bundle.id)).toEqual([]);
    expect((await db.get('settings', 'activeBundleId'))?.value).toBe(other.id);
    // 앞 묶음을 버리면 잠금이 풀립니다.
    await saveDraft(db, { bundleId: other.id, path: PAGE, source: 'x', baseSha256: fileSha, isNew: false });
    db.close();
  });

  it('편집 묶음이 기준으로 쓰는 원본 묶음은 최근 5개가 넘어도 지우지 않습니다', async () => {
    const db = await freshDb();
    const first = await loadFixture();
    await saveLoadedSource(db, first);
    await createBundle(db, { name: '오래 걸리는 묶음', summary: 'long-running', source: first.bundle });
    for (let i = 0; i < 6; i++) {
      const files = fixtureFiles();
      files.set('content/kb/theory/statistics/extra.md', utf8(`---\nid: extra\n---\n${i}\n`));
      await saveLoadedSource(db, await loadFixture(files, `${'c0ffee0'.repeat(5)}${String(i).padStart(5, '0')}`.slice(0, 40)));
    }
    const ids = (await listSources(db)).map((source) => source.id);
    expect(ids).toHaveLength(6);
    expect(ids).toContain(first.bundle.id);
    db.close();
  });
});

describe('반영 zip 내보내기(정책 12.1, 12.9)', () => {
  it('초안을 변환해 반영 zip을 만들고, 받는 쪽 검사를 통과하며 편집 원문이 들어 있습니다', async () => {
    const { db, loaded, lib, bundle, canonical, fileSha } = await setup();
    const source = `${canonical.replace(/\n*$/, '')}\n\n편집기에서 더한 문단입니다.\n`;
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source, baseSha256: fileSha, isNew: false });
    const plan = await planBundle({ drafts: await listDrafts(db, bundle.id), source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
    expect(plan.checks.errors).toBe(0);
    expect(plan.files).toEqual([expect.objectContaining({ action: 'modify', path: PAGE })]);
    expect(plan.pages[0]).toMatchObject({ unchanged: false, normalizedOnly: false, conflict: false });

    const written = await exportBundle({ bundle, plan, source: loaded.bundle, editorVersion: '1.0.0', applicable: true, now: NOW });
    expect(written.fileName).toBe('content-2026-12-13-data-types.zip');
    const read = await readChangeBundle(written.bytes, '1.0.0');
    expect(read.manifest).toMatchObject({ applicable: true, branch: 'content/2026-12-13-data-types', base: { commit: FIXTURE_COMMIT, ref: 'main' } });
    expect(read.manifest.files[0]).toMatchObject({ action: 'modify', path: PAGE, baseSha256: fileSha });
    expect(decodeUtf8(read.files.get(PAGE)!)).toContain('편집기에서 더한 문단입니다.');
    expect(decodeUtf8(read.originals.get(PAGE)!)).toBe(source);
    expect(read.manifest.pullRequest.body).toContain('편집 묶음("데이터 유형 다듬기")');
    db.close();
  });

  it('바꾼 것이 없으면 내보내지 않고, 차단이 있으면 검토용 zip만 만듭니다', async () => {
    const { db, loaded, lib, bundle, canonical, fileSha } = await setup();
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source: canonical, baseSha256: fileSha, isNew: false });
    const same = await planBundle({ drafts: await listDrafts(db, bundle.id), source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
    expect(same.pages[0]).toMatchObject({ unchanged: true });
    expect(same.files).toEqual([]);
    expect(await codeOf(exportBundle({ bundle, plan: same, source: loaded.bundle, editorVersion: '1.0.0', applicable: true }))).toBe('edit.no-changes');

    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source: `${canonical}\n[[없는-페이지]]\n`, baseSha256: fileSha, isNew: false });
    const broken = await planBundle({ drafts: await listDrafts(db, bundle.id), source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
    expect(broken.checks.errors).toBe(1);
    expect(broken.checks.items[0]).toMatchObject({ level: 'error', rule: 'L-2', path: PAGE });
    expect(await codeOf(exportBundle({ bundle, plan: broken, source: loaded.bundle, editorVersion: '1.0.0', applicable: true }))).toBe('edit.blocked');
    const review = await exportBundle({ bundle, plan: broken, source: loaded.bundle, editorVersion: '1.0.0', applicable: false });
    expect((await readChangeBundle(review.bytes, '1.0.0')).manifest).toMatchObject({ applicable: false, checks: { errors: 1 } });
    db.close();
  });

  it('저장소 파일이 정규형이 아니면, 내용을 바꾸지 않은 초안도 "정규화만"으로 담습니다', async () => {
    const db = await freshDb();
    const files = fixtureFiles();
    files.set(PAGE, utf8('---\nid: data-types\ntype: theory\ntitle: 데이터 유형\ndescription: 변수를 측정 수준으로 나눕니다.\nstatus: published\ndomain: statistics\ncreated: 2026-12-01\n---\n\n## 명목형\n\n범주에 **이름**만 붙인 변수입니다.\n'));
    const loaded = await loadFixture(files);
    await saveLoadedSource(db, loaded);
    const lib = await libraryOf(loaded);
    const bundle = await createBundle(db, { name: '정규화', summary: 'normalize', source: loaded.bundle });
    const page = lib.data.kb.byPath.get(PAGE)!;
    const canonical = reversePage(page.text, { fileId: 'data-types', index: lib.library.index }).source;
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source: canonical, baseSha256: loaded.bundle.files.find((file) => file.path === PAGE)!.sha256, isNew: false });
    const plan = await planBundle({ drafts: await listDrafts(db, bundle.id), source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
    expect(plan.pages[0]).toMatchObject({ unchanged: false, normalizedOnly: true });
    const written = await exportBundle({ bundle, plan, source: loaded.bundle, editorVersion: '1.0.0', applicable: true, now: NOW });
    expect(written.manifest.pullRequest.body).toContain(`\`${PAGE}\` (정규화만)`);
    db.close();
  });

  it('초안의 기준이 묶음의 기준과 다르면 충돌로 막습니다(정책 12.3)', async () => {
    const { db, loaded, lib, bundle, canonical } = await setup();
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source: `${canonical}\n더함\n`, baseSha256: '0'.repeat(64), isNew: false });
    const plan = await planBundle({ drafts: await listDrafts(db, bundle.id), source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
    expect(plan.pages[0]?.conflict).toBe(true);
    expect(plan.checks.items[0]).toMatchObject({ rule: '12.3', level: 'error' });
    db.close();
  });
});

describe('합쳐짐과 보관 원문(정책 2절, 12.1)', () => {
  it('합쳐진 뒤 main이 더 바뀌면 관리자가 닫고, 내보낸 뒤 다시 고친 묶음은 닫지 않습니다', async () => {
    const { db, loaded, lib, bundle, canonical, fileSha } = await setup();
    const save = (text: string) => saveDraft(db, { bundleId: bundle.id, path: PAGE, source: `${canonical}\n${text}\n`, baseSha256: fileSha, isNew: false });
    const send = async () => {
      const plan = await planBundle({ drafts: await listDrafts(db, bundle.id), source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
      await recordExport(db, (await listBundles(db))[0]!, { branch: 'content/x', files: [{ path: PAGE, sha256: 'a'.repeat(64) }], originals: plan.originals, converter: '1.0.0' });
    };
    await save('처음');
    expect(await closeExportedBundle(db, bundle.id)).toBeNull();
    await send();
    await save('내보낸 뒤 고침');
    expect(await closeExportedBundle(db, bundle.id)).toBeNull();
    expect(await listDrafts(db, bundle.id)).toHaveLength(1);
    await send();
    const exported = (await listBundles(db))[0]!;
    const at = (ms: number) => new Date(Date.parse(exported.exportedAt!) + ms).toISOString();
    const pr = { number: 7, state: 'merged' as const, mergedAt: at(1000), url: 'https://github.com/a/b/pull/7', title: 't' };
    expect(mergedAfterExport(exported, pr)).toBe(true);
    // 다시 내보냈는데 새 Pull Request가 아직 없으면, 찾은 것은 옛 Pull Request입니다.
    expect(mergedAfterExport(exported, { ...pr, mergedAt: at(-1000) })).toBe(false);
    expect(mergedAfterExport(exported, { ...pr, state: 'open', mergedAt: null })).toBe(false);
    expect((await closeExportedBundle(db, bundle.id))?.status).toBe('merged');
    expect(await listDrafts(db, bundle.id)).toEqual([]);
    expect((await getOriginal(db, PAGE))?.state).toBe('applied');
    db.close();
  });

  it('내보낸 출력이 모두 들어온 main을 불러오면 묶음이 합쳐짐이 되고 보관 원문이 반영됨이 됩니다', async () => {
    const { db, loaded, lib, bundle, canonical, fileSha } = await setup();
    const source = `${canonical.replace(/\n*$/, '')}\n\n합칠 문단입니다.\n`;
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source, baseSha256: fileSha, isNew: false });
    const plan = await planBundle({ drafts: await listDrafts(db, bundle.id), source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
    const written = await exportBundle({ bundle, plan, source: loaded.bundle, editorVersion: '1.0.0', applicable: true, now: NOW });
    const files = written.manifest.files.flatMap((file) => (file.action === 'delete' ? [] : [{ path: file.path, sha256: file.sha256 }]));
    await recordExport(db, bundle, { branch: written.manifest.branch, files, originals: plan.originals, converter: '1.0.0' });
    expect((await getOriginal(db, PAGE))?.state).toBe('exported');

    // 아직 합치지 않은 main: 그대로
    expect(await closeMergedBundles(db, loaded.bundle)).toEqual([]);
    // 합친 main
    const mergedFiles = fixtureFiles();
    mergedFiles.set(PAGE, plan.files[0]!.data!);
    const merged = await loadFixture(mergedFiles, 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee02');
    const closed = await closeMergedBundles(db, merged.bundle);
    expect(closed.map((item) => item.id)).toEqual([bundle.id]);
    expect((await listBundles(db))[0]?.status).toBe('merged');
    expect(await listDrafts(db, bundle.id)).toEqual([]);
    const kept = await getOriginal(db, PAGE);
    expect(kept).toMatchObject({ state: 'applied', source, outputSha256: merged.bundle.files.find((file) => file.path === PAGE)!.sha256 });
    // 합쳐진 묶음에는 더 쓸 수 없습니다.
    expect(await codeOf(saveDraft(db, { bundleId: bundle.id, path: PAGE, source: 'x', baseSha256: null, isNew: false }))).toBe('edit.closed');
    db.close();
  });
});

describe('다시 가져오기와 검사 보고서(정책 11절, 12.9, 12.10)', () => {
  it('반영 zip의 편집 원문으로 편집 묶음과 초안을 되살립니다', async () => {
    const { db, loaded, lib, bundle, canonical, fileSha } = await setup();
    const source = `${canonical}\n되살릴 문단\n`;
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source, baseSha256: fileSha, isNew: false });
    const plan = await planBundle({ drafts: await listDrafts(db, bundle.id), source: loaded.bundle, read: lib.read, library: lib.library, today: TODAY });
    const written = await exportBundle({ bundle, plan, source: loaded.bundle, editorVersion: '1.0.0', applicable: true, now: NOW });
    const read = await readChangeBundle(written.bytes, '1.0.0');

    const restored = bundleFromChangeZip(read, loaded.bundle.id, NOW);
    expect(restored.bundle).toMatchObject({ id: bundle.id, name: bundle.name, summary: 'data-types', status: 'exported', baseCommit: FIXTURE_COMMIT });
    expect(restored.drafts).toEqual([expect.objectContaining({ path: PAGE, source, baseSha256: fileSha, isNew: false })]);

    const other = await freshDb();
    await saveLoadedSource(other, loaded);
    expect((await putRestoredBundle(other, restored.bundle, restored.drafts)).existed).toBe(false);
    expect(await listDrafts(other, bundle.id)).toHaveLength(1);
    expect((await putRestoredBundle(other, restored.bundle, restored.drafts)).existed).toBe(true);
    db.close();
    other.close();
  });

  it('check-report.json과 그것이 든 산출물 zip을 읽고, 모양이 틀리면 거부합니다', () => {
    const report = { schema: 1, ok: false, generatedAt: '2026-12-13T12:00:00.000Z', commit: 'a'.repeat(40), errors: [{ file: PAGE, line: 3, message: '링크가 깨졌습니다.' }], warnings: [] };
    expect(readCheckReport(utf8(JSON.stringify(report)))).toMatchObject({ ok: false, errors: [{ file: PAGE }] });
    const zip = writeZip([{ path: 'check-report/check-report.json', data: utf8(JSON.stringify({ ...report, ok: true, errors: [] })) }]);
    expect(readCheckReport(zip).ok).toBe(true);
    expect(() => readCheckReport(utf8('{"schema": 2}'))).toThrow(EditorError);
    expect(() => readCheckReport(utf8('not json'))).toThrow(/JSON 아님/);
    expect(() => readCheckReport(writeZip([{ path: 'other.txt', data: utf8('x') }]))).toThrow(/check-report.json이 없습니다/);
  });
});

describe('기준 옮기기와 내보내기 직전 main 확인(정책 12.3, 로드맵 정책안 18.1)', () => {
  it('묶음의 파일이 main에서 바뀌지 않았으면 기준을 옮기고, 바뀌었으면 동의할 때만 옮깁니다', async () => {
    const { db, loaded, bundle, canonical, fileSha } = await setup();
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source: canonical, baseSha256: fileSha, isNew: false });
    const quiet = fixtureFiles();
    quiet.set('content/kb/steps/du/du-explore-data.mdx', utf8('---\nid: du-explore-data\n---\n바뀐 다른 페이지\n'));
    const quietSource = await loadFixture(quiet, 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee03');
    await saveLoadedSource(db, quietSource);
    const moved = await rebaseBundle(db, bundle.id, quietSource.bundle);
    expect(moved).toMatchObject({ conflicts: [], bundle: { sourceId: quietSource.bundle.id, baseCommit: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee03' } });

    const busy = fixtureFiles();
    busy.set(PAGE, utf8('---\nid: data-types\n---\nmain에서 바뀜\n'));
    const busySource = await loadFixture(busy, 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee04');
    await saveLoadedSource(db, busySource);
    expect(await codeOf(rebaseBundle(db, bundle.id, busySource.bundle))).toBe('edit.blocked');
    const forced = await rebaseBundle(db, bundle.id, busySource.bundle, { acceptConflicts: true });
    expect(forced.conflicts).toEqual([PAGE]);
    const [draft] = await listDrafts(db, bundle.id);
    expect(draft?.baseSha256).toBe(busySource.bundle.files.find((file) => file.path === PAGE)!.sha256);
    expect(draft?.source).toBe(canonical);
    void loaded;
    db.close();
  });

  it('main이 그대로면 API를 한 번, 움직였으면 새 트리로 묶음의 파일만 대조합니다', async () => {
    const loaded = await loadFixture();
    const same = mockGitHub(fixtureFiles());
    expect(await checkMainForBundle(loaded.bundle, [{ path: PAGE, action: 'modify' }], { fetch: same.fetchFn })).toEqual({ latest: FIXTURE_COMMIT, moved: false, conflicts: [] });
    expect(same.calls).toHaveLength(1);

    const files = fixtureFiles();
    files.set(PAGE, utf8('main에서 바뀜'));
    const moved = mockGitHub(files, { commit: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee05' });
    const result = await checkMainForBundle(
      loaded.bundle,
      [
        { path: PAGE, action: 'modify' },
        { path: 'content/kb/steps/du/du-explore-data.mdx', action: 'modify' },
        { path: 'content/kb/theory/new-page.md', action: 'add' },
      ],
      { fetch: moved.fetchFn },
    );
    expect(result).toEqual({ latest: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee05', moved: true, conflicts: [PAGE] });
    expect(moved.calls).toHaveLength(2);
  });
});

describe('원문 보관소 판 올리기', () => {
  it('1판(1·2단계) 저장소를 3판으로 올려도 원본 묶음과 설정이 남고 편집·이미지·스냅숏 저장소가 생깁니다', async () => {
    const name = `dsl-editor-upgrade-${Math.random().toString(36).slice(2)}`;
    const loaded = await loadFixture();
    const v1 = await openDB(name, 1, {
      upgrade(database) {
        database.createObjectStore('sources', { keyPath: 'id' }).createIndex('loadedAt', 'loadedAt');
        database.createObjectStore('blobs', { keyPath: 'sha256' });
        database.createObjectStore('settings', { keyPath: 'key' });
      },
    });
    await v1.put('sources', loaded.bundle);
    await v1.put('settings', { key: 'activeSourceId', value: loaded.bundle.id });
    v1.close();
    const db = await openEditorDB({ name });
    expect(db.version).toBe(3);
    expect([...db.objectStoreNames].sort()).toEqual(['assets', 'blobs', 'bundles', 'drafts', 'originals', 'settings', 'snapshots', 'sources']);
    expect((await listSources(db)).map((source) => source.id)).toEqual([loaded.bundle.id]);
    expect((await db.get('settings', 'activeSourceId'))?.value).toBe(loaded.bundle.id);
    db.close();
  });
});

describe('작업 보관 파일 3판과 초안 알림(정책 12.2)', () => {
  it('편집 묶음, 초안, 보관 원문을 담아 옮기고, 1판 파일도 그대로 가져옵니다', async () => {
    const { db, bundle, canonical, fileSha } = await setup();
    await saveDraft(db, { bundleId: bundle.id, path: PAGE, source: `${canonical}\n옮길 초안\n`, baseSha256: fileSha, isNew: false });
    const exported = await exportWorkArchive(db, '1.0.0', NOW);
    expect(exported.manifest).toMatchObject({ schemaVersion: 3, counts: { bundles: 1, drafts: 1, originals: 0, assets: 0 } });
    const content = await parseWorkArchive(exported.bytes, '1.0.0');
    const other = await freshDb();
    await replaceWithWorkArchive(other, content);
    expect(await listBundles(other)).toEqual(await listBundles(db));
    expect((await listDrafts(other, bundle.id))[0]?.source).toContain('옮길 초안');
    expect((await other.get('settings', 'activeBundleId'))?.value).toBe(bundle.id);

    // 1판: 편집 저장소 파일 없이 manifest가 schemaVersion 1
    const { files } = extractZip(exported.bytes);
    const manifest = JSON.parse(decodeUtf8(files.get('archive.json')!)) as { schemaVersion: number; counts: Record<string, number> };
    manifest.schemaVersion = 1;
    delete manifest.counts.bundles;
    delete manifest.counts.drafts;
    delete manifest.counts.originals;
    delete manifest.counts.assets;
    const settings = (JSON.parse(decodeUtf8(files.get('stores/settings.json')!)) as { key: string }[]).filter((record) => record.key !== 'activeBundleId');
    manifest.counts.settings = settings.length;
    const v1 = writeZip([
      { path: 'archive.json', data: utf8(JSON.stringify(manifest)) },
      { path: 'stores/settings.json', data: utf8(JSON.stringify(settings)) },
      { path: 'stores/sources.json', data: files.get('stores/sources.json')! },
      { path: 'stores/blobs.json', data: files.get('stores/blobs.json')! },
    ]);
    const old = await parseWorkArchive(v1, '1.0.0');
    expect(old).toMatchObject({ bundles: [], drafts: [], originals: [] });
    expect(old.sources).toHaveLength(1);
    db.close();
    other.close();
  });

  it('마지막 작업 보관 파일 뒤에 바뀐 초안만 셉니다', () => {
    const drafts = [{ updatedAt: '2026-12-01T00:00:00.000Z' }, { updatedAt: '2026-12-10T00:00:00.000Z' }];
    expect(draftBacklog(drafts, null)).toEqual({ unexported: 2, oldestAt: '2026-12-01T00:00:00.000Z' });
    expect(draftBacklog(drafts, '2026-12-05T00:00:00.000Z')).toEqual({ unexported: 1, oldestAt: '2026-12-10T00:00:00.000Z' });
    expect(draftBacklog(drafts, '2026-12-11T00:00:00.000Z')).toEqual({ unexported: 0, oldestAt: null });
  });
});
