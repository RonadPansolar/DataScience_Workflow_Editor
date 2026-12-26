import { z } from 'zod';
import { mapLimit } from '../concurrency.ts';
import { EditorError } from '../errors.ts';
import { gitBlobSha1Hex, sha256Hex } from '../hash.ts';
import { ulid } from '../ulid.ts';
import { isUnderRoots, zipPathProblem } from '../zip/paths.ts';
import { compareByPath, computeFingerprint } from './fingerprint.ts';
import {
  SOURCE_ROOTS,
  sourceBundleSchema,
  type LoadedSource,
  type LoadProgress,
  type RepoRef,
  type SourceBundle,
  type SourceFile,
} from './types.ts';

// GitHub에서 라이브러리를 불러옵니다(계획 2절).
// API는 두 번(커밋, 트리)만 부르고 파일은 raw 주소로 받습니다. 로그인과 토큰을 쓰지 않습니다.
// 받은 파일마다 Git blob SHA를 계산해 트리의 값과 대조하므로, 저장소와 같은 파일만 원본 묶음이 됩니다.

export const GITHUB_API = 'https://api.github.com';
export const GITHUB_RAW = 'https://raw.githubusercontent.com';

export interface GitHubRequestOptions {
  /** 시험에서 바꿔 끼우는 fetch. 편집기는 브라우저의 fetch를 그대로 씁니다. */
  readonly fetch?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}

const SHA40 = /^[0-9a-f]{40}$/;

