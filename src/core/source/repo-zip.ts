import { EditorError } from '../errors.ts';
import { gitBlobSha1Hex, sha256Hex } from '../hash.ts';
import { ulid } from '../ulid.ts';
import { DEFAULT_ZIP_LIMITS, type ZipLimits } from '../zip/limits.ts';
import { isUnderRoots } from '../zip/paths.ts';
import { readZipDirectory, readZipEntry } from '../zip/read.ts';
import { compareByPath, computeFingerprint } from './fingerprint.ts';
import {
  DEFAULT_SOURCE_TARGET,
  SOURCE_ROOTS,
  sourceBundleSchema,
  type LoadedSource,
  type LoadProgress,
  type RepoRef,
  type SourceBundle,
  type SourceFile,
} from './types.ts';

// GitHub 저장소 화면의 "Code → Download ZIP"으로 받은 zip을 엽니다(계획 2절).
// GitHub가 만든 zip은 맨 위에 폴더 하나(예: DataScience_Workflow_Library-main/)가 있고,
// zip 설명(comment)에 커밋 SHA가 들어 있습니다(git archive와 같은 방식).

const SHA40 = /^[0-9a-f]{40}$/;

export interface RepoZipOptions {
  readonly fileName: string;
  readonly expectedRepo?: RepoRef;
  readonly roots?: readonly string[];
  readonly limits?: ZipLimits;
  readonly onProgress?: (progress: LoadProgress) => void;
}

export async function loadFromRepoZip(bytes: Uint8Array, options: RepoZipOptions): Promise<LoadedSource> {
  const roots = options.roots ?? SOURCE_ROOTS;
  const repo = options.expectedRepo ?? { owner: DEFAULT_SOURCE_TARGET.owner, name: DEFAULT_SOURCE_TARGET.name };
  const report = options.onProgress ?? (() => undefined);

  report({ step: 'read-zip' });
  const directory = readZipDirectory(bytes, options.limits ?? DEFAULT_ZIP_LIMITS);

  const tops = new Set(directory.entries.map((entry) => entry.name.split('/')[0]!));
  const looseFile = directory.entries.some((entry) => !entry.name.includes('/'));
  if (directory.entries.length === 0 || tops.size !== 1 || looseFile) {
    throw new EditorError(
      'source.not-repo-zip',
      'GitHub에서 받은 저장소 zip 모양이 아닙니다. 맨 위에 폴더 하나만 있어야 합니다(예: DataScience_Workflow_Library-main/).',
    );
  }
  const rootFolder = `${[...tops][0]!}/`;

  const warnings: string[] = [];
  const commentSha = directory.comment.trim();
  const commit = SHA40.test(commentSha) ? commentSha : null;
  if (!commit) {
    warnings.push(
      'zip에 커밋 정보가 없어 기준 커밋을 알 수 없습니다. GitHub 저장소 화면의 Code → Download ZIP으로 받은 파일을 그대로 쓰세요.',
    );
  }
  const prefix = `${repo.name}-`;
  let ref: string | null = null;
  if (rootFolder.startsWith(prefix)) {
    const suffix = rootFolder.slice(prefix.length, -1);
    if (suffix && suffix !== commit) ref = suffix;
  } else {
    warnings.push(`맨 위 폴더(${rootFolder})가 ${repo.name} 저장소의 zip 이름과 다릅니다. 다른 저장소의 zip일 수 있습니다.`);
  }

  const selected = directory.entries
    .filter((entry) => !entry.isDirectory && isUnderRoots(entry.name.slice(rootFolder.length), roots))
    .sort((a, b) => compareByPath({ path: a.name }, { path: b.name }));
  if (selected.length === 0) {
    throw new EditorError('source.empty', `zip의 ${roots.join(', ')} 아래에 파일이 없습니다. 라이브러리 저장소의 zip인지 확인하세요.`);
  }

  const total = selected.length;
  report({ step: 'hash', done: 0, total });
  const files: SourceFile[] = [];
  const contents = new Map<string, Uint8Array>();
  let done = 0;
  for (const entry of selected) {
    const data = readZipEntry(bytes, entry);
    const sha256 = await sha256Hex(data);
    const gitSha = await gitBlobSha1Hex(data);
    files.push({ path: entry.name.slice(rootFolder.length), size: data.byteLength, sha256, gitSha });
    contents.set(sha256, data);
    done += 1;
    report({ step: 'hash', done, total });
  }

  const bundle: SourceBundle = {
    kind: 'dsl.source-bundle',
    schemaVersion: 1,
    id: `src-${ulid()}`,
    repo: { owner: repo.owner, name: repo.name },
    ref,
    commit,
    via: 'repo-zip',
    zip: { fileName: options.fileName.slice(0, 255), root: rootFolder.slice(0, 255) },
    loadedAt: new Date().toISOString(),
    roots: [...roots],
    files,
    verification: { method: 'none', checkedAt: null, matched: 0, total: files.length },
    fingerprint: await computeFingerprint(files),
    warnings,
  };
  return { bundle: sourceBundleSchema.parse(bundle), contents };
}
