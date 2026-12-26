import { EditorError } from '../errors.ts';
import type { SourceBundle } from '../source/types.ts';
import type { IDBPTransaction } from 'idb';
import type { EditorDB, EditorDBSchema } from '../store/db.ts';
import { ulid } from '../ulid.ts';
import { sha256Hex } from '../hash.ts';
import {
  draftAssetSchema,
  draftKey,
  draftSchema,
  editBundleSchema,
  keptOriginalSchema,
  snapshotSchema,
  SNAPSHOT_KEEP_MS,
  type CheckReport,
  type Draft,
  type DraftAsset,
  type DraftKind,
  type EditBundle,
  type KeptOriginal,
  type Snapshot,
} from './types.ts';

// 편집 묶음·초안·이미지 초안·스냅숏·보관 원문을 원문 보관소(IndexedDB)에 두는 일(정책 12.1, 12.2, 7.3, 2절).

export async function listBundles(db: EditorDB): Promise<EditBundle[]> {
  const all = await db.getAll('bundles');
  return all.filter((item) => editBundleSchema.safeParse(item).success).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function getBundle(db: EditorDB, id: string): Promise<EditBundle | undefined> {
  const found = await db.get('bundles', id);
  return found && editBundleSchema.safeParse(found).success ? found : undefined;
}

export interface NewBundle {
  readonly name: string;
  readonly summary: string;
  readonly source: SourceBundle;
  readonly now?: Date;
}

/** 편집 묶음을 만들고 지금 묶음으로 정합니다(정책 12.1 "만들기"). */
export async function createBundle(db: EditorDB, input: NewBundle): Promise<EditBundle> {
  const now = (input.now ?? new Date()).toISOString();
  const bundle = editBundleSchema.parse({
    id: `bnd-${ulid()}`,
    name: input.name.trim(),
    summary: input.summary,
    kind: 'content',
    sourceId: input.source.id,
    repo: `${input.source.repo.owner}/${input.source.repo.name}`,
    ref: input.source.ref,
    baseCommit: input.source.commit,
    createdAt: now,
    updatedAt: now,
    status: 'editing',
    exportedAt: null,
    exported: null,
    branch: null,
    prNumber: null,
    report: null,
  });
  const tx = db.transaction(['bundles', 'settings'], 'readwrite');
  await tx.objectStore('bundles').put(bundle);
  await tx.objectStore('settings').put({ key: 'activeBundleId', value: bundle.id });
  await tx.done;
  return bundle;
}

export async function updateBundle(db: EditorDB, id: string, patch: Partial<Pick<EditBundle, 'name' | 'summary' | 'prNumber' | 'report' | 'status'>>): Promise<EditBundle> {
  const found = await getBundle(db, id);
  if (!found) throw new EditorError('store.missing', '그 편집 묶음을 찾지 못했습니다.');
  const updated = editBundleSchema.parse({ ...found, ...patch, updatedAt: new Date().toISOString() });
  await db.put('bundles', updated);
  return updated;
}

export async function setReport(db: EditorDB, id: string, report: CheckReport): Promise<EditBundle> {
  return updateBundle(db, id, { report: { importedAt: new Date().toISOString(), data: report } });
}

export async function listDrafts(db: EditorDB, bundleId: string): Promise<Draft[]> {
  const all = await db.getAllFromIndex('drafts', 'bundleId', bundleId);
  return all.filter((item) => draftSchema.safeParse(item).success).sort((a, b) => (a.path < b.path ? -1 : 1));
}

export async function getDraft(db: EditorDB, bundleId: string, path: string): Promise<Draft | undefined> {
  return db.get('drafts', draftKey(bundleId, path));
}

export interface DraftInput {
  readonly bundleId: string;
  readonly path: string;
  readonly source: string;
  readonly baseSha256: string | null;
  readonly isNew: boolean;
  readonly kind?: DraftKind;
  readonly renamedFrom?: string;
  readonly baseSource?: string;
}

export interface AssetInput {
  readonly bundleId: string;
  readonly path: string;
  readonly data: Uint8Array;
  readonly type: string;
  readonly baseSha256: string | null;
  readonly deleted?: boolean;
  readonly renamedFrom?: string;
}

type EditTx = ReturnType<typeof editTx>;

function editTx(db: EditorDB) {
  return db.transaction(['bundles', 'drafts', 'assets'], 'readwrite');
}

async function openBundle(tx: EditTx, bundleId: string): Promise<EditBundle> {
  const bundle = await tx.objectStore('bundles').get(bundleId);
  if (!bundle) throw new EditorError('store.missing', '편집 묶음을 찾지 못했습니다. 편집 묶음 화면에서 새 묶음을 만드세요.');
  if (bundle.status === 'merged') throw new EditorError('edit.closed', '합쳐진 편집 묶음에는 더 고칠 수 없습니다. 새 편집 묶음을 만드세요.');
  return bundle;
}

/** 한 경로는 열린 편집 묶음 하나에만 들어갑니다(12.1 "잠금"). */
async function checkLock(tx: EditTx, bundleId: string, path: string, store: 'drafts' | 'assets'): Promise<void> {
  const others = await tx.objectStore(store).index('path').getAll(path);
  for (const other of others) {
    if (other.bundleId === bundleId) continue;
    const owner = await tx.objectStore('bundles').get(other.bundleId);
    if (owner && owner.status !== 'merged') {
      throw new EditorError('edit.locked', `${path.split('/').pop()}은 다른 편집 묶음 "${owner.name}"에서 고치고 있습니다. 한 파일은 편집 묶음 하나에만 들어갑니다.`, {
        details: [path],
      });
    }
  }
}

async function putDraft(tx: EditTx, input: DraftInput, now: string, replace: boolean): Promise<Draft> {
  await checkLock(tx, input.bundleId, input.path, 'drafts');
  const previous = replace ? undefined : await tx.objectStore('drafts').get(draftKey(input.bundleId, input.path));
  const kind = input.kind ?? previous?.kind;
  const renamedFrom = previous?.renamedFrom ?? input.renamedFrom;
  const baseSource = previous ? previous.baseSource : input.baseSource;
  const draft = draftSchema.parse({
    key: draftKey(input.bundleId, input.path),
    bundleId: input.bundleId,
    path: input.path,
    source: input.source,
    baseSha256: previous ? previous.baseSha256 : input.baseSha256,
    isNew: previous ? previous.isNew : input.isNew,
    updatedAt: now,
    ...(kind && kind !== 'page' ? { kind } : {}),
    ...(renamedFrom ? { renamedFrom } : {}),
    ...(baseSource !== undefined ? { baseSource } : {}),
  });
  await tx.objectStore('drafts').put(draft);
  return draft;
}

/** 이미지 바이트와 해시. 해시는 트랜잭션을 열기 전에 구합니다(기다리는 동안 IndexedDB 트랜잭션이 닫히므로). */
async function hashAssets(inputs: readonly AssetInput[]): Promise<Map<AssetInput, { data: Uint8Array; sha256: string }>> {
  const hashed = new Map<AssetInput, { data: Uint8Array; sha256: string }>();
  for (const input of inputs) {
    const data = input.deleted ? new Uint8Array(0) : input.data;
    hashed.set(input, { data, sha256: await sha256Hex(data) });
  }
  return hashed;
}

async function putAsset(tx: EditTx, input: AssetInput, hashed: { data: Uint8Array; sha256: string }, now: string): Promise<DraftAsset> {
  await checkLock(tx, input.bundleId, input.path, 'assets');
  const previous = await tx.objectStore('assets').get(draftKey(input.bundleId, input.path));
  const { data } = hashed;
  const asset = draftAssetSchema.parse({
    key: draftKey(input.bundleId, input.path),
    bundleId: input.bundleId,
    path: input.path,
    data,
    sha256: hashed.sha256,
    size: data.byteLength,
    type: input.type,
    baseSha256: previous ? previous.baseSha256 : input.baseSha256,
    deleted: input.deleted ?? false,
    ...((previous?.renamedFrom ?? input.renamedFrom) ? { renamedFrom: previous?.renamedFrom ?? input.renamedFrom } : {}),
    updatedAt: now,
  });
  await tx.objectStore('assets').put(asset);
  return asset;
}

async function touchBundle(tx: EditTx, bundle: EditBundle, now: string): Promise<void> {
  await tx.objectStore('bundles').put({ ...bundle, updatedAt: now, status: bundle.status === 'exported' ? 'editing' : bundle.status });
}

/** 초안 저장(정책 12.2 자동 저장). 한 페이지는 열린 편집 묶음 하나에만 들어갑니다(12.1 "잠금"). */
export async function saveDraft(db: EditorDB, input: DraftInput): Promise<Draft> {
  // 해시를 미리 구할 일이 없어 트랜잭션 안에서 기다리는 것은 IndexedDB 요청뿐입니다.
  const tx = editTx(db);
  const bundle = await openBundle(tx, input.bundleId);
  const now = new Date().toISOString();
  const draft = await putDraft(tx, input, now, false);
  await touchBundle(tx, bundle, now);
  await tx.done;
  return draft;
}

export interface DraftChanges {
  readonly drafts?: readonly DraftInput[];
  /** 기준을 다시 잡아(baseSha256·isNew·baseSource를 입력대로) 쓰는 초안 */
  readonly replaceDrafts?: readonly DraftInput[];
  readonly removeDrafts?: readonly string[];
  readonly assets?: readonly AssetInput[];
  readonly removeAssets?: readonly string[];
}

/**
 * 여러 파일을 한 번에 바꿉니다(새 페이지, id 바꾸기, 폴더 옮기기, 지우기, 이미지 넣기 — 정책 12.4, 7.3).
 * 하나라도 잠겨 있으면 아무것도 바꾸지 않습니다.
 */
export async function applyDraftChanges(db: EditorDB, bundleId: string, changes: DraftChanges): Promise<{ drafts: Draft[]; assets: DraftAsset[] }> {
  const hashed = await hashAssets(changes.assets ?? []);
  const tx = editTx(db);
  const drafts: Draft[] = [];
  const assets: DraftAsset[] = [];
  try {
    const bundle = await openBundle(tx, bundleId);
    const now = new Date().toISOString();
    for (const input of changes.drafts ?? []) drafts.push(await putDraft(tx, { ...input, bundleId }, now, false));
    for (const input of changes.replaceDrafts ?? []) drafts.push(await putDraft(tx, { ...input, bundleId }, now, true));
    for (const path of changes.removeDrafts ?? []) await tx.objectStore('drafts').delete(draftKey(bundleId, path));
    for (const input of changes.assets ?? []) assets.push(await putAsset(tx, { ...input, bundleId }, hashed.get(input)!, now));
    for (const path of changes.removeAssets ?? []) await tx.objectStore('assets').delete(draftKey(bundleId, path));
    await touchBundle(tx, bundle, now);
  } catch (error) {
    // 하나라도 막히면(잠금 등) 앞서 쓴 것까지 모두 되돌립니다.
    tx.abort();
    await tx.done.catch(() => undefined);
    throw error;
  }
  await tx.done;
  return { drafts, assets };
}

export async function listAssets(db: EditorDB, bundleId: string): Promise<DraftAsset[]> {
  const all = await db.getAllFromIndex('assets', 'bundleId', bundleId);
  return all.filter((item) => draftAssetSchema.safeParse(item).success).sort((a, b) => (a.path < b.path ? -1 : 1));
}

export async function removeAsset(db: EditorDB, bundleId: string, path: string): Promise<void> {
  await db.delete('assets', draftKey(bundleId, path));
}

// ---------- 스냅숏(정책 12.2) ----------

/** 초안의 스냅숏을 남깁니다. 마지막 스냅숏과 같으면 남기지 않고, 7일 지난 것은 지웁니다. */
export async function saveSnapshot(db: EditorDB, input: { bundleId: string; path: string; source: string; now?: Date }): Promise<Snapshot | null> {
  const at = (input.now ?? new Date()).toISOString();
  const key = draftKey(input.bundleId, input.path);
  const tx = db.transaction('snapshots', 'readwrite');
  const existing = await tx.store.index('key').getAll(key);
  existing.sort((a, b) => (a.at < b.at ? -1 : 1));
  const last = existing[existing.length - 1];
  const cutoff = new Date(Date.parse(at) - SNAPSHOT_KEEP_MS).toISOString();
  for (const old of existing) if (old.at < cutoff) await tx.store.delete(old.id);
  if (last && last.source === input.source) {
    await tx.done;
    return null;
  }
  const snapshot = snapshotSchema.parse({ id: `${key}|${at}`, key, bundleId: input.bundleId, path: input.path, source: input.source, at });
  await tx.store.put(snapshot);
  await tx.done;
  return snapshot;
}

export async function listSnapshots(db: EditorDB, bundleId: string, path: string): Promise<Snapshot[]> {
  const all = await db.getAllFromIndex('snapshots', 'key', draftKey(bundleId, path));
  return all.filter((item) => snapshotSchema.safeParse(item).success).sort((a, b) => (a.at < b.at ? 1 : -1));
}

/** 7일 지난 스냅숏을 지웁니다(열 때 한 번). */
export async function pruneSnapshots(db: EditorDB, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - SNAPSHOT_KEEP_MS).toISOString();
  const tx = db.transaction('snapshots', 'readwrite');
  let removed = 0;
  let cursor = await tx.store.index('at').openCursor(IDBKeyRange.upperBound(cutoff, true));
  while (cursor) {
    await cursor.delete();
    removed++;
    cursor = await cursor.continue();
  }
  await tx.done;
  return removed;
}

