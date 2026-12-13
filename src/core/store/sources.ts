import { EditorError } from '../errors.ts';
import { sourceBundleSchema, type LoadedSource, type SourceBundle, type Verification } from '../source/types.ts';
import type { EditorDB, EditorDBSchema } from './db.ts';
import type { IDBPTransaction } from 'idb';

/** 원본 묶음은 최근 것부터 이만큼 남깁니다. 오래된 묶음과 아무도 쓰지 않는 파일 내용은 지웁니다. */
export const MAX_SOURCES = 5;

type WriteTx = IDBPTransaction<EditorDBSchema, ('sources' | 'blobs' | 'settings' | 'bundles')[], 'readwrite'>;

function newestFirst(a: SourceBundle, b: SourceBundle): number {
  return a.loadedAt < b.loadedAt ? 1 : a.loadedAt > b.loadedAt ? -1 : 0;
}

async function removeUnreferencedBlobs(tx: WriteTx, remaining: readonly SourceBundle[]): Promise<number> {
  const referenced = new Set<string>();
  for (const bundle of remaining) for (const file of bundle.files) referenced.add(file.sha256);
  const blobs = tx.objectStore('blobs');
  let removed = 0;
  for (const key of await blobs.getAllKeys()) {
    if (!referenced.has(key)) {
      await blobs.delete(key);
      removed += 1;
    }
  }
  return removed;
}

/** 불러온 묶음과 파일 내용을 한 번에 저장하고, 이 묶음을 기준으로 정합니다. */
export async function saveLoadedSource(db: EditorDB, loaded: LoadedSource): Promise<{ removedSources: string[] }> {
  const bundle = sourceBundleSchema.parse(loaded.bundle);
  for (const file of bundle.files) {
    if (!loaded.contents.has(file.sha256)) {
      throw new EditorError('store.missing', '저장할 파일 내용이 빠져 있습니다.', { details: [file.path] });
    }
  }
  const tx = db.transaction(['sources', 'blobs', 'settings', 'bundles'], 'readwrite');
  const blobs = tx.objectStore('blobs');
  for (const [sha256, bytes] of loaded.contents) {
    if ((await blobs.getKey(sha256)) === undefined) await blobs.put({ sha256, bytes });
  }
  const sources = tx.objectStore('sources');
  await sources.put(bundle);
  await tx.objectStore('settings').put({ key: 'activeSourceId', value: bundle.id });

  // 최근 5개를 남기되, 합쳐지지 않은 편집 묶음이 기준으로 쓰는 원본 묶음은 지우지 않습니다(정책 12.2).
  const inUse = new Set((await tx.objectStore('bundles').getAll()).filter((item) => item.status !== 'merged').map((item) => item.sourceId));
  const all = (await sources.getAll()).sort(newestFirst);
  const dropped = all.slice(MAX_SOURCES).filter((old) => !inUse.has(old.id));
  for (const old of dropped) await sources.delete(old.id);
  if (dropped.length > 0) await removeUnreferencedBlobs(tx, all.filter((item) => !dropped.includes(item)));
  await tx.done;
  return { removedSources: dropped.map((old) => old.id) };
}

export async function listSources(db: EditorDB): Promise<SourceBundle[]> {
  const all = await db.getAll('sources');
  return all.filter((item) => sourceBundleSchema.safeParse(item).success).sort(newestFirst);
}

export async function getSource(db: EditorDB, id: string): Promise<SourceBundle | undefined> {
  const found = await db.get('sources', id);
  return found && sourceBundleSchema.safeParse(found).success ? found : undefined;
}

export async function getActiveSourceId(db: EditorDB): Promise<string | null> {
  const record = await db.get('settings', 'activeSourceId');
  return typeof record?.value === 'string' ? record.value : null;
}

export async function setActiveSource(db: EditorDB, id: string): Promise<void> {
  const found = await db.get('sources', id);
  if (!found) throw new EditorError('store.missing', '그 원본 묶음을 찾지 못했습니다.');
  await db.put('settings', { key: 'activeSourceId', value: id });
}

/** 묶음을 지우고, 다른 묶음이 쓰지 않는 파일 내용도 지웁니다. 기준 묶음이었으면 가장 최근 묶음을 기준으로 바꿉니다. */
export async function deleteSource(db: EditorDB, id: string): Promise<void> {
  const tx = db.transaction(['sources', 'blobs', 'settings'], 'readwrite');
  const sources = tx.objectStore('sources');
  await sources.delete(id);
  const remaining = (await sources.getAll()).sort(newestFirst);
  await removeUnreferencedBlobs(tx, remaining);
  const settings = tx.objectStore('settings');
  const active = await settings.get('activeSourceId');
  if (active?.value === id) {
    const next = remaining[0];
    if (next) await settings.put({ key: 'activeSourceId', value: next.id });
    else await settings.delete('activeSourceId');
  }
  await tx.done;
}

export async function updateVerification(db: EditorDB, id: string, verification: Verification): Promise<SourceBundle> {
  const tx = db.transaction('sources', 'readwrite');
  const found = await tx.store.get(id);
  if (!found) throw new EditorError('store.missing', '그 원본 묶음을 찾지 못했습니다.');
  const updated = sourceBundleSchema.parse({ ...found, verification });
  await tx.store.put(updated);
  await tx.done;
  return updated;
}

export async function readBlob(db: EditorDB, sha256: string): Promise<Uint8Array | undefined> {
  return (await db.get('blobs', sha256))?.bytes;
}

/** 묶음이 가리키는데 저장소에 없는 파일 내용의 경로 목록. */
export async function findMissingContents(db: EditorDB, bundle: SourceBundle): Promise<string[]> {
  const tx = db.transaction('blobs', 'readonly');
  const missing: string[] = [];
  for (const file of bundle.files) {
    if ((await tx.store.getKey(file.sha256)) === undefined) missing.push(file.path);
  }
  await tx.done;
  return missing;
}
