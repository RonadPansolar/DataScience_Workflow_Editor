import { decodeUtf8 } from '../bytes.ts';
import { EditorError } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import { compareVersions, VERSION_PATTERN } from '../version.ts';
import { DEFAULT_ZIP_LIMITS } from '../zip/limits.ts';
import { readZipDirectory, readZipEntry } from '../zip/read.ts';
import {
  CHANGE_BUNDLE_KIND,
  CHANGE_REPORT_PATH,
  CHANGE_BUNDLE_SCHEMA_VERSION,
  changeManifestSchema,
  DIFF_PATH,
  MANIFEST_PATH,
  ORIGINALS_DIR,
  README_PATH,
  writtenFiles,
  type ChangeManifest,
} from './manifest.ts';

// 반영 zip 다시 읽기(정책 12.9 "다시 가져오기", 12.11 "들어오는 파일은 믿지 않습니다").
// 편집기의 다시 가져오기와 적용 도구가 같은 검사를 씁니다. 이 편집기가 만든 zip(manifest가 있는 것)만 받습니다.

export interface ReadChangeBundle {
  readonly manifest: ChangeManifest;
  /** 저장소 경로 → 새 내용(지우기 빼고) */
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  /** 저장소 경로 → 편집 원문 */
  readonly originals: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  readonly readme: string | null;
  readonly diff: string | null;
  /** 로드맵 묶음의 변경 보고서(_changes/change-report.md) */
  readonly changeReport: string | null;
}

function invalid(message: string, details: readonly string[] = []): EditorError {
  return new EditorError('bundle.invalid', message, { details });
}

/**
 * 반영 zip을 검사해 읽습니다. zip 검사 층(개수·크기·경로·이름·링크·암호화·CRC), manifest 스키마,
 * 편집기 판, 파일 목록과 해시를 모두 확인합니다. 아무것도 바꾸지 않습니다.
 */
export async function readChangeBundle(input: Uint8Array, editorVersion: string): Promise<ReadChangeBundle> {
  const directory = readZipDirectory(input, DEFAULT_ZIP_LIMITS);
  const byName = new Map(directory.entries.filter((entry) => !entry.isDirectory).map((entry) => [entry.name, entry]));
  const manifestEntry = byName.get(MANIFEST_PATH);
  if (!manifestEntry) {
    throw new EditorError('bundle.not-bundle', '반영 zip이 아닙니다(_changes/manifest.json이 없음). 이 편집기에서 내보낸 반영 zip을 고르세요.');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(decodeUtf8(readZipEntry(input, manifestEntry), true));
  } catch {
    throw invalid('반영 zip의 머리(_changes/manifest.json)를 읽지 못했습니다(JSON 아님).');
  }
  const loose = (typeof raw === 'object' && raw !== null ? raw : {}) as { kind?: unknown; schemaVersion?: unknown; editor?: { version?: unknown } };
  if (loose.kind !== CHANGE_BUNDLE_KIND) {
    throw new EditorError('bundle.not-bundle', '반영 zip이 아닙니다(kind가 dsl.change-bundle이 아님). 작업 보관 파일은 작업 보관 화면에서 가져옵니다.');
  }
  const bundleVersion = typeof loose.editor?.version === 'string' ? loose.editor.version : null;
  if (
    (typeof loose.schemaVersion === 'number' && loose.schemaVersion > CHANGE_BUNDLE_SCHEMA_VERSION) ||
    (bundleVersion && VERSION_PATTERN.test(bundleVersion) && compareVersions(bundleVersion, editorVersion) > 0)
  ) {
    throw new EditorError(
      'bundle.newer-editor',
      `더 새 판의 편집기(${bundleVersion ?? '알 수 없음'})가 만든 반영 zip입니다. 편집기(또는 적용 도구)를 새 판으로 바꾼 뒤 다시 여세요.`,
    );
  }
  const parsed = changeManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalid(
      '반영 zip의 머리(_changes/manifest.json) 모양이 틀립니다.',
      parsed.error.issues.slice(0, 10).map((issue) => `${issue.path.join('.') || 'manifest'}: ${issue.message}`),
    );
  }
  const manifest = parsed.data;

  const expected = new Map(writtenFiles(manifest).map((file) => [file.path, file.sha256] as const));
  const deleted = new Set(manifest.files.filter((file) => file.action === 'delete').map((file) => file.path));
  const unknown: string[] = [];
  for (const name of byName.keys()) {
    if (name === MANIFEST_PATH || name === DIFF_PATH || name === README_PATH || name === CHANGE_REPORT_PATH || name.startsWith(ORIGINALS_DIR)) continue;
    if (!expected.has(name)) unknown.push(name);
  }
  if (unknown.length > 0) {
    const removedButPresent = unknown.filter((name) => deleted.has(name));
    throw new EditorError(
      'bundle.integrity',
      removedButPresent.length > 0
        ? '지운다고 적힌 파일이 zip 안에 들어 있습니다. 편집기에서 반영 zip을 다시 내보내세요.'
        : 'manifest에 없는 파일이 zip 안에 들어 있습니다. zip을 손으로 고쳤다면 편집기에서 다시 가져와 내보내세요.',
      { details: unknown.slice(0, 20) },
    );
  }

  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const missing: string[] = [];
  const mismatched: string[] = [];
  for (const [path, sha256] of expected) {
    const entry = byName.get(path);
    if (!entry) {
      missing.push(path);
      continue;
    }
    const bytes = readZipEntry(input, entry);
    if ((await sha256Hex(bytes)) !== sha256) mismatched.push(path);
    files.set(path, bytes);
  }
  if (missing.length > 0) throw new EditorError('bundle.integrity', 'manifest에 적힌 파일이 zip에 없습니다.', { details: missing.slice(0, 20) });
  if (mismatched.length > 0) {
    throw new EditorError('bundle.integrity', '파일 내용이 manifest의 SHA-256과 다릅니다. zip이 바뀌었거나 깨졌습니다.', { details: mismatched.slice(0, 20) });
  }

  const originals = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const [name, entry] of byName) {
    if (name.startsWith(ORIGINALS_DIR)) originals.set(name.slice(ORIGINALS_DIR.length), readZipEntry(input, entry));
  }
  const text = (path: string): string | null => {
    const entry = byName.get(path);
    if (!entry) return null;
    try {
      return decodeUtf8(readZipEntry(input, entry), true);
    } catch {
      return null;
    }
  };
  return { manifest, files, originals, readme: text(README_PATH), diff: text(DIFF_PATH), changeReport: text(CHANGE_REPORT_PATH) };
}
