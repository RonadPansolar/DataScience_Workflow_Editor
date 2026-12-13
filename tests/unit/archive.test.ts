import { describe, expect, it } from 'vitest';
import { bytesToBase64, decodeUtf8, utf8 } from '../../src/core/bytes.ts';
import { EditorError } from '../../src/core/errors.ts';
import { exportWorkArchive, parseWorkArchive, replaceWithWorkArchive } from '../../src/core/archive/work-archive.ts';
import { loadFromRepoZip } from '../../src/core/source/repo-zip.ts';
import { openEditorDB } from '../../src/core/store/db.ts';
import { setSetting } from '../../src/core/store/settings.ts';
import { listSources, saveLoadedSource } from '../../src/core/store/sources.ts';
import { extractZip } from '../../src/core/zip/read.ts';
import { writeZip } from '../../src/core/zip/write.ts';
import { FIXTURE_COMMIT, FIXTURE_REPO, fixtureFiles } from '../helpers/fixture-library.ts';
import { buildGitHubZip } from '../helpers/zip-builder.ts';

let count = 0;
function freshDb() {
  count += 1;
  return openEditorDB({ name: `dsl-editor-archive-${count}-${Math.random().toString(36).slice(2)}` });
}

async function populatedArchive(version = '0.1.0') {
  const db = await freshDb();
  const loaded = await loadFromRepoZip(buildGitHubZip(fixtureFiles(), { commit: FIXTURE_COMMIT }), { fileName: 'lib.zip', expectedRepo: FIXTURE_REPO });
  await saveLoadedSource(db, loaded);
  await setSetting(db, 'sourceTarget', { owner: 'RonadPansolar', name: 'DataScience_Workflow_Library', ref: 'main' });
  const exported = await exportWorkArchive(db, version, new Date(2026, 11, 13, 9, 5));
  return { db, loaded, exported };
}

/** 작업 보관 파일의 한 파일을 바꿔 다시 zip으로 만듭니다. */
function rewrite(bytes: Uint8Array, change: (files: Map<string, Uint8Array>) => void): Uint8Array {
  const { files } = extractZip(bytes);
  const copy = new Map<string, Uint8Array>(files);
  change(copy);
  return writeZip([...copy].map(([path, data]) => ({ path, data })));
}

async function errorCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof EditorError) return error.code;
    throw error;
  }
}