export async function removeDraft(db: EditorDB, bundleId: string, path: string): Promise<void> {
  await db.delete('drafts', draftKey(bundleId, path));
}

/** 묶음과 그 초안을 지웁니다(정책 12.1 "버릴 때"). 보관 원문 기록 가운데 이 묶음이 "내보냄"으로 남긴 것은 되돌립니다. */
export async function deleteBundle(db: EditorDB, id: string): Promise<void> {
  const tx = db.transaction(['bundles', 'drafts', 'assets', 'snapshots', 'originals', 'settings'], 'readwrite');
  for (const key of await tx.objectStore('drafts').index('bundleId').getAllKeys(id)) await tx.objectStore('drafts').delete(key);
  for (const key of await tx.objectStore('assets').index('bundleId').getAllKeys(id)) await tx.objectStore('assets').delete(key);
  for (const snapshot of await tx.objectStore('snapshots').getAll()) if (snapshot.bundleId === id) await tx.objectStore('snapshots').delete(snapshot.id);
  for (const original of await tx.objectStore('originals').getAll()) {
    if (original.bundleId === id && original.state === 'exported') await tx.objectStore('originals').delete(original.path);
  }
  await tx.objectStore('bundles').delete(id);
  const active = await tx.objectStore('settings').get('activeBundleId');
  if (active?.value === id) await tx.objectStore('settings').delete('activeBundleId');
  await tx.done;
}

