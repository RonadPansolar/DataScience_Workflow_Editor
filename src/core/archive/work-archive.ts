import { z } from 'zod';
import { base64ToBytes, bytesToBase64, decodeUtf8, utf8 } from '../bytes.ts';
import { EditorError } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import {
  draftAssetSchema,
  draftSchema,
  editBundleSchema,
  keptOriginalSchema,
  snapshotSchema,
  type Draft,
  type DraftAsset,
  type EditBundle,
  type KeptOriginal,
  type Snapshot,
} from '../edit/types.ts';
import { sourceBundleSchema, type SourceBundle } from '../source/types.ts';
import type { EditorDB, SettingRecord } from '../store/db.ts';
import { BROWSER_LOCAL_SETTINGS, isSettingKey, SETTING_SCHEMAS } from '../store/settings.ts';
import { compareVersions, VERSION_PATTERN } from '../version.ts';
import { DEFAULT_ZIP_LIMITS } from '../zip/limits.ts';
import { readZipDirectory, readZipEntry } from '../zip/read.ts';
import { writeZip } from '../zip/write.ts';

// 작업 보관 파일: 원문 보관소 전체를 zip 하나로 내보내고 가져옵니다(데이터베이스 편집기 정책 12.2).
// 다른 기기·브라우저로 옮길 때와 백업에 씁니다. 1판은 설정, 원본 묶음, 파일 내용이고,
// 2판(3단계)은 편집 묶음, 초안, 보관 원문을, 3판(4단계)은 이미지 초안과 지난 상태(정책 12.2 "5분마다")를 더합니다.
// 1·2판 파일도 그대로 가져옵니다.
//
// dsl-work-archive-<날짜>.zip
// ├─ archive.json          kind, schemaVersion, 편집기 판, 만든 시각, 개수
// ├─ stores/settings.json  [{ key, value }]
// ├─ stores/sources.json   [원본 묶음]
// ├─ stores/blobs.json     [{ sha256, base64 }]   파일 내용. 가져올 때 SHA-256을 다시 계산해 확인합니다.
// ├─ stores/bundles.json   [편집 묶음]            (2판)
// ├─ stores/drafts.json    [초안]                 (2판)
// ├─ stores/originals.json [보관 원문]            (2판)
// ├─ stores/assets.json    [이미지 초안, base64]  (3판) 가져올 때 SHA-256을 다시 계산해 확인합니다.
// └─ stores/snapshots.json [지난 상태]            (3판)

export const WORK_ARCHIVE_KIND = 'dsl.work-archive';
export const WORK_ARCHIVE_SCHEMA_VERSION = 3;

const FILES = {
  manifest: 'archive.json',
  settings: 'stores/settings.json',
  sources: 'stores/sources.json',
  blobs: 'stores/blobs.json',
} as const;
const EDIT_FILES = {
  bundles: 'stores/bundles.json',
  drafts: 'stores/drafts.json',
  originals: 'stores/originals.json',
} as const;
const ASSET_FILE = 'stores/assets.json';
const SNAPSHOT_FILE = 'stores/snapshots.json';
const ALLOWED = new Set<string>([...Object.values(FILES), ...Object.values(EDIT_FILES), ASSET_FILE, SNAPSHOT_FILE, 'stores/']);

const countSchema = z.number().int().nonnegative();
export const workArchiveManifestSchema = z.strictObject({
  kind: z.literal(WORK_ARCHIVE_KIND),
  schemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  editor: z.strictObject({ version: z.string().regex(VERSION_PATTERN) }),
  createdAt: z.iso.datetime(),
  counts: z.strictObject({
    settings: countSchema,
    sources: countSchema,
    blobs: countSchema,
    bundles: countSchema.optional(),
    drafts: countSchema.optional(),
    originals: countSchema.optional(),
    assets: countSchema.optional(),
    snapshots: countSchema.optional(),
  }),
});
export type WorkArchiveManifest = z.infer<typeof workArchiveManifestSchema>;

const settingRecordSchema = z.strictObject({ key: z.string(), value: z.unknown() });
const blobEntrySchema = z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/), base64: z.string() });
/** 이미지 초안을 JSON에 담는 모양: 바이트는 base64 */
const assetEntrySchema = draftAssetSchema.omit({ data: true }).extend({ base64: z.string() });