describe('작업 보관 파일', () => {
  it('내보낸 파일을 다른 브라우저(새 저장소)에서 가져오면 같은 원본 묶음과 설정이 돌아옵니다', async () => {
    const { db, loaded, exported } = await populatedArchive();
    expect(exported.fileName).toBe('dsl-work-archive-2026-12-13-0905.zip');
    expect(exported.manifest.counts.sources).toBe(1);

    const content = await parseWorkArchive(exported.bytes, '0.1.0');
    const other = await freshDb();
    await replaceWithWorkArchive(other, content);
    expect(await listSources(other)).toEqual([loaded.bundle]);
    expect((await other.get('settings', 'activeSourceId'))?.value).toBe(loaded.bundle.id);
    expect((await other.get('settings', 'sourceTarget'))?.value).toEqual({ owner: 'RonadPansolar', name: 'DataScience_Workflow_Library', ref: 'main' });
    expect(await other.count('blobs')).toBe(await db.count('blobs'));
    db.close();
    other.close();
  });

  it('이 브라우저에만 뜻이 있는 설정(영구 저장 기록)은 담지 않고, 가져올 때 받는 쪽의 값을 지킵니다', async () => {
    const { db } = await populatedArchive();
    await setSetting(db, 'persistence', { requestedAt: '2026-12-13T00:00:00.000Z', granted: false });
    const exported = await exportWorkArchive(db, '0.1.0');
    const content = await parseWorkArchive(exported.bytes, '0.1.0');
    expect(content.settings.some((record) => record.key === 'persistence')).toBe(false);

    const other = await freshDb();
    await setSetting(other, 'persistence', { requestedAt: '2026-12-13T01:00:00.000Z', granted: true });
    await replaceWithWorkArchive(other, content);
    expect((await other.get('settings', 'persistence'))?.value).toEqual({ requestedAt: '2026-12-13T01:00:00.000Z', granted: true });
    db.close();
    other.close();
  });

  it('더 새 판의 편집기가 만든 파일은 받지 않습니다', async () => {
    const { db, exported } = await populatedArchive('9.0.0');
    expect(await errorCode(parseWorkArchive(exported.bytes, '0.1.0'))).toBe('archive.newer-editor');
    db.close();
  });

  it('파일 내용이 바뀌면 해시로 잡습니다', async () => {
    const { db, exported } = await populatedArchive();
    const tampered = rewrite(exported.bytes, (files) => {
      const blobs = JSON.parse(decodeUtf8(files.get('stores/blobs.json')!)) as { sha256: string; base64: string }[];
      blobs[0]!.base64 = bytesToBase64(utf8('바꿔치기'));
      files.set('stores/blobs.json', utf8(JSON.stringify(blobs)));
    });
    expect(await errorCode(parseWorkArchive(tampered, '0.1.0'))).toBe('archive.integrity');
    db.close();
  });

  it('묶음이 가리키는 파일 내용이 빠지면 받지 않습니다', async () => {
    const { db, exported } = await populatedArchive();
    const missing = rewrite(exported.bytes, (files) => {
      const blobs = JSON.parse(decodeUtf8(files.get('stores/blobs.json')!)) as unknown[];
      files.set('stores/blobs.json', utf8(JSON.stringify(blobs.slice(1))));
      const manifest = JSON.parse(decodeUtf8(files.get('archive.json')!)) as { counts: { blobs: number } };
      manifest.counts.blobs -= 1;
      files.set('archive.json', utf8(JSON.stringify(manifest)));
    });
    expect(await errorCode(parseWorkArchive(missing, '0.1.0'))).toBe('archive.integrity');
    db.close();
  });

  it('모르는 파일, 모르는 설정, 다른 종류의 zip은 받지 않습니다', async () => {
    const { db, exported } = await populatedArchive();
    const extra = rewrite(exported.bytes, (files) => files.set('stores/evil.js', utf8('alert(1)')));
    expect(await errorCode(parseWorkArchive(extra, '0.1.0'))).toBe('archive.invalid');

    const unknownSetting = rewrite(exported.bytes, (files) => {
      const settings = JSON.parse(decodeUtf8(files.get('stores/settings.json')!)) as unknown[];
      settings.push({ key: 'githubToken', value: 'x' });
      files.set('stores/settings.json', utf8(JSON.stringify(settings)));
      const manifest = JSON.parse(decodeUtf8(files.get('archive.json')!)) as { counts: { settings: number } };
      manifest.counts.settings += 1;
      files.set('archive.json', utf8(JSON.stringify(manifest)));
    });
    expect(await errorCode(parseWorkArchive(unknownSetting, '0.1.0'))).toBe('archive.invalid');

    const notArchive = writeZip([{ path: 'content/a.md', data: utf8('x') }]);
    expect(await errorCode(parseWorkArchive(notArchive, '0.1.0'))).toBe('archive.not-archive');
    const bundleLike = writeZip([{ path: 'archive.json', data: utf8('{"kind":"dsl.change-bundle"}') }]);
    expect(await errorCode(parseWorkArchive(bundleLike, '0.1.0'))).toBe('archive.not-archive');
    db.close();
  });

  it('없는 묶음을 가리키는 기준 설정은 빼고 알립니다', async () => {
    const { db, exported } = await populatedArchive();
    const dangling = rewrite(exported.bytes, (files) => {
      const settings = (JSON.parse(decodeUtf8(files.get('stores/settings.json')!)) as { key: string; value: unknown }[]).map((record) =>
        record.key === 'activeSourceId' ? { ...record, value: 'src-01JF8K2T6Y3Q0000000000000Z' } : record,
      );
      files.set('stores/settings.json', utf8(JSON.stringify(settings)));
    });
    const content = await parseWorkArchive(dangling, '0.1.0');
    expect(content.settings.some((record) => record.key === 'activeSourceId')).toBe(false);
    expect(content.warnings).toHaveLength(1);
    db.close();
  });
});