export async function setActiveBundle(db: EditorDB, id: string | null): Promise<void> {
  if (id === null) await db.delete('settings', 'activeBundleId');
  else await db.put('settings', { key: 'activeBundleId', value: id });
}

/** 반영 zip을 내보낸 직후: 출력 해시를 "내보냄"으로 기록(정책 2절 "기록 시점") */
export async function recordExport(
  db: EditorDB,
  bundle: EditBundle,
  input: { branch: string; files: readonly { path: string; sha256: string; deleted?: boolean }[]; originals: readonly { path: string; source: string; outputSha256: string }[]; converter: string },
): Promise<EditBundle> {
  const now = new Date().toISOString();
  const updated = editBundleSchema.parse({ ...bundle, status: 'exported', exportedAt: now, exported: input.files, branch: input.branch, updatedAt: now });
  const tx = db.transaction(['bundles', 'originals'], 'readwrite');
  await tx.objectStore('bundles').put(updated);
  for (const item of input.originals) {
    await tx.objectStore('originals').put(
      keptOriginalSchema.parse({ path: item.path, source: item.source, outputSha256: item.outputSha256, converter: input.converter, state: 'exported', bundleId: bundle.id, recordedAt: now }),
    );
  }
  await tx.done;
  return updated;
}

export async function getOriginal(db: EditorDB, path: string): Promise<KeptOriginal | undefined> {
  const found = await db.get('originals', path);
  return found && keptOriginalSchema.safeParse(found).success ? found : undefined;
}

