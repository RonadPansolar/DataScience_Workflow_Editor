import { decodeUtf8 } from '../bytes.ts';
import type { ReadChangeBundle } from '../bundle/read.ts';
import { EditorError } from '../errors.ts';
import { DEFAULT_ZIP_LIMITS } from '../zip/limits.ts';
import { readZipDirectory, readZipEntry } from '../zip/read.ts';
import { checkReportSchema, draftKey, editBundleSchema, type CheckReport, type Draft, type EditBundle } from './types.ts';

// 반영 zip → 편집 묶음(정책 12.9 "다시 가져오기"), 저장소 검사 보고서 넣기(11절, 12.10).

/** 검사를 마친 반영 zip에서 편집 묶음과 초안을 만듭니다. 편집 원문(_changes/originals/)이 있는 페이지만 초안이 됩니다. */
export function bundleFromChangeZip(read: ReadChangeBundle, sourceId: string, now: Date = new Date()): { bundle: EditBundle; drafts: Draft[]; skipped: string[] } {
  const { manifest } = read;
  if (manifest.roadmap) throw new EditorError('edit.blocked', '로드맵 편집 묶음은 로드맵 편집기(5단계)에서 가져옵니다.');
  const summary = /^content\/\d{4}-\d{2}-\d{2}-(.+)$/.exec(manifest.branch)?.[1] ?? 'restored';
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
    exported: manifest.applicable ? manifest.files.filter((file) => file.action !== 'delete').map((file) => ({ path: file.path, sha256: (file as { sha256: string }).sha256 })) : null,
    branch: manifest.branch,
    prNumber: null,
    report: null,
  });
  const drafts: Draft[] = [];
  const skipped: string[] = [];
  for (const file of manifest.files) {
    if (file.action === 'delete' || file.action === 'rename') {
      skipped.push(file.path);
      continue;
    }
    const original = read.originals.get(file.path);
    if (!original) {
      skipped.push(file.path);
      continue;
    }
    drafts.push({
      key: draftKey(bundle.id, file.path),
      bundleId: bundle.id,
      path: file.path,
      source: decodeUtf8(original, false),
      baseSha256: file.action === 'modify' ? file.baseSha256 : null,
      isNew: file.action === 'add',
      updatedAt: time,
    });
  }
  return { bundle, drafts, skipped };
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