export interface WorkArchiveContent {
  readonly manifest: WorkArchiveManifest;
  readonly settings: readonly SettingRecord[];
  readonly sources: readonly SourceBundle[];
  readonly blobs: ReadonlyMap<string, Uint8Array>;
  readonly bundles: readonly EditBundle[];
  readonly drafts: readonly Draft[];
  readonly originals: readonly KeptOriginal[];
  readonly assets: readonly DraftAsset[];
  readonly snapshots: readonly Snapshot[];
  readonly warnings: readonly string[];
}

function invalid(message: string, details: readonly string[] = []): EditorError {
  return new EditorError('archive.invalid', message, { details });
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function workArchiveFileName(date: Date): string {
  return `dsl-work-archive-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.zip`;
}

function json(value: unknown): Uint8Array {
  return utf8(`${JSON.stringify(value, null, 2)}\n`);
}

/** 원문 보관소 전체를 작업 보관 파일(zip 바이트)로 만듭니다. */
export async function exportWorkArchive(
  db: EditorDB,
  editorVersion: string,
  now: Date = new Date(),
): Promise<{ bytes: Uint8Array<ArrayBuffer>; fileName: string; manifest: WorkArchiveManifest }> {
  const tx = db.transaction(['settings', 'sources', 'blobs', 'bundles', 'drafts', 'originals', 'assets', 'snapshots'], 'readonly');
  const [settings, sources, blobs, bundles, drafts, originals, assets, snapshots] = await Promise.all([
    tx.objectStore('settings').getAll(),
    tx.objectStore('sources').getAll(),
    tx.objectStore('blobs').getAll(),
    tx.objectStore('bundles').getAll(),
    tx.objectStore('drafts').getAll(),
    tx.objectStore('originals').getAll(),
    tx.objectStore('assets').getAll(),
    tx.objectStore('snapshots').getAll(),
  ]);
  await tx.done;
  const byKey = <T,>(key: (item: T) => string) => (a: T, b: T) => (key(a) < key(b) ? -1 : 1);

  const knownSettings = settings
    .filter((record) => isSettingKey(record.key) && !BROWSER_LOCAL_SETTINGS.has(record.key))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  const orderedSources = [...sources].sort((a, b) => (a.id < b.id ? -1 : 1));
  const orderedBlobs = [...blobs].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  const manifest: WorkArchiveManifest = {
    kind: WORK_ARCHIVE_KIND,
    schemaVersion: WORK_ARCHIVE_SCHEMA_VERSION,
    editor: { version: editorVersion },
    createdAt: now.toISOString(),
    counts: {
      settings: knownSettings.length,
      sources: orderedSources.length,
      blobs: orderedBlobs.length,
      bundles: bundles.length,
      drafts: drafts.length,
      originals: originals.length,
      assets: assets.length,
      snapshots: snapshots.length,
    },
  };
  const bytes = writeZip([
    { path: FILES.manifest, data: json(manifest) },
    { path: FILES.settings, data: json(knownSettings) },
    { path: FILES.sources, data: json(orderedSources) },
    { path: FILES.blobs, data: json(orderedBlobs.map((blob) => ({ sha256: blob.sha256, base64: bytesToBase64(blob.bytes) }))) },
    { path: EDIT_FILES.bundles, data: json([...bundles].sort(byKey((item: EditBundle) => item.id))) },
    { path: EDIT_FILES.drafts, data: json([...drafts].sort(byKey((item: Draft) => item.key))) },
    { path: EDIT_FILES.originals, data: json([...originals].sort(byKey((item: KeptOriginal) => item.path))) },
    {
      path: ASSET_FILE,
      data: json(
        [...assets].sort(byKey((item: DraftAsset) => item.key)).map(({ data, ...rest }) => ({ ...rest, base64: bytesToBase64(data) })),
      ),
    },
    { path: SNAPSHOT_FILE, data: json([...snapshots].sort(byKey((item: Snapshot) => item.id))) },
  ]);
  return { bytes, fileName: workArchiveFileName(now), manifest };
}

function readJson(bytes: Uint8Array, path: string): unknown {
  try {
    return JSON.parse(decodeUtf8(bytes, true));
  } catch {
    throw invalid('작업 보관 파일의 내용을 읽지 못했습니다(JSON 아님).', [path]);
  }
}

function zodDetails(error: z.ZodError, label: string): string[] {
  return error.issues.slice(0, 10).map((issue) => `${label}${issue.path.length ? ` ${issue.path.join('.')}` : ''}: ${issue.message}`);
}

/**
 * 작업 보관 파일을 검사해 읽습니다. 저장소는 아직 바꾸지 않습니다.
 * zip 검사(정책 12.11), 파일 목록, 스키마, 편집기 판, 파일 내용의 SHA-256, 묶음과 내용의 짝을 모두 확인합니다.
 */
export async function parseWorkArchive(input: Uint8Array, editorVersion: string): Promise<WorkArchiveContent> {
  const directory = readZipDirectory(input, DEFAULT_ZIP_LIMITS);
  const unknown = directory.entries.filter((entry) => !ALLOWED.has(entry.name)).map((entry) => entry.name);
  const byName = new Map(directory.entries.map((entry) => [entry.name, entry]));
  const manifestEntry = byName.get(FILES.manifest);
  if (!manifestEntry) {
    throw new EditorError('archive.not-archive', '작업 보관 파일이 아닙니다(archive.json이 없음). 이 편집기에서 내보낸 파일을 고르세요.');
  }

  const rawManifest = readJson(readZipEntry(input, manifestEntry), FILES.manifest);
  const kind = typeof rawManifest === 'object' && rawManifest !== null ? (rawManifest as { kind?: unknown }).kind : undefined;
  if (kind !== WORK_ARCHIVE_KIND) {
    throw new EditorError('archive.not-archive', '작업 보관 파일이 아닙니다. 반영 zip은 편집 묶음 화면에서 가져옵니다(3단계).');
  }
  const loose = rawManifest as { schemaVersion?: unknown; editor?: { version?: unknown } };
  const archiveVersion = typeof loose.editor?.version === 'string' ? loose.editor.version : null;
  if (
    (typeof loose.schemaVersion === 'number' && loose.schemaVersion > WORK_ARCHIVE_SCHEMA_VERSION) ||
    (archiveVersion && VERSION_PATTERN.test(archiveVersion) && compareVersions(archiveVersion, editorVersion) > 0)
  ) {
    throw new EditorError(
      'archive.newer-editor',
      `더 새 판의 편집기(${archiveVersion ?? '알 수 없음'})가 만든 파일입니다. 편집기를 새로고침해 새 판을 받은 뒤 가져오세요.`,
    );
  }
  const manifestResult = workArchiveManifestSchema.safeParse(rawManifest);
  if (!manifestResult.success) throw invalid('작업 보관 파일의 머리(archive.json) 모양이 틀립니다.', zodDetails(manifestResult.error, 'archive.json'));
  const manifest = manifestResult.data;

  if (unknown.length > 0) throw invalid('작업 보관 파일에 알 수 없는 파일이 들어 있습니다.', unknown);
  const missingFiles = Object.values(FILES).filter((name) => !byName.has(name));
  if (missingFiles.length > 0) throw invalid('작업 보관 파일에 빠진 파일이 있습니다.', missingFiles);

  // 설정
  const settingsResult = z.array(settingRecordSchema).safeParse(readJson(readZipEntry(input, byName.get(FILES.settings)!), FILES.settings));
  if (!settingsResult.success) throw invalid('설정 목록의 모양이 틀립니다.', zodDetails(settingsResult.error, FILES.settings));
  const settings: SettingRecord[] = [];
  const settingKeys = new Set<string>();
  let skippedLocal = 0;
  for (const record of settingsResult.data) {
    if (!isSettingKey(record.key)) throw invalid('알 수 없는 설정이 들어 있습니다.', [record.key]);
    if (BROWSER_LOCAL_SETTINGS.has(record.key)) {
      skippedLocal += 1;
      continue;
    }
    if (settingKeys.has(record.key)) throw invalid('같은 설정이 두 번 들어 있습니다.', [record.key]);
    settingKeys.add(record.key);
    const valueResult = SETTING_SCHEMAS[record.key].safeParse(record.value);
    if (!valueResult.success) throw invalid('설정 값의 모양이 틀립니다.', zodDetails(valueResult.error, record.key));
    settings.push({ key: record.key, value: valueResult.data });
  }

  // 원본 묶음
  const sourcesResult = z.array(sourceBundleSchema).safeParse(readJson(readZipEntry(input, byName.get(FILES.sources)!), FILES.sources));
  if (!sourcesResult.success) throw invalid('원본 묶음 목록의 모양이 틀립니다.', zodDetails(sourcesResult.error, FILES.sources));
  const sources = sourcesResult.data;
  const sourceIds = new Set<string>();
  for (const bundle of sources) {
    if (sourceIds.has(bundle.id)) throw invalid('같은 원본 묶음이 두 번 들어 있습니다.', [bundle.id]);
    sourceIds.add(bundle.id);
  }

  // 파일 내용: SHA-256을 다시 계산해 이름과 맞는지 봅니다.
  const blobsResult = z.array(blobEntrySchema).safeParse(readJson(readZipEntry(input, byName.get(FILES.blobs)!), FILES.blobs));
  if (!blobsResult.success) throw invalid('파일 내용 목록의 모양이 틀립니다.', zodDetails(blobsResult.error, FILES.blobs));
  const blobs = new Map<string, Uint8Array>();
  for (const entry of blobsResult.data) {
    if (blobs.has(entry.sha256)) throw invalid('같은 파일 내용이 두 번 들어 있습니다.', [entry.sha256]);
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(entry.base64);
    } catch {
      throw invalid('파일 내용을 읽지 못했습니다(base64 아님).', [entry.sha256]);
    }
    if ((await sha256Hex(bytes)) !== entry.sha256) {
      throw new EditorError('archive.integrity', '작업 보관 파일 안의 파일 내용이 바뀌었거나 손상되었습니다.', { details: [entry.sha256] });
    }
    blobs.set(entry.sha256, bytes);
  }

  // 묶음이 가리키는 내용이 모두 있는지
  for (const bundle of sources) {
    const missing = bundle.files.filter((file) => !blobs.has(file.sha256)).map((file) => file.path);
    if (missing.length > 0) {
      throw new EditorError('archive.integrity', '원본 묶음의 파일 내용이 작업 보관 파일에 빠져 있습니다.', {
        details: [bundle.id, ...missing.slice(0, 10)],
      });
    }
  }

  // 편집 묶음, 초안, 보관 원문(2판)
  const readStore = <T,>(path: string, schema: z.ZodType<T>, label: string): T[] => {
    const entry = byName.get(path);
    if (!entry) {
      if (manifest.schemaVersion >= 2) throw invalid('작업 보관 파일에 빠진 파일이 있습니다.', [path]);
      return [];
    }
    const result = z.array(schema).safeParse(readJson(readZipEntry(input, entry), path));
    if (!result.success) throw invalid(`${label} 목록의 모양이 틀립니다.`, zodDetails(result.error, path));
    return result.data;
  };
  const bundles = readStore(EDIT_FILES.bundles, editBundleSchema, '편집 묶음');
  const drafts = readStore(EDIT_FILES.drafts, draftSchema, '초안');
  const originals = readStore(EDIT_FILES.originals, keptOriginalSchema, '보관 원문');
  const bundleIds = new Set(bundles.map((bundle) => bundle.id));
  const orphan = drafts.filter((draft) => !bundleIds.has(draft.bundleId));
  if (orphan.length > 0) throw invalid('묶음이 없는 초안이 들어 있습니다.', orphan.slice(0, 10).map((draft) => draft.key));

  // 이미지 초안(3판): 바이트의 SHA-256을 다시 계산해 기록과 맞는지 봅니다.
  const assets: DraftAsset[] = [];
  const assetEntry = byName.get(ASSET_FILE);
  if (!assetEntry && manifest.schemaVersion >= 3) throw invalid('작업 보관 파일에 빠진 파일이 있습니다.', [ASSET_FILE]);
  if (assetEntry) {
    const result = z.array(assetEntrySchema).safeParse(readJson(readZipEntry(input, assetEntry), ASSET_FILE));
    if (!result.success) throw invalid('이미지 초안 목록의 모양이 틀립니다.', zodDetails(result.error, ASSET_FILE));
    for (const { base64, ...rest } of result.data) {
      let data: Uint8Array;
      try {
        data = base64ToBytes(base64);
      } catch {
        throw invalid('이미지 초안을 읽지 못했습니다(base64 아님).', [rest.key]);
      }
      if ((await sha256Hex(data)) !== rest.sha256 || data.byteLength !== rest.size) {
        throw new EditorError('archive.integrity', '작업 보관 파일 안의 이미지 초안이 바뀌었거나 손상되었습니다.', { details: [rest.path] });
      }
      if (!bundleIds.has(rest.bundleId)) throw invalid('묶음이 없는 이미지 초안이 들어 있습니다.', [rest.key]);
      assets.push(draftAssetSchema.parse({ ...rest, data }));
    }
  }

  // 지난 상태(3판). 묶음이 없는 것은 받지 않습니다.
  const snapshots = byName.has(SNAPSHOT_FILE) || manifest.schemaVersion >= 3 ? readStore(SNAPSHOT_FILE, snapshotSchema, '지난 상태') : [];
  const orphanSnapshots = snapshots.filter((snapshot) => !bundleIds.has(snapshot.bundleId));
  if (orphanSnapshots.length > 0) throw invalid('묶음이 없는 지난 상태가 들어 있습니다.', orphanSnapshots.slice(0, 10).map((snapshot) => snapshot.id));

  const counts = { settings: settings.length + skippedLocal, sources: sources.length, blobs: blobs.size };
  if (counts.settings !== manifest.counts.settings || counts.sources !== manifest.counts.sources || counts.blobs !== manifest.counts.blobs) {
    throw invalid('작업 보관 파일의 개수 기록이 내용과 다릅니다.', [JSON.stringify(manifest.counts), JSON.stringify(counts)]);
  }
  if (
    manifest.schemaVersion >= 2 &&
    (manifest.counts.bundles !== bundles.length ||
      manifest.counts.drafts !== drafts.length ||
      manifest.counts.originals !== originals.length ||
      (manifest.schemaVersion >= 3 && (manifest.counts.assets !== assets.length || (manifest.counts.snapshots ?? 0) !== snapshots.length)))
  ) {
    throw invalid('작업 보관 파일의 개수 기록이 내용과 다릅니다.', [JSON.stringify(manifest.counts)]);
  }

  const warnings: string[] = [];
  const missingSources = bundles.filter((bundle) => bundle.status !== 'merged' && !sourceIds.has(bundle.sourceId));
  if (missingSources.length > 0) warnings.push(`기준 원본 묶음이 없는 편집 묶음이 ${missingSources.length}개 있습니다. 그 묶음은 내보내기 전에 기준을 다시 불러와야 합니다.`);
  const activeBundle = settings.findIndex((record) => record.key === 'activeBundleId');
  if (activeBundle >= 0 && !bundleIds.has(String(settings[activeBundle]!.value))) {
    settings.splice(activeBundle, 1);
    warnings.push('지금 편집 묶음 설정이 없는 묶음을 가리켜 뺐습니다.');
  }
  const activeIndex = settings.findIndex((record) => record.key === 'activeSourceId');
  if (activeIndex >= 0 && !sourceIds.has(String(settings[activeIndex]!.value))) {
    settings.splice(activeIndex, 1);
    warnings.push('기준 원본 묶음 설정이 없는 묶음을 가리켜 뺐습니다.');
  }
  return { manifest, settings, sources, blobs, bundles, drafts, originals, assets, snapshots, warnings };
}