/**
 * 다시 불러온 main에서 내보낸 출력이 모두 들어왔으면 묶음을 "합쳐짐"으로 닫고 보관 원문을 "반영됨"으로 확정합니다(정책 12.1).
 * 합쳐진 묶음의 초안은 지웁니다(편집 원문은 보관 원문에 남음).
 */
export async function closeMergedBundles(db: EditorDB, source: SourceBundle): Promise<EditBundle[]> {
  const files = new Map(source.files.map((file) => [file.path, file.sha256]));
  const merged: EditBundle[] = [];
  const tx = db.transaction(['bundles', 'drafts', 'assets', 'originals'], 'readwrite');
  for (const bundle of await tx.objectStore('bundles').getAll()) {
    if (bundle.status !== 'exported' || !bundle.exported || bundle.exported.length === 0) continue;
    // 지운 파일(deleted)은 main에 없어야 들어온 것입니다.
    if (!bundle.exported.every((file) => (file.deleted ? !files.has(file.path) : files.get(file.path) === file.sha256))) continue;
    merged.push(await closeBundle(tx, bundle));
  }
  await tx.done;
  return merged;
}

type CloseTransaction = IDBPTransaction<EditorDBSchema, ('bundles' | 'drafts' | 'assets' | 'originals')[], 'readwrite'>;