const treeResponseSchema = z.object({
  tree: z.array(
    z.object({
      path: z.string(),
      mode: z.string(),
      type: z.string(),
      sha: z.string().regex(SHA40),
      size: z.number().int().nonnegative().optional(),
    }),
  ),
  truncated: z.boolean(),
});
export type TreeEntry = z.infer<typeof treeResponseSchema>['tree'][number];

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function repoPath(repo: RepoRef): string {
  return `${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
}

function clockText(date: Date): string {
  return new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new EditorError('source.aborted', '불러오기를 취소했습니다.');
}

function responseError(response: Response, url: string): EditorError {
  const remaining = response.headers.get('x-ratelimit-remaining');
  if ((response.status === 403 || response.status === 429) && remaining === '0') {
    const reset = Number(response.headers.get('x-ratelimit-reset'));
    const when = Number.isFinite(reset) && reset > 0 ? `${clockText(new Date(reset * 1000))} 뒤에` : '한 시간쯤 뒤에';
    return new EditorError(
      'source.rate-limit',
      `GitHub API를 로그인 없이 부를 수 있는 횟수(시간당 60번)를 다 썼습니다. ${when} 다시 불러오거나 저장소 zip을 여세요.`,
      { details: [url] },
    );
  }
  if (response.status === 429) {
    return new EditorError('source.rate-limit', 'GitHub가 요청이 너무 잦다고 답했습니다. 몇 분 뒤에 다시 시도하세요.', { details: [url] });
  }
  if (response.status === 404 || response.status === 409 || response.status === 422) {
    return new EditorError('source.not-found', '저장소, 브랜치나 커밋을 찾지 못했습니다. 이름을 확인하세요.', { details: [url] });
  }
  return new EditorError('source.http', `GitHub가 오류로 답했습니다(HTTP ${response.status}). 잠시 뒤에 다시 시도하세요.`, {
    details: [url],
  });
}

async function request(url: string, accept: string, options: GitHubRequestOptions, fresh = false): Promise<Response> {
  throwIfAborted(options.signal);
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  let response: Response;
  try {
    response = await doFetch(url, {
      headers: { Accept: accept },
      signal: options.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      ...(fresh ? { cache: 'no-store' as const } : {}),
    });
  } catch (cause) {
    if (options.signal?.aborted) throw new EditorError('source.aborted', '불러오기를 취소했습니다.', { cause });
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new EditorError('source.offline', '인터넷에 연결되어 있지 않습니다. 연결한 뒤 다시 불러오거나 저장소 zip을 여세요.', { cause });
    }
    throw new EditorError('source.network', 'GitHub에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.', {
      cause,
      details: [url],
    });
  }
  if (response.ok) return response;
  throw responseError(response, url);
}

/** 브랜치(또는 태그)가 가리키는 커밋 SHA를 읽습니다. API 1번. */
export async function fetchCommitSha(repo: RepoRef, ref: string, options: GitHubRequestOptions = {}): Promise<string> {
  const url = `${GITHUB_API}/repos/${repoPath(repo)}/commits/${encodePath(ref)}`;
  const response = await request(url, 'application/vnd.github.sha', options, true);
  const text = (await response.text()).trim();
  if (!SHA40.test(text)) throw new EditorError('source.bad-response', 'GitHub의 답에서 커밋을 읽지 못했습니다.', { details: [url] });
  return text;
}

const pullListSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    state: z.enum(['open', 'closed']),
    merged_at: z.string().nullable().optional(),
    html_url: z.string().startsWith('https://github.com/'),
    title: z.string(),
  }),
);

export interface PullRequestInfo {
  readonly number: number;
  readonly state: 'open' | 'closed' | 'merged';
  /** 합친 시각(state가 merged일 때) */
  readonly mergedAt: string | null;
  readonly url: string;
  readonly title: string;
}

/**
 * 브랜치로 Pull Request를 찾습니다(데이터베이스 편집기 정책 12.10). 공개 저장소라 로그인 없이 API 1번.
 * 같은 브랜치의 Pull Request가 여럿이면 가장 최근 것을 돌려줍니다.
 */
export async function fetchPullRequestForBranch(repo: RepoRef, branch: string, options: GitHubRequestOptions = {}): Promise<PullRequestInfo | null> {
  const url = `${GITHUB_API}/repos/${repoPath(repo)}/pulls?state=all&per_page=10&head=${encodeURIComponent(`${repo.owner}:${branch}`)}`;
  const response = await request(url, 'application/vnd.github+json', options, true);
  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new EditorError('source.bad-response', 'GitHub의 Pull Request 목록을 읽지 못했습니다.', { cause, details: [url] });
  }
  const parsed = pullListSchema.safeParse(body);
  if (!parsed.success) throw new EditorError('source.bad-response', 'GitHub의 Pull Request 목록 모양이 예상과 다릅니다.', { details: [url] });
  const latest = [...parsed.data].sort((a, b) => b.number - a.number)[0];
  if (!latest) return null;
  return { number: latest.number, state: latest.merged_at ? 'merged' : latest.state, mergedAt: latest.merged_at ?? null, url: latest.html_url, title: latest.title };
}

const openPullsSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    html_url: z.string().startsWith('https://github.com/'),
    title: z.string(),
    head: z.object({ ref: z.string() }),
  }),
);
const pullFilesSchema = z.array(z.object({ filename: z.string() }));

export interface OpenPullRequest {
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly branch: string;
}

/**
 * 경로 앞부분(prefix)의 파일을 바꾸는 열린 Pull Request(로드맵 잠금 H-4, 로드맵 편집기 정책안 3절 4).
 * 라벨이 아니라 Pull Request가 바꾸는 파일 목록으로 봅니다(21.3). 같은 묶음을 다시 내보낼 때는 그 브랜치(exceptBranch)를 뺍니다.
 * API: 열린 Pull Request 목록 1번 + 열린 Pull Request마다 파일 목록 1번.
 */
export async function fetchOpenPullRequestsTouching(
  repo: RepoRef,
  prefix: string,
  options: GitHubRequestOptions & { readonly exceptBranch?: string | null } = {},
): Promise<OpenPullRequest[]> {
  const url = `${GITHUB_API}/repos/${repoPath(repo)}/pulls?state=open&per_page=100`;
  const response = await request(url, 'application/vnd.github+json', options, true);
  const parsed = openPullsSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new EditorError('source.bad-response', 'GitHub의 열린 Pull Request 목록 모양이 예상과 다릅니다.', { details: [url] });
  const result: OpenPullRequest[] = [];
  for (const pull of parsed.data) {
    if (options.exceptBranch && pull.head.ref === options.exceptBranch) continue;
    const filesUrl = `${GITHUB_API}/repos/${repoPath(repo)}/pulls/${pull.number}/files?per_page=100`;
    const files = pullFilesSchema.safeParse(await (await request(filesUrl, 'application/vnd.github+json', options, true)).json().catch(() => null));
    if (!files.success) throw new EditorError('source.bad-response', 'GitHub의 Pull Request 파일 목록 모양이 예상과 다릅니다.', { details: [filesUrl] });
    if (files.data.some((file) => file.filename.startsWith(prefix))) result.push({ number: pull.number, url: pull.html_url, title: pull.title, branch: pull.head.ref });
  }
  return result;
}

/** 커밋의 파일 목록(재귀 트리)을 읽습니다. API 1번. */
export async function fetchTree(repo: RepoRef, commit: string, options: GitHubRequestOptions = {}): Promise<TreeEntry[]> {
  const url = `${GITHUB_API}/repos/${repoPath(repo)}/git/trees/${commit}?recursive=1`;
  const response = await request(url, 'application/vnd.github+json', options);
  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new EditorError('source.bad-response', 'GitHub의 파일 목록을 읽지 못했습니다.', { cause, details: [url] });
  }
  const parsed = treeResponseSchema.safeParse(body);
  if (!parsed.success) throw new EditorError('source.bad-response', 'GitHub의 파일 목록 모양이 예상과 다릅니다.', { details: [url] });
  if (parsed.data.truncated) {
    throw new EditorError('source.truncated', 'GitHub가 파일 목록을 잘라 보냈습니다(저장소가 너무 큼). 저장소 zip을 여세요.');
  }
  return parsed.data.tree;
}

/** 트리에서 불러올 파일(정해진 폴더 아래의 일반 파일)만 고릅니다. */
export function selectSourceEntries(
  tree: readonly TreeEntry[],
  roots: readonly string[],
): { entries: TreeEntry[]; warnings: string[] } {
  const entries: TreeEntry[] = [];
  const warnings: string[] = [];
  for (const item of tree) {
    if (item.type !== 'blob' || !isUnderRoots(item.path, roots)) continue;
    if (item.mode === '120000') {
      warnings.push(`링크(심볼릭 링크)라 불러오지 않았습니다: ${item.path}`);
      continue;
    }
    if (item.mode !== '100644' && item.mode !== '100755') {
      warnings.push(`알 수 없는 파일 종류(${item.mode})라 불러오지 않았습니다: ${item.path}`);
      continue;
    }
    const problem = zipPathProblem(item.path);
    if (problem) {
      throw new EditorError('source.bad-response', `저장소에 편집기가 다룰 수 없는 경로가 있습니다: ${problem}.`, {
        details: [item.path],
      });
    }
    entries.push(item);
  }
  entries.sort(compareByPath);
  return { entries, warnings };
}

export interface GitHubLoadOptions extends GitHubRequestOptions {
  readonly repo: RepoRef;
  /** 브랜치 이름이나 커밋 SHA */
  readonly ref: string;
  readonly roots?: readonly string[];
  readonly concurrency?: number;
  readonly onProgress?: (progress: LoadProgress) => void;
}

interface FetchedFile {
  readonly file: SourceFile;
  readonly bytes: Uint8Array;
}

export async function loadFromGitHub(options: GitHubLoadOptions): Promise<LoadedSource> {
  const roots = options.roots ?? SOURCE_ROOTS;
  const report = options.onProgress ?? (() => undefined);
  const refIsCommit = SHA40.test(options.ref);

  report({ step: 'commit' });
  const commit = refIsCommit ? options.ref : await fetchCommitSha(options.repo, options.ref, options);

  report({ step: 'tree' });
  const tree = await fetchTree(options.repo, commit, options);
  const { entries, warnings } = selectSourceEntries(tree, roots);
  if (entries.length === 0) {
    throw new EditorError('source.empty', `저장소의 ${roots.join(', ')} 아래에 파일이 없습니다. 저장소와 브랜치를 확인하세요.`);
  }

  // 파일 하나가 실패하면 나머지 받기도 멈춥니다. 사용자가 취소해도 같습니다.
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', onAbort);
  const fileOptions: GitHubRequestOptions = { fetch: options.fetch, signal: controller.signal };

  const total = entries.length;
  let done = 0;
  report({ step: 'files', done, total });

  let fetched: FetchedFile[];
  try {
    fetched = await mapLimit(entries, options.concurrency ?? 8, async (entry) => {
      try {
        const url = `${GITHUB_RAW}/${repoPath(options.repo)}/${commit}/${encodePath(entry.path)}`;
        const response = await request(url, '*/*', fileOptions);
        const bytes = new Uint8Array(await response.arrayBuffer());
        const gitSha = await gitBlobSha1Hex(bytes);
        if (gitSha !== entry.sha || (entry.size !== undefined && entry.size !== bytes.byteLength)) {
          throw new EditorError('source.hash-mismatch', '받은 파일이 저장소의 파일과 다릅니다. 다시 불러오세요.', {
            details: [entry.path, `저장소 ${entry.sha}`, `받은 파일 ${gitSha}`],
          });
        }
        const sha256 = await sha256Hex(bytes);
        done += 1;
        report({ step: 'files', done, total });
        return { file: { path: entry.path, size: bytes.byteLength, sha256, gitSha }, bytes };
      } catch (error) {
        controller.abort();
        throw error;
      }
    });
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
  throwIfAborted(options.signal);

  const contents = new Map<string, Uint8Array>();
  for (const item of fetched) contents.set(item.file.sha256, item.bytes);
  const files = fetched.map((item) => item.file);
  const now = new Date().toISOString();
  const bundle: SourceBundle = {
    kind: 'dsl.source-bundle',
    schemaVersion: 1,
    id: `src-${ulid()}`,
    repo: { owner: options.repo.owner, name: options.repo.name },
    ref: refIsCommit ? null : options.ref,
    commit,
    via: 'github',
    zip: null,
    loadedAt: now,
    roots: [...roots],
    files,
    verification: { method: 'git-tree', checkedAt: now, matched: files.length, total: files.length },
    fingerprint: await computeFingerprint(files),
    warnings,
  };
  return { bundle: sourceBundleSchema.parse(bundle), contents };
}

export interface TreeComparison {
  readonly matched: number;
  readonly total: number;
  readonly mismatched: readonly string[];
  readonly missing: readonly string[];
  readonly extra: readonly string[];
}

/** 묶음의 파일을 기준 커밋의 GitHub 트리와 대조합니다. API 1번. */
export async function compareWithGitHubTree(bundle: SourceBundle, options: GitHubRequestOptions = {}): Promise<TreeComparison> {
  if (!bundle.commit) {
    throw new EditorError('source.not-found', '기준 커밋을 모르는 묶음이라 GitHub 트리와 대조할 수 없습니다.');
  }
  const tree = await fetchTree(bundle.repo, bundle.commit, options);
  const { entries } = selectSourceEntries(tree, bundle.roots);
  const expected = new Map(entries.map((entry) => [entry.path, entry.sha]));
  const mismatched: string[] = [];
  const extra: string[] = [];
  let matched = 0;
  for (const file of bundle.files) {
    const sha = expected.get(file.path);
    if (sha === undefined) extra.push(file.path);
    else if (sha !== file.gitSha) mismatched.push(file.path);
    else matched += 1;
    expected.delete(file.path);
  }
  return { matched, total: bundle.files.length, mismatched, missing: [...expected.keys()], extra };
}

export function isFullMatch(comparison: TreeComparison): boolean {
  return (
    comparison.mismatched.length === 0 &&
    comparison.missing.length === 0 &&
    comparison.extra.length === 0 &&
    comparison.matched === comparison.total
  );
}
