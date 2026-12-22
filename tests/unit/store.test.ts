import { describe, expect, it } from 'vitest';
import { utf8 } from '../../src/core/bytes.ts';
import { loadFromRepoZip } from '../../src/core/source/repo-zip.ts';
import type { LoadedSource } from '../../src/core/source/types.ts';
import { openEditorDB } from '../../src/core/store/db.ts';
import { getSetting, setSetting } from '../../src/core/store/settings.ts';
import {
  deleteSource,
  findMissingContents,
  getActiveSourceId,
  listSources,
  MAX_SOURCES,
  readBlob,
  saveLoadedSource,
  updateVerification,
} from '../../src/core/store/sources.ts';
import { FIXTURE_COMMIT, FIXTURE_REPO, fixtureFiles } from '../helpers/fixture-library.ts';
import { buildGitHubZip } from '../helpers/zip-builder.ts';

let dbCount = 0;
function freshDb() {
  dbCount += 1;
  return openEditorDB({ name: `dsl-editor-test-${dbCount}-${Math.random().toString(36).slice(2)}` });
}

async function loadFixture(extra?: [string, string]): Promise<LoadedSource> {
  const files = fixtureFiles();
  if (extra) files.set(extra[0], utf8(extra[1]));
  return loadFromRepoZip(buildGitHubZip(files, { commit: FIXTURE_COMMIT }), { fileName: 'lib.zip', expectedRepo: FIXTURE_REPO });
}

describe('원문 보관소(IndexedDB)', () => {
  it('원본 묶음과 파일 내용을 저장하고 기준으로 정합니다', async () => {
    const db = await freshDb();
    const loaded = await loadFixture();
    await saveLoadedSource(db, loaded);
    const sources = await listSources(db);
    expect(sources).toHaveLength(1);
    expect(sources[0]).toEqual(loaded.bundle);
    expect(await getActiveSourceId(db)).toBe(loaded.bundle.id);
    const first = loaded.bundle.files[0]!;
    expect(await readBlob(db, first.sha256)).toEqual(loaded.contents.get(first.sha256));
    expect(await findMissingContents(db, loaded.bundle)).toEqual([]);
    db.close();
  });

  it('같은 내용은 한 번만 저장하고, 최근 묶음만 남기며 쓰지 않는 내용을 지웁니다', async () => {
    const db = await freshDb();
    const saved: string[] = [];
    for (let i = 0; i <= MAX_SOURCES; i++) {
      const loaded = await loadFixture([`content/kb/extra-${i}.md`, `다른 내용 ${i}`]);
      await new Promise((resolve) => setTimeout(resolve, 3));
      await saveLoadedSource(db, loaded);
      saved.push(loaded.bundle.id);
    }
    const sources = await listSources(db);
    expect(sources).toHaveLength(MAX_SOURCES);
    expect(sources.some((source) => source.id === saved[0])).toBe(false);
    const blobKeys = await db.getAllKeys('blobs');
    const referenced = new Set(sources.flatMap((source) => source.files.map((file) => file.sha256)));
    expect(new Set(blobKeys)).toEqual(referenced);
    db.close();
  });

  it('기준 묶음을 지우면 가장 최근 묶음이 기준이 되고, 모두 지우면 기준이 없어집니다', async () => {
    const db = await freshDb();
    const a = await loadFixture(['content/kb/a.md', 'a']);
    await saveLoadedSource(db, a);
    await new Promise((resolve) => setTimeout(resolve, 3));
    const b = await loadFixture(['content/kb/b.md', 'b']);
    await saveLoadedSource(db, b);
    await deleteSource(db, b.bundle.id);
    expect(await getActiveSourceId(db)).toBe(a.bundle.id);
    await deleteSource(db, a.bundle.id);
    expect(await getActiveSourceId(db)).toBeNull();
    expect(await db.count('blobs')).toBe(0);
    db.close();
  });

  it('대조 결과를 고쳐 저장합니다', async () => {
    const db = await freshDb();
    const loaded = await loadFixture();
    await saveLoadedSource(db, loaded);
    const updated = await updateVerification(db, loaded.bundle.id, {
      method: 'git-tree',
      checkedAt: new Date().toISOString(),
      matched: loaded.bundle.files.length,
      total: loaded.bundle.files.length,
    });
    expect(updated.verification.method).toBe('git-tree');
    expect((await listSources(db))[0]!.verification.method).toBe('git-tree');
    db.close();
  });

  it('설정은 스키마를 지나야 저장되고, 모양이 틀린 값은 읽지 않습니다', async () => {
    const db = await freshDb();
    await setSetting(db, 'sourceTarget', { owner: 'RonadPansolar', name: 'DataScience_Workflow_Library', ref: 'main' });
    expect(await getSetting(db, 'sourceTarget')).toEqual({ owner: 'RonadPansolar', name: 'DataScience_Workflow_Library', ref: 'main' });
    // @ts-expect-error 일부러 틀린 값
    await expect(setSetting(db, 'sourceTarget', { owner: '', name: 'x' })).rejects.toThrow();
    await db.put('settings', { key: 'lastArchiveExportAt', value: '어제' });
    expect(await getSetting(db, 'lastArchiveExportAt')).toBeUndefined();
    db.close();
  });
});
