import { z } from 'zod';
import { ULID_PATTERN } from '../ulid.ts';
import { VERSION_PATTERN } from '../version.ts';
import { collisionKey, isUnderRoots, zipPathProblem } from '../zip/paths.ts';

// 반영 zip의 머리(_changes/manifest.json). 데이터베이스 편집기 정책 12.9의 표와 로드맵 편집기 정책안 21.4의 로드맵 항목.
// 편집기, 적용 도구(tools/apply-bundle), 다시 가져오기가 모두 이 스키마로 읽습니다.

export const CHANGE_BUNDLE_KIND = 'dsl.change-bundle';
export const CHANGE_BUNDLE_SCHEMA_VERSION = 1;
/** 반영 zip이 저장소에 넣을 수 있는 폴더(정책 12.9 "경로") */
export const BUNDLE_ROOTS = ['content/', 'notebooks/'] as const;
export const ROADMAP_ROOT = 'content/roadmap/';
export const NOTEBOOK_ROOT = 'notebooks/';

export const MANIFEST_PATH = '_changes/manifest.json';
export const DIFF_PATH = '_changes/diff.patch';
export const ORIGINALS_DIR = '_changes/originals/';
/** 로드맵 묶음의 변경 보고서(로드맵 편집기 정책안 21.4). 저장소에 넣지 않음 */
export const CHANGE_REPORT_PATH = '_changes/change-report.md';
export const README_PATH = 'README.md';

const sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'SHA-256(소문자 16진수 64자)이 아닙니다');
const sha40 = z.string().regex(/^[0-9a-f]{40}$/, '커밋 SHA(소문자 16진수 40자)가 아닙니다');
const version = z.string().regex(VERSION_PATTERN, '판 번호(MAJOR.MINOR.PATCH)가 아닙니다');
const count = z.number().int().min(0);

/** 저장소 경로: 안전한 상대 경로이고 content/·notebooks/ 아래(정책 12.11) */
export const repoPathSchema = z
  .string()
  .min(1)
  .max(1024)
  .superRefine((path, context) => {
    const problem = zipPathProblem(path);
    if (problem) context.addIssue({ code: 'custom', message: problem });
    else if (path.endsWith('/')) context.addIssue({ code: 'custom', message: '폴더가 아니라 파일 경로여야 합니다' });
    else if (!isUnderRoots(path, BUNDLE_ROOTS)) context.addIssue({ code: 'custom', message: 'content/나 notebooks/ 아래가 아닙니다' });
  });

/**
 * 바뀐 파일 하나. sha256은 zip에 든 새 내용의 SHA-256이고, baseSha256은 기준 커밋에 있던 내용의 SHA-256입니다.
 * baseSha256은 적용하는 쪽이 "그사이 main에서 이 파일이 바뀌었는지"(정책 12.3)를 저장소 이력 없이 확인하는 데 씁니다.
 */
export const fileChangeSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('add'), path: repoPathSchema, sha256 }),
  z.strictObject({ action: z.literal('modify'), path: repoPathSchema, sha256, baseSha256: sha256 }),
  z.strictObject({ action: z.literal('delete'), path: repoPathSchema, baseSha256: sha256 }),
  z.strictObject({ action: z.literal('rename'), path: repoPathSchema, from: repoPathSchema, sha256, baseSha256: sha256 }),
]);
export type FileChange = z.infer<typeof fileChangeSchema>;

export const checkItemSchema = z.strictObject({
  level: z.enum(['error', 'warning', 'notice']),
  /** 규칙 번호(L-16, N-9 등). 없으면 null */
  rule: z.string().max(20).nullable(),
  path: z.string().max(1024).nullable(),
  line: z.number().int().positive().nullable(),
  message: z.string().min(1).max(2000),
});
export type CheckItem = z.infer<typeof checkItemSchema>;

export const BRANCH_PATTERN = /^(content|roadmap)\/\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const LABELS = ['run-notebooks', 'roadmap'] as const;

