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
  exported: z.array(z.strictObject({ path: repoPath, sha256 })).nullable(),
  branch: z.string().max(200).nullable(),
  /** 적용한 뒤 관리자가 적어 두는 Pull Request 번호(정책 12.10) */
  prNumber: z.number().int().positive().nullable(),
  /** 넣은 저장소 검사 보고서(정책 11절) */
  report: z.strictObject({ importedAt: iso, data: checkReportSchema }).nullable(),
});
export type EditBundle = z.infer<typeof editBundleSchema>;

export const draftSchema = z.strictObject({
  /** `<묶음 id>|<저장소 경로>` */
  key: z.string(),
  bundleId,
  path: repoPath,
  /** 편집 원문(Obsidian 표기) */
  source: z.string().max(4_000_000),
  /** 초안을 시작할 때 원본 묶음에 있던 파일의 SHA-256. 새 페이지면 null(정책 12.3 충돌 판정) */
  baseSha256: sha256.nullable(),
  isNew: z.boolean(),
  updatedAt: iso,
});
export type Draft = z.infer<typeof draftSchema>;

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

export function draftKey(bundle: string, path: string): string {
  return `${bundle}|${path}`;
}
