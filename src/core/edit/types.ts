import { z } from 'zod';
import { SUMMARY_PATTERN } from '../bundle/summary.ts';
import { ULID_PATTERN } from '../ulid.ts';
import { VERSION_PATTERN } from '../version.ts';
import { zipPathProblem } from '../zip/paths.ts';

// 편집 묶음, 초안, 보관 원문(데이터베이스 편집기 정책 2절 "원문 보관 규칙", 12.1, 12.2).
// 원문 보관소(IndexedDB)와 작업 보관 파일이 같은 스키마로 읽고 씁니다.

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const iso = z.iso.datetime();
const bundleId = z.string().refine((id) => id.startsWith('bnd-') && ULID_PATTERN.test(id.slice(4)), '편집 묶음 id(bnd-로 시작하는 ULID)가 아닙니다');
const repoPath = z
  .string()
  .min(1)
  .max(1024)
  .refine((path) => zipPathProblem(path) === null && /^(content|notebooks)\//.test(path), 'content/나 notebooks/ 아래의 안전한 경로가 아닙니다');

/** 저장소 검사 보고서(라이브러리 `pnpm index --report`, CI 산출물 check-report) */
export const checkFindingSchema = z.object({ file: z.string(), line: z.number().int().optional(), message: z.string() });
export const checkReportSchema = z.object({
  schema: z.literal(1),
  ok: z.boolean(),
  generatedAt: z.string(),
  commit: z.string().nullable().optional(),
  summary: z.record(z.string(), z.unknown()).optional(),
  errors: z.array(checkFindingSchema),
  warnings: z.array(checkFindingSchema),
});
export type CheckReport = z.infer<typeof checkReportSchema>;

export const BUNDLE_STATUSES = ['editing', 'exported', 'merged'] as const;
export type BundleStatus = (typeof BUNDLE_STATUSES)[number];

export const editBundleSchema = z.strictObject({
  id: bundleId,
  /** 묶음 화면에 쓰는 한글 이름 */
  name: z.string().trim().min(1).max(100),
  /** 브랜치 이름의 영문 요약(content/<날짜>-<요약>) */
  summary: z.string().max(60).regex(SUMMARY_PATTERN),
  kind: z.literal('content'),
  /** 기준 원본 묶음(src-…). 이 묶음이 있는 동안 원본 묶음을 지우지 않음(정책 12.2) */
  sourceId: z.string().regex(/^src-[0-9A-HJKMNP-TV-Z]{26}$/),
  repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  ref: z.string().nullable(),
  baseCommit: z.string().regex(/^[0-9a-f]{40}$/).nullable(),
  createdAt: iso,
  updatedAt: iso,
  status: z.enum(BUNDLE_STATUSES),
  /** 마지막으로 반영 zip을 내보낸 시각과 그때의 출력(합쳐짐 확인, 정책 12.1) */
  exportedAt: iso.nullable(),
  /** 지운 파일(지우기, 이름 바꾸기의 옛 경로)은 deleted: true이고 sha256은 빈 내용의 해시 */
  exported: z.array(z.strictObject({ path: repoPath, sha256, deleted: z.boolean().optional() })).nullable(),
  branch: z.string().max(200).nullable(),
  /** 적용한 뒤 관리자가 적어 두는 Pull Request 번호(정책 12.10) */
  prNumber: z.number().int().positive().nullable(),
  /** 넣은 저장소 검사 보고서(정책 11절) */
  report: z.strictObject({ importedAt: iso, data: checkReportSchema }).nullable(),
});
export type EditBundle = z.infer<typeof editBundleSchema>;

/**
 * 초안 종류. page: 편집 원문(내보낼 때 변환), text: 그대로 내보내는 글 파일(meta.json 등),
 * delete: 이 경로의 파일을 지움(페이지 지우기, id 바꾸기·폴더 옮기기의 옛 경로). 없으면 page.
 */
export const DRAFT_KINDS = ['page', 'text', 'delete'] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export const draftSchema = z.strictObject({
  /** `<묶음 id>|<저장소 경로>` */
  key: z.string(),
  bundleId,
  path: repoPath,
  /** 편집 원문(Obsidian 표기). 지우기 초안은 빈 글 */
  source: z.string().max(4_000_000),
  /** 초안을 시작할 때 원본 묶음에 있던 파일의 SHA-256. 새 페이지면 null(정책 12.3 충돌 판정) */
  baseSha256: sha256.nullable(),
  isNew: z.boolean(),
  updatedAt: iso,
  kind: z.enum(DRAFT_KINDS).optional(),
  /** id 바꾸기·폴더 옮기기(정책 12.4)로 생긴 새 경로면 옛 경로. 내보낼 때 rename 한 건이 됩니다 */
  renamedFrom: repoPath.optional(),
  /** 초안을 시작할 때의 편집 원문(기준을 옮길 때 3-way 합치기의 공통 조상, 정책 12.3) */
  baseSource: z.string().max(4_000_000).optional(),
});
export type Draft = z.infer<typeof draftSchema>;

export function draftKind(draft: Pick<Draft, 'kind'>): DraftKind {
  return draft.kind ?? 'page';
}

/** 이미지 하나의 크기 한도(정책 A-10, 7.3의 2MB 실패) */
export const ASSET_MAX_BYTES = 2 * 1024 * 1024;

/**
 * 이미지 초안(정책 7.3, A-1~A-16). 페이지 폴더의 _assets/<id>/<id>--<설명>.<확장자>에 들어갈 파일입니다.
 * 새로 넣은 이미지, id 바꾸기로 옮긴 이미지, 지운 이미지(deleted)를 묶음마다 둡니다.
 */
export const draftAssetSchema = z.strictObject({
  /** `<묶음 id>|<저장소 경로>` */
  key: z.string(),
  bundleId,
  path: repoPath.refine((path) => /^content\/kb\/(?:.+\/)?_assets\/[a-z0-9-]+\/[^/]+$/.test(path), '_assets/<페이지 id>/ 아래가 아닙니다'),
  /** 지우기면 빈 바이트 */
  data: z.custom<Uint8Array>((value) => value instanceof Uint8Array, '바이트가 아닙니다'),
  sha256,
  size: z.number().int().min(0).max(ASSET_MAX_BYTES),
  /** MIME 형식(image/webp 등) */
  type: z.string().max(100),
  /** 이 경로에 원본 묶음의 파일이 있었으면 그 SHA-256(바꾸기·지우기·옮기기), 새 파일이면 null */
  baseSha256: sha256.nullable(),
  deleted: z.boolean(),
  /** id 바꾸기로 옮긴 이미지면 옛 경로 */
  renamedFrom: repoPath.optional(),
  updatedAt: iso,
});
export type DraftAsset = z.infer<typeof draftAssetSchema>;

/** 스냅숏(정책 12.2 "5분마다", Obsidian 파일 복구). 7일 동안 둡니다 */
export const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
export const SNAPSHOT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const snapshotSchema = z.strictObject({
  /** `<초안 key>|<시각>` */
  id: z.string(),
  /** 초안 key */
  key: z.string(),
  bundleId,
  path: repoPath,
  source: z.string().max(4_000_000),
  at: iso,
});
export type Snapshot = z.infer<typeof snapshotSchema>;

/** 보관 원문: 페이지마다 반영된 원문 1개(편집 원문, 출력 해시, 변환기 판). 정책 2절 */
export const keptOriginalSchema = z.strictObject({
  path: repoPath,
  source: z.string().max(4_000_000),
  outputSha256: sha256,
  converter: z.string().regex(VERSION_PATTERN),
  /** 내보냄: 반영 zip을 내보낸 직후, 반영됨: 다시 불러온 main에서 같은 해시를 확인함 */
  state: z.enum(['exported', 'applied']),
  bundleId,
  recordedAt: iso,
});
export type KeptOriginal = z.infer<typeof keptOriginalSchema>;

/** 빈 내용의 SHA-256(지운 파일의 "내보낸 출력" 표시) */
export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export function draftKey(bundle: string, path: string): string {
  return `${bundle}|${path}`;
}