/** 검사를 마친 작업 보관 파일로 이 브라우저의 원문 보관소를 모두 바꿉니다(한 트랜잭션). 이 브라우저에만 뜻이 있는 설정은 지킵니다. */
export async function replaceWithWorkArchive(db: EditorDB, content: WorkArchiveContent): Promise<void> {
  const tx = db.transaction(['settings', 'sources', 'blobs', 'bundles', 'drafts', 'originals', 'assets', 'snapshots'], 'readwrite');
  const settings = tx.objectStore('settings');
  const sources = tx.objectStore('sources');
  const blobs = tx.objectStore('blobs');
  const local: SettingRecord[] = [];
  for (const key of BROWSER_LOCAL_SETTINGS) {
    const record = await settings.get(key);
    if (record) local.push(record);
  }
  await Promise.all([
    settings.clear(),
    sources.clear(),
    blobs.clear(),
    tx.objectStore('bundles').clear(),
    tx.objectStore('drafts').clear(),
    tx.objectStore('originals').clear(),
    tx.objectStore('assets').clear(),
    tx.objectStore('snapshots').clear(),
  ]);
  for (const record of [...content.settings, ...local]) await settings.put(record);
  for (const bundle of content.sources) await sources.put(bundle);
  for (const [sha256, bytes] of content.blobs) await blobs.put({ sha256, bytes });
  for (const bundle of content.bundles) await tx.objectStore('bundles').put(bundle);
  for (const draft of content.drafts) await tx.objectStore('drafts').put(draft);
  for (const original of content.originals) await tx.objectStore('originals').put(original);
  for (const asset of content.assets) await tx.objectStore('assets').put(asset);
  for (const snapshot of content.snapshots) await tx.objectStore('snapshots').put(snapshot);
  await tx.done;
}