async function closeBundle(tx: CloseTransaction, bundle: EditBundle): Promise<EditBundle> {
  const now = new Date().toISOString();
  const closed = { ...bundle, status: 'merged' as const, updatedAt: now };
  await tx.objectStore('bundles').put(closed);
  for (const key of await tx.objectStore('drafts').index('bundleId').getAllKeys(bundle.id)) await tx.objectStore('drafts').delete(key);
  for (const key of await tx.objectStore('assets').index('bundleId').getAllKeys(bundle.id)) await tx.objectStore('assets').delete(key);
  for (const original of await tx.objectStore('originals').getAll()) {
    if (original.bundleId === bundle.id) await tx.objectStore('originals').put({ ...original, state: 'applied', recordedAt: now });
  }
  return closed;
}

/**
 * Pull Request가 합쳐진 묶음을 관리자가 닫습니다. main이 그 뒤로 더 바뀌어 내보낸 출력과 달라지면
 * closeMergedBundles가 알아보지 못하기 때문입니다. 내보낸 뒤에 다시 고친 묶음은 닫지 않습니다.
 */
export async function closeExportedBundle(db: EditorDB, id: string): Promise<EditBundle | null> {
  const tx = db.transaction(['bundles', 'drafts', 'assets', 'originals'], 'readwrite');
  const bundle = await tx.objectStore('bundles').get(id);
  const closed = bundle?.status === 'exported' ? await closeBundle(tx, bundle) : null;
  await tx.done;
  return closed;
}

/** 편집 묶음이 기준으로 쓰는 원본 묶음(합쳐지지 않은 묶음만) */
export async function sourcesInUse(db: EditorDB): Promise<Set<string>> {
  const used = new Set<string>();
  for (const bundle of await db.getAll('bundles')) if (bundle.status !== 'merged') used.add(bundle.sourceId);
  return used;
}

/** 반영 zip에서 되살린 묶음과 초안을 저장합니다(정책 12.9 "다시 가져오기"). 같은 id의 묶음이 있으면 그 묶음을 고릅니다. */
export async function putRestoredBundle(db: EditorDB, bundle: EditBundle, drafts: readonly Draft[], assets: readonly DraftAsset[] = []): Promise<{ bundle: EditBundle; existed: boolean }> {
  const tx = db.transaction(['bundles', 'drafts', 'assets', 'settings'], 'readwrite');
  const existing = await tx.objectStore('bundles').get(bundle.id);
  if (existing) {
    await tx.objectStore('settings').put({ key: 'activeBundleId', value: existing.id });
    await tx.done;
    return { bundle: existing, existed: true };
  }
  await tx.objectStore('bundles').put(editBundleSchema.parse(bundle));
  for (const draft of drafts) await tx.objectStore('drafts').put(draftSchema.parse(draft));
  for (const asset of assets) await tx.objectStore('assets').put(draftAssetSchema.parse(asset));
  await tx.objectStore('settings').put({ key: 'activeBundleId', value: bundle.id });
  await tx.done;
  return { bundle, existed: false };
}

