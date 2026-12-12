import { z } from 'zod';

/** 편집기가 불러오는 라이브러리 폴더(계획 2절). */
export const SOURCE_ROOTS = ['content/', 'notebooks/', 'templates/'] as const;

export const DEFAULT_SOURCE_TARGET = {
  owner: 'RonadPansolar',
  name: 'DataScience_Workflow_Library',
  ref: 'main',
} as const;

const sha40 = z.string().regex(/^[0-9a-f]{40}$/);
const sha64 = z.string().regex(/^[0-9a-f]{64}$/);

export const repoRefSchema = z.strictObject({
  owner: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/),
  name: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
});
export type RepoRef = z.infer<typeof repoRefSchema>;

export const sourceTargetSchema = repoRefSchema.extend({
  ref: z.string().min(1).max(255),
});
export type SourceTarget = z.infer<typeof sourceTargetSchema>;

export const sourceFileSchema = z.strictObject({
  path: z.string().min(1).max(1024),
  size: z.number().int().nonnegative(),
  sha256: sha64,
  gitSha: sha40,
});
export type SourceFile = z.infer<typeof sourceFileSchema>;

export const verificationSchema = z.strictObject({
  /** git-tree: GitHub 트리의 blob SHA와 대조함. none: 아직 대조하지 않음 */
  method: z.enum(['git-tree', 'none']),
  checkedAt: z.iso.datetime().nullable(),
  matched: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type Verification = z.infer<typeof verificationSchema>;

/** 원본 묶음: 편집기가 불러온 라이브러리 파일과 그 기준 커밋(데이터베이스 편집기 정책 12.9). */
export const sourceBundleSchema = z.strictObject({
  kind: z.literal('dsl.source-bundle'),
  schemaVersion: z.literal(1),
  id: z.string().regex(/^src-[0-9A-HJKMNP-TV-Z]{26}$/),
  repo: repoRefSchema,
  /** GitHub에서 부른 브랜치. zip이면 폴더 이름에서 읽은 값이거나 null */
  ref: z.string().min(1).max(255).nullable(),
  /** 기준 커밋. GitHub 정보가 없는 zip이면 null */
  commit: sha40.nullable(),
  via: z.enum(['github', 'repo-zip']),
  zip: z.strictObject({ fileName: z.string().max(255), root: z.string().max(255) }).nullable(),
  loadedAt: z.iso.datetime(),
  roots: z.array(z.string()),
  files: z.array(sourceFileSchema),
  verification: verificationSchema,
  /** 경로와 SHA-256 목록의 SHA-256. 같은 파일 묶음이면 같은 값입니다. */
  fingerprint: sha64,
  warnings: z.array(z.string()),
});
export type SourceBundle = z.infer<typeof sourceBundleSchema>;

export interface LoadedSource {
  readonly bundle: SourceBundle;
  /** SHA-256 → 파일 바이트 */
  readonly contents: ReadonlyMap<string, Uint8Array>;
}

export type LoadStep = 'commit' | 'tree' | 'files' | 'read-zip' | 'hash';

export interface LoadProgress {
  readonly step: LoadStep;
  readonly done?: number;
  readonly total?: number;
}

export function formatRepo(repo: RepoRef): string {
  return `${repo.owner}/${repo.name}`;
}