export const changeManifestSchema = z
  .strictObject({
    kind: z.literal(CHANGE_BUNDLE_KIND),
    schemaVersion: z.literal(CHANGE_BUNDLE_SCHEMA_VERSION),
    /** 적용할 수 있는 zip이면 true. 오류가 남은 검토용 zip은 false */
    applicable: z.boolean(),
    editor: z.strictObject({ version, converter: version.nullable(), roadmapEditor: version.nullable() }),
    bundle: z.strictObject({
      id: z.string().refine((id) => id.startsWith('bnd-') && ULID_PATTERN.test(id.slice(4)), '묶음 id(bnd-로 시작하는 ULID)가 아닙니다'),
      name: z.string().trim().min(1).max(100),
    }),
    base: z.strictObject({
      repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, '저장소 이름(owner/name)이 아닙니다'),
      ref: z.string().min(1).max(255).nullable(),
      commit: sha40,
      loadedAt: z.iso.datetime(),
    }),
    branch: z.string().regex(BRANCH_PATTERN, '브랜치 이름이 content/<YYYY-MM-DD>-<요약>이나 roadmap/<YYYY-MM-DD>-<요약> 모양이 아닙니다'),
    /** 커밋 메시지(정책 12.1, 로드맵 편집기 정책안 21.3) */
    commit: z.string().min(1).max(20000),
    pullRequest: z.strictObject({ title: z.string().trim().min(1).max(256), body: z.string().max(60000) }),
    labels: z.array(z.enum(LABELS)),
    files: z.array(fileChangeSchema).min(1).max(500),
    checks: z.strictObject({ errors: count, warnings: count, notices: count, items: z.array(checkItemSchema).max(1000) }),
    /** 로드맵 판 변경(로드맵 편집기 정책안 21.4). 로드맵을 바꾸지 않으면 null */
    roadmap: z.strictObject({ from: z.number().int().positive(), to: z.number().int().positive(), changelog: z.string().max(500).nullable() }).nullable(),
    createdAt: z.iso.datetime(),
  })
  .superRefine((manifest, context) => {
    const seen = new Map<string, string>();
    const claim = (path: string, index: number) => {
      const key = collisionKey(path);
      const previous = seen.get(key);
      if (previous !== undefined) context.addIssue({ code: 'custom', path: ['files', index], message: `같은 파일을 두 번 바꿉니다: ${previous}, ${path}` });
      else seen.set(key, path);
    };
    manifest.files.forEach((file, index) => {
      claim(file.path, index);
      if (file.action === 'rename') claim(file.from, index);
    });
    const touched = manifest.files.flatMap((file) => (file.action === 'rename' ? [file.path, file.from] : [file.path]));
    const touchesRoadmap = touched.some((path) => path.startsWith(ROADMAP_ROOT));
    const touchesNotebooks = touched.some((path) => path.startsWith(NOTEBOOK_ROOT));
    if (touchesNotebooks && !manifest.labels.includes('run-notebooks')) {
      context.addIssue({ code: 'custom', path: ['labels'], message: '노트북을 바꾸는 묶음에는 run-notebooks 라벨이 있어야 합니다(정책 12.1)' });
    }
    if (touchesRoadmap !== manifest.labels.includes('roadmap')) {
      context.addIssue({ code: 'custom', path: ['labels'], message: '로드맵(content/roadmap/)을 바꾸는 묶음에만 roadmap 라벨을 붙입니다(정책안 21.3)' });
    }
    if (touchesRoadmap !== manifest.branch.startsWith('roadmap/')) {
      context.addIssue({ code: 'custom', path: ['branch'], message: '로드맵을 바꾸는 묶음은 roadmap/, 나머지는 content/ 브랜치를 씁니다' });
    }
    if (manifest.applicable && manifest.checks.errors > 0) {
      context.addIssue({ code: 'custom', path: ['applicable'], message: '오류가 남은 묶음은 적용할 수 없습니다(applicable: false)' });
    }
    const levels = { error: 0, warning: 0, notice: 0 };
    for (const item of manifest.checks.items) levels[item.level] += 1;
    if (levels.error > manifest.checks.errors || levels.warning > manifest.checks.warnings || levels.notice > manifest.checks.notices) {
      context.addIssue({ code: 'custom', path: ['checks'], message: '검사 목록의 개수가 합계보다 많습니다' });
    }
    if (manifest.roadmap && !touchesRoadmap) {
      context.addIssue({ code: 'custom', path: ['roadmap'], message: '로드맵 파일을 바꾸지 않는데 판 변경이 적혀 있습니다' });
    }
  });
export type ChangeManifest = z.infer<typeof changeManifestSchema>;

/** 저장소에 들어가는 파일(지우기 빼고) */
export function writtenFiles(manifest: ChangeManifest): Extract<FileChange, { sha256: string }>[] {
  return manifest.files.filter((file): file is Extract<FileChange, { sha256: string }> => file.action !== 'delete');
}