/** 기준을 옮길 때 main에서 바뀐 파일(정책 12.3). 새 파일은 같은 경로의 파일이 생겼으면 충돌입니다. */
export function rebaseConflicts(drafts: readonly Pick<Draft, 'path' | 'isNew' | 'baseSha256'>[], target: SourceBundle, assets: readonly Pick<DraftAsset, 'path' | 'baseSha256'>[] = []): string[] {
  const now = new Map(target.files.map((file) => [file.path, file.sha256]));
  const pages = drafts.filter((draft) => (draft.isNew ? now.has(draft.path) : now.get(draft.path) !== draft.baseSha256)).map((draft) => draft.path);
  const images = assets.filter((asset) => (asset.baseSha256 === null ? now.has(asset.path) : now.get(asset.path) !== asset.baseSha256)).map((asset) => asset.path);
  return [...pages, ...images];
}

/** 3-way 합치기 결과(앱이 새 main 파일을 역변환해 구함) */
export interface RebaseMerge {
  readonly source: string;
  /** 새 기준의 편집 원문(다음 합치기의 공통 조상) */
  readonly baseSource: string;
  readonly conflicts: number;
}

/**
 * 편집 묶음의 기준을 새로 불러온 원본 묶음으로 옮깁니다(정책 12.3).
 * main에서 바뀐 파일은 merged에 3-way 합치기 결과가 있으면 그 글로 초안을 바꾸고 기준을 새 파일로 옮깁니다.
 * 합치기 결과가 없는 충돌이 있으면 acceptConflicts일 때만 기준만 옮깁니다(초안은 그대로).
 */
export async function rebaseBundle(
  db: EditorDB,
  id: string,
  target: SourceBundle,
  options: { acceptConflicts?: boolean; merged?: ReadonlyMap<string, RebaseMerge> } = {},
): Promise<{ bundle: EditBundle; conflicts: string[]; merged: string[]; unresolved: string[] }> {
  const tx = db.transaction(['bundles', 'drafts', 'assets'], 'readwrite');
  const bundle = await tx.objectStore('bundles').get(id);
  if (!bundle) throw new EditorError('store.missing', '그 편집 묶음을 찾지 못했습니다.');
  if (bundle.status === 'merged') throw new EditorError('edit.closed', '합쳐진 편집 묶음은 기준을 옮길 수 없습니다.');
  if (`${target.repo.owner}/${target.repo.name}` !== bundle.repo) throw new EditorError('edit.blocked', '다른 저장소의 원본 묶음으로는 기준을 옮길 수 없습니다.');
  const drafts = await tx.objectStore('drafts').index('bundleId').getAll(id);
  const assets = await tx.objectStore('assets').index('bundleId').getAll(id);
  const conflicts = rebaseConflicts(drafts, target, assets);
  const merges = options.merged ?? new Map<string, RebaseMerge>();
  const unresolved = conflicts.filter((path) => !merges.has(path));
  if (unresolved.length > 0 && !options.acceptConflicts) {
    tx.abort();
    await tx.done.catch(() => undefined);
    throw new EditorError('edit.blocked', `새 기준에서 이 묶음의 파일 ${unresolved.length}개가 바뀌어 저절로 합칠 수 없습니다. 새 main의 글을 보고 초안을 맞춘 뒤 옮기세요.`, { details: unresolved });
  }
  const now = new Date().toISOString();
  const sha = new Map(target.files.map((file) => [file.path, file.sha256]));
  for (const draft of drafts) {
    if (!conflicts.includes(draft.path)) continue;
    const next = sha.get(draft.path);
    const merge = merges.get(draft.path);
    await tx.objectStore('drafts').put({
      ...draft,
      ...(merge ? { source: merge.source, baseSource: merge.baseSource } : {}),
      baseSha256: next ?? null,
      isNew: next === undefined,
      updatedAt: now,
    });
  }
  for (const asset of assets) {
    if (!conflicts.includes(asset.path)) continue;
    await tx.objectStore('assets').put({ ...asset, baseSha256: sha.get(asset.path) ?? null, updatedAt: now });
  }
  const updated = editBundleSchema.parse({
    ...bundle,
    sourceId: target.id,
    ref: target.ref,
    baseCommit: target.commit,
    updatedAt: now,
    status: bundle.status === 'exported' ? 'editing' : bundle.status,
  });
  await tx.objectStore('bundles').put(updated);
  await tx.done;
  return { bundle: updated, conflicts, merged: conflicts.filter((path) => merges.has(path) && merges.get(path)!.conflicts === 0), unresolved };
}
