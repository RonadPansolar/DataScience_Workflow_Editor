import { decodeUtf8 } from '../bytes.ts';
import type { ReadChangeBundle } from '../bundle/read.ts';
import { EditorError } from '../errors.ts';
import { DEFAULT_ZIP_LIMITS } from '../zip/limits.ts';
import { readZipDirectory, readZipEntry } from '../zip/read.ts';
import { exportedFiles } from './exported.ts';
import { checkReportSchema, draftKey, editBundleSchema, EMPTY_SHA256, type CheckReport, type Draft, type DraftAsset, type EditBundle } from './types.ts';

// 반영 zip → 편집 묶음(정책 12.9 "다시 가져오기"), 저장소 검사 보고서 넣기(11절, 12.10).

const ASSET_PATH = /^content\/kb\/(?:.+\/)?_assets\/[a-z0-9-]+\/[^/]+$/;
const MIME: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml' };

function mimeOf(path: string): string {
  return MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

/**
 * 검사를 마친 반영 zip에서 편집 묶음과 초안을 만듭니다(정책 12.9 "다시 가져오기").
 * 페이지는 편집 원문(_changes/originals/)이 있을 때만 초안이 되고, 글 파일(meta.json)은 내용 그대로,
 * 이미지는 이미지 초안, 지우기·옮기기는 지우기 초안과 옮긴 경로의 초안이 됩니다.
 */
export function bundleFromChangeZip(
  read: ReadChangeBundle,
  sourceId: string,
  now: Date = new Date(),
): { bundle: EditBundle; drafts: Draft[]; assets: DraftAsset[]; skipped: string[] } {
  const { manifest } = read;
  // 로드맵 묶음(5단계)은 로드맵·CHANGELOG·순서를 바꾼 작업 단계 페이지가 모두 글 초안입니다(정책안 21.2의 10, 22.4의 5).
  const roadmap = Boolean(manifest.roadmap);
  const summary = /^(?:content|roadmap)\/\d{4}-\d{2}-\d{2}-(.+)$/.exec(manifest.branch)?.[1] ?? 'restored';
  const time = now.toISOString();
  const bundle = editBundleSchema.parse({
    id: manifest.bundle.id,
    name: manifest.bundle.name,
    summary,
    kind: 'content',
    sourceId,
    repo: manifest.base.repo,
    ref: manifest.base.ref,
    baseCommit: manifest.base.commit,
    createdAt: manifest.createdAt,
    updatedAt: time,
    status: manifest.applicable ? 'exported' : 'editing',
    exportedAt: manifest.applicable ? manifest.createdAt : null,
    exported: manifest.applicable ? exportedFiles(manifest.files) : null,
    branch: manifest.branch,
    prNumber: null,
    report: null,
  });
  const drafts: Draft[] = [];
  const assets: DraftAsset[] = [];
  const skipped: string[] = [];
  const base = { bundleId: bundle.id, updatedAt: time };
  const removal = (path: string, baseSha256: string): Draft => ({ ...base, key: draftKey(bundle.id, path), path, source: '', baseSha256, isNew: false, kind: 'delete' });
  for (const file of manifest.files) {
    if (ASSET_PATH.test(file.path)) {
      if (file.action === 'delete') {
        assets.push({ ...base, key: draftKey(bundle.id, file.path), path: file.path, data: new Uint8Array(0), sha256: EMPTY_SHA256, size: 0, type: mimeOf(file.path), baseSha256: file.baseSha256, deleted: true });
        continue;
      }
      const data = read.files.get(file.path);
      if (!data) {
        skipped.push(file.path);
        continue;
      }
      assets.push({
        ...base,
        key: draftKey(bundle.id, file.path),
        path: file.path,
        data,
        sha256: file.sha256,
        size: data.byteLength,
        type: mimeOf(file.path),
        baseSha256: file.action === 'add' ? null : file.baseSha256,
        deleted: false,
        ...(file.action === 'rename' ? { renamedFrom: file.from } : {}),
      });
      if (file.action === 'rename') {
        assets.push({ ...base, key: draftKey(bundle.id, file.from), path: file.from, data: new Uint8Array(0), sha256: EMPTY_SHA256, size: 0, type: mimeOf(file.from), baseSha256: file.baseSha256, deleted: true });
      }
      continue;
    }
    if (file.action === 'delete') {
      drafts.push(removal(file.path, file.baseSha256));
      continue;
    }
    const isPage = /\.mdx?$/.test(file.path);
    const original = read.originals.get(file.path);
    const content = read.files.get(file.path);
    // 로드맵 묶음의 페이지는 order 줄만 바꾼 글 초안이라 편집 원문이 없어도 내용 그대로 되살립니다.
    const asText = !isPage || (roadmap && !original);
    if (isPage && !original && !roadmap) {
      skipped.push(file.path);
      continue;
    }
    if (asText && !content) {
      skipped.push(file.path);
      continue;
    }
    drafts.push({
      ...base,
      key: draftKey(bundle.id, file.path),
      path: file.path,
      source: decodeUtf8(asText ? content! : original!, false),
      baseSha256: file.action === 'add' ? null : file.baseSha256,
      isNew: file.action === 'add',
      ...(asText ? { kind: 'text' as const } : {}),
      ...(file.action === 'rename' ? { renamedFrom: file.from } : {}),
    });
    if (file.action === 'rename') drafts.push(removal(file.from, file.baseSha256));
  }
  return { bundle, drafts, assets, skipped };
}

/** check-report.json(또는 그것이 든 산출물 zip)을 읽습니다. */
export function readCheckReport(bytes: Uint8Array): CheckReport {
  let text: string;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const directory = readZipDirectory(bytes, DEFAULT_ZIP_LIMITS);
    const entry = directory.entries.find((item) => !item.isDirectory && /(^|\/)check-report\.json$/.test(item.name));
    if (!entry) throw new EditorError('report.invalid', '산출물 zip에 check-report.json이 없습니다. Pull Request의 check-report 산출물을 내려받아 넣으세요.');
    text = decodeUtf8(readZipEntry(bytes, entry), true);
  } else {
    text = decodeUtf8(bytes, true);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new EditorError('report.invalid', '검사 보고서를 읽지 못했습니다(JSON 아님).');
  }
  const parsed = checkReportSchema.safeParse(raw);
  if (!parsed.success) {
    throw new EditorError('report.invalid', '저장소 검사 보고서(check-report.json)의 모양이 아닙니다.', {
      details: parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || '보고서'}: ${issue.message}`),
    });
  }
  return parsed.data;
}
