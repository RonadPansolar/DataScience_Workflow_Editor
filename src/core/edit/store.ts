import { EditorError } from '../errors.ts';
import type { SourceBundle } from '../source/types.ts';
import type { EditorDB } from '../store/db.ts';
import { ulid } from '../ulid.ts';
import { draftKey, draftSchema, editBundleSchema, keptOriginalSchema, type CheckReport, type Draft, type EditBundle, type KeptOriginal } from './types.ts';

// 편집 묶음·초안·보관 원문을 원문 보관소(IndexedDB)에 두는 일(정책 12.1, 12.2, 2절).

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

/** 초안 저장(정책 12.2 자동 저장). 한 페이지는 열린 편집 묶음 하나에만 들어갑니다(12.1 "잠금"). */
export async function saveDraft(
  db: EditorDB,
  input: { bundleId: string; path: string; source: string; baseSha256: string | null; isNew: boolean },
): Promise<Draft> {
  const tx = db.transaction(['bundles', 'drafts'], 'readwrite');
  const bundle = await tx.objectStore('bundles').get(input.bundleId);
  if (!bundle) throw new EditorError('store.missing', '편집 묶음을 찾지 못했습니다. 편집 묶음 화면에서 새 묶음을 만드세요.');
  if (bundle.status === 'merged') throw new EditorError('edit.closed', '합쳐진 편집 묶음에는 더 고칠 수 없습니다. 새 편집 묶음을 만드세요.');
  const others = await tx.objectStore('drafts').index('path').getAll(input.path);
  for (const other of others) {
    if (other.bundleId === input.bundleId) continue;
    const owner = await tx.objectStore('bundles').get(other.bundleId);
    if (owner && owner.status !== 'merged') {
      throw new EditorError('edit.locked', `이 페이지는 다른 편집 묶음 "${owner.name}"에서 고치고 있습니다. 한 페이지는 편집 묶음 하나에만 들어갑니다.`);
    }
  }
  const previous = await tx.objectStore('drafts').get(draftKey(input.bundleId, input.path));
  const draft = draftSchema.parse({
    key: draftKey(input.bundleId, input.path),
    bundleId: input.bundleId,
    path: input.path,
    source: input.source,
    baseSha256: previous ? previous.baseSha256 : input.baseSha256,
    isNew: previous ? previous.isNew : input.isNew,
    updatedAt: new Date().toISOString(),
  });
  await tx.objectStore('drafts').put(draft);
  await tx.objectStore('bundles').put({ ...bundle, updatedAt: draft.updatedAt, status: bundle.status === 'exported' ? 'editing' : bundle.status });
  await tx.done;
  return draft;
}

export async function removeDraft(db: EditorDB, bundleId: string, path: string): Promise<void> {
  await db.delete('drafts', draftKey(bundleId, path));
}

/** 묶음과 그 초안을 지웁니다(정책 12.1 "버릴 때"). 보관 원문 기록 가운데 이 묶음이 "내보냄"으로 남긴 것은 되돌립니다. */
export async function deleteBundle(db: EditorDB, id: string): Promise<void> {
  const tx = db.transaction(['bundles', 'drafts', 'originals', 'settings'], 'readwrite');
  for (const key of await tx.objectStore('drafts').index('bundleId').getAllKeys(id)) await tx.objectStore('drafts').delete(key);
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
  input: { branch: string; files: readonly { path: string; sha256: string }[]; originals: readonly { path: string; source: string; outputSha256: string }[]; converter: string },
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
  const tx = db.transaction(['bundles', 'drafts', 'originals'], 'readwrite');
  for (const bundle of await tx.objectStore('bundles').getAll()) {
    if (bundle.status !== 'exported' || !bundle.exported || bundle.exported.length === 0) continue;
    if (!bundle.exported.every((file) => files.get(file.path) === file.sha256)) continue;
    const now = new Date().toISOString();
    const closed = { ...bundle, status: 'merged' as const, updatedAt: now };
    await tx.objectStore('bundles').put(closed);
    for (const key of await tx.objectStore('drafts').index('bundleId').getAllKeys(bundle.id)) await tx.objectStore('drafts').delete(key);
    for (const original of await tx.objectStore('originals').getAll()) {
      if (original.bundleId === bundle.id) await tx.objectStore('originals').put({ ...original, state: 'applied', recordedAt: now });
    }
    merged.push(closed);
  }
  await tx.done;
  return merged;
}

/** 편집 묶음이 기준으로 쓰는 원본 묶음(합쳐지지 않은 묶음만) */
export async function sourcesInUse(db: EditorDB): Promise<Set<string>> {
  const used = new Set<string>();
  for (const bundle of await db.getAll('bundles')) if (bundle.status !== 'merged') used.add(bundle.sourceId);
  return used;
}

/** 반영 zip에서 되살린 묶음과 초안을 저장합니다(정책 12.9 "다시 가져오기"). 같은 id의 묶음이 있으면 그 묶음을 고릅니다. */
export async function putRestoredBundle(db: EditorDB, bundle: EditBundle, drafts: readonly Draft[]): Promise<{ bundle: EditBundle; existed: boolean }> {
  const tx = db.transaction(['bundles', 'drafts', 'settings'], 'readwrite');
  const existing = await tx.objectStore('bundles').get(bundle.id);
  if (existing) {
    await tx.objectStore('settings').put({ key: 'activeBundleId', value: existing.id });
    await tx.done;
    return { bundle: existing, existed: true };
  }
  await tx.objectStore('bundles').put(editBundleSchema.parse(bundle));
  for (const draft of drafts) await tx.objectStore('drafts').put(draftSchema.parse(draft));
  await tx.objectStore('settings').put({ key: 'activeBundleId', value: bundle.id });
  await tx.done;
  return { bundle, existed: false };
}

/** 기준을 옮길 때 main에서 바뀐 파일(정책 12.3). 새 페이지는 같은 경로의 파일이 생겼으면 충돌입니다. */
export function rebaseConflicts(drafts: readonly Draft[], target: SourceBundle): string[] {
  const now = new Map(target.files.map((file) => [file.path, file.sha256]));
  return drafts.filter((draft) => (draft.isNew ? now.has(draft.path) : now.get(draft.path) !== draft.baseSha256)).map((draft) => draft.path);
}

/**
 * 편집 묶음의 기준을 새로 불러온 원본 묶음으로 옮깁니다(정책 12.3).
 * 묶음의 파일이 main에서 바뀌지 않았으면 그대로 옮기고, 바뀌었으면 acceptConflicts일 때만
 * 그 초안의 기준을 새 파일로 바꿉니다(3-way 합치기 전까지는 관리자가 새 main의 글을 보며 손으로 맞춤).
 */
export async function rebaseBundle(db: EditorDB, id: string, target: SourceBundle, options: { acceptConflicts?: boolean } = {}): Promise<{ bundle: EditBundle; conflicts: string[] }> {
  const tx = db.transaction(['bundles', 'drafts'], 'readwrite');
  const bundle = await tx.objectStore('bundles').get(id);
  if (!bundle) throw new EditorError('store.missing', '그 편집 묶음을 찾지 못했습니다.');
  if (bundle.status === 'merged') throw new EditorError('edit.closed', '합쳐진 편집 묶음은 기준을 옮길 수 없습니다.');
  if (`${target.repo.owner}/${target.repo.name}` !== bundle.repo) throw new EditorError('edit.blocked', '다른 저장소의 원본 묶음으로는 기준을 옮길 수 없습니다.');
  const drafts = await tx.objectStore('drafts').index('bundleId').getAll(id);
  const conflicts = rebaseConflicts(drafts, target);
  if (conflicts.length > 0 && !options.acceptConflicts) {
    tx.abort();
    await tx.done.catch(() => undefined);
    throw new EditorError('edit.blocked', `새 기준에서 이 묶음의 파일 ${conflicts.length}개가 바뀌었습니다. 새 main의 글을 보고 초안을 맞춘 뒤 옮기세요.`, { details: conflicts });
  }
  const now = new Date().toISOString();
  const sha = new Map(target.files.map((file) => [file.path, file.sha256]));
  for (const draft of drafts) {
    if (!conflicts.includes(draft.path)) continue;
    const next = sha.get(draft.path);
    await tx.objectStore('drafts').put({ ...draft, baseSha256: next ?? null, isNew: next === undefined, updatedAt: now });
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
  return { bundle: updated, conflicts };
}
