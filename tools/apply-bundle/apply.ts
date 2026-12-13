// 반영 zip 적용 도구(데이터베이스 편집기 정책 12.10, 계획 4.1).
// Claude 세션이 라이브러리 저장소 복제본에서 씁니다. zip과 manifest를 검사하고, 기준 커밋 뒤 main에서 묶음의 파일이
// 바뀌지 않았는지 확인한 뒤, manifest의 브랜치에 커밋 하나를 만듭니다. 올리기(push), Pull Request 열기, 합치기는 하지 않습니다.
//
//   node tools/apply-bundle/apply.ts <반영 zip> --repo <라이브러리 복제본> [--dry-run] [--onto-existing] [--json]
//
// 끝 코드: 0 적용함(또는 --dry-run 통과), 1 사용법 오류, 2 zip을 적용할 수 없음, 3 저장소 상태나 충돌로 멈춤
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../../package.json' with { type: 'json' };
import { NOTEBOOK_ROOT, ROADMAP_ROOT, type ChangeManifest } from '../../src/core/bundle/manifest.ts';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { describeError, isEditorError } from '../../src/core/errors.ts';
import { sha256Hex } from '../../src/core/hash.ts';

export type ApplyErrorCode = 'bundle' | 'not-applicable' | 'repo' | 'conflict' | 'branch';

export class ApplyError extends Error {
  readonly code: ApplyErrorCode;
  readonly details: readonly string[];
  constructor(code: ApplyErrorCode, message: string, details: readonly string[] = []) {
    super(message);
    this.name = 'ApplyError';
    this.code = code;
    this.details = details;
  }
}

/** 열린 Pull Request 하나(로드맵 잠금 H-4 확인용) */
export interface OpenPullRequest {
  readonly number: number;
  readonly headRefName: string;
  /** 이 Pull Request가 바꾸는 파일 경로 */
  readonly files: readonly string[];
}

function ghApi<T>(path: string): T {
  const out = execFileSync('gh', ['api', '-H', 'Accept: application/vnd.github+json', path], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out) as T;
}

/**
 * gh의 REST 호출로 라이브러리 저장소의 열린 Pull Request와 바뀌는 파일을 읽습니다.
 * Claude 세션에서는 GraphQL(gh pr list 등)을 쓸 수 없어 REST(gh api)만 씁니다.
 */
export function ghOpenPullRequests(repo: string): OpenPullRequest[] {
  const result: OpenPullRequest[] = [];
  for (let page = 1; page <= 10; page++) {
    const pulls = ghApi<{ number: number; head: { ref: string } }[]>(`repos/${repo}/pulls?state=open&per_page=100&page=${page}`);
    for (const pull of pulls) {
      const files: string[] = [];
      for (let filePage = 1; filePage <= 30; filePage++) {
        const batch = ghApi<{ filename: string; previous_filename?: string }[]>(`repos/${repo}/pulls/${pull.number}/files?per_page=100&page=${filePage}`);
        for (const file of batch) files.push(file.filename, ...(file.previous_filename ? [file.previous_filename] : []));
        if (batch.length < 100) break;
      }
      result.push({ number: pull.number, headRefName: pull.head.ref, files });
    }
    if (pulls.length < 100) break;
  }
  return result;
}

export interface ApplyOptions {
  readonly zip: Uint8Array;
  /** 라이브러리 저장소 복제본(작업 트리) */
  readonly repo: string;
  /** 검사만 하고 아무것도 바꾸지 않음 */
  readonly dryRun?: boolean;
  /** 고쳐서 다시 내보낸 zip: 이미 있는 묶음 브랜치에 커밋을 더함(로드맵 편집기 정책안 3절 5, 적용 프롬프트 5) */
  readonly ontoExisting?: boolean;
  /** 이 도구가 아는 편집기 판. manifest의 판이 더 새로우면 멈춤(데이터베이스 편집기 정책 12.10, 적용 프롬프트 2) */
  readonly toolVersion?: string;
  /** 로드맵 묶음의 잠금(H-4) 확인에 쓸 열린 Pull Request 목록. 기본은 gh로 읽음 */
  readonly openPullRequests?: (repo: string) => Promise<readonly OpenPullRequest[]> | readonly OpenPullRequest[];
}

export interface ApplyResult {
  readonly dryRun: boolean;
  /** 라이브러리 저장소(owner/name) */
  readonly repo: string;
  readonly bundle: ChangeManifest['bundle'];
  readonly branch: string;
  /** 만든 커밋. --dry-run이거나 바뀐 것이 없으면 null */
  readonly commit: string | null;
  /** 적용을 시작한 main 커밋 */
  readonly head: string;
  readonly base: string;
  readonly files: number;
  readonly labels: readonly string[];
  readonly pullRequest: ChangeManifest['pullRequest'];
  /** Pull Request 본문을 적어 둔 파일(gh pr create --body-file) */
  readonly bodyFile: string | null;
  readonly touchesRoadmap: boolean;
  readonly touchesNotebooks: boolean;
  readonly notes: readonly string[];
}

function git(root: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function gitBytes(root: string, args: readonly string[]): Buffer | null {
  try {
    return execFileSync('git', ['-C', root, ...args], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 512 * 1024 * 1024 });
  } catch {
    return null;
  }
}

function gitOk(root: string, args: readonly string[]): boolean {
  try {
    execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** 저장소 안의 경로만 돌려줍니다. 가는 길에 심볼릭 링크가 있으면 멈춥니다(정책 12.11). */
function safeTarget(root: string, path: string): string {
  const target = resolve(root, path);
  if (!target.startsWith(root + sep)) throw new ApplyError('repo', '저장소 밖을 가리키는 경로입니다.', [path]);
  let current = root;
  for (const segment of path.split('/').slice(0, -1)) {
    current = join(current, segment);
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new ApplyError('repo', '경로에 심볼릭 링크가 있어 쓰지 않습니다.', [path]);
  }
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw new ApplyError('repo', '심볼릭 링크인 파일은 바꾸지 않습니다.', [path]);
  return target;
}

function sameRepo(remote: string, repo: string): boolean {
  const normalized = remote.replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();
  const name = repo.toLowerCase();
  return normalized.endsWith(`/${name}`) || normalized.endsWith(`:${name}`);
}

async function blobSha(root: string, spec: string): Promise<string | null> {
  const bytes = gitBytes(root, ['cat-file', 'blob', spec]);
  return bytes ? sha256Hex(new Uint8Array(bytes)) : null;
}

export async function applyBundle(options: ApplyOptions): Promise<ApplyResult> {
  const toolVersion = options.toolVersion ?? pkg.version;
  let bundle;
  try {
    bundle = await readChangeBundle(options.zip, toolVersion);
  } catch (error) {
    if (isEditorError(error)) {
      const described = describeError(error);
      throw new ApplyError('bundle', described.title, described.details);
    }
    throw error;
  }
  const { manifest } = bundle;
  if (!manifest.applicable) {
    throw new ApplyError(
      'not-applicable',
      `적용할 수 없는 검토용 zip입니다(applicable: false, 오류 ${manifest.checks.errors}개). 편집기의 내보내기 화면에서 반영 zip을 다시 내보내세요.`,
      manifest.checks.items
        .filter((item) => item.level === 'error')
        .map((item) => `${item.rule ? `[${item.rule}] ` : ''}${item.path ? `${item.path} ` : ''}${item.message}`),
    );
  }

  let root: string;
  try {
    root = realpathSync(git(resolve(options.repo), ['rev-parse', '--show-toplevel']));
  } catch {
    throw new ApplyError('repo', 'Git 저장소가 아닙니다. 라이브러리 저장소를 복제한 폴더를 --repo로 주세요.', [options.repo]);
  }
  const notes: string[] = [];
  let remote: string | null = null;
  try {
    remote = git(root, ['remote', 'get-url', 'origin']);
  } catch {
    notes.push('origin 원격 저장소가 없어 저장소 이름과 origin/main을 확인하지 못했습니다.');
  }
  if (remote !== null && !sameRepo(remote, manifest.base.repo)) {
    throw new ApplyError('repo', `이 복제본(origin)은 반영 zip의 저장소 ${manifest.base.repo}가 아닙니다.`, [remote]);
  }
  const dirty = git(root, ['status', '--porcelain', '--untracked-files=all']);
  if (dirty) throw new ApplyError('repo', '작업 트리에 커밋하지 않은 변경이 있습니다. 정리한 뒤 다시 실행하세요.', dirty.split('\n').slice(0, 20));
  const current = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (current !== 'main') {
    throw new ApplyError('repo', `지금 브랜치가 ${current}입니다. git switch main && git pull --ff-only로 최신 main을 받은 뒤 다시 실행하세요.`);
  }
  const head = git(root, ['rev-parse', 'HEAD']);
  if (remote !== null && gitOk(root, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main'])) {
    const originMain = git(root, ['rev-parse', 'refs/remotes/origin/main']);
    if (originMain !== head) {
      throw new ApplyError('repo', '로컬 main이 origin/main과 다릅니다. git fetch origin && git pull --ff-only로 맞춘 뒤 다시 실행하세요.', [
        `main ${head.slice(0, 7)}, origin/main ${originMain.slice(0, 7)}`,
      ]);
    }
  }
  if (head !== manifest.base.commit) {
    notes.push(`기준 커밋 ${manifest.base.commit.slice(0, 7)} 뒤 main(${head.slice(0, 7)})이 앞서 있어, 묶음의 파일이 그사이 바뀌지 않았는지 확인하고 최신 main 위에 적용합니다(정책 12.3).`);
  }

  // 기준 커밋 뒤 main에서 묶음의 파일이 바뀌었으면 멈춥니다(정책 12.3, 적용 프롬프트 3).
  const conflicts: string[] = [];
  for (const file of manifest.files) {
    if (file.action === 'add') {
      if ((await blobSha(root, `HEAD:${file.path}`)) !== null) conflicts.push(`${file.path}: 더하려는 파일이 main에 이미 있습니다`);
      continue;
    }
    const basePath = file.action === 'rename' ? file.from : file.path;
    const now = await blobSha(root, `HEAD:${basePath}`);
    if (now === null) conflicts.push(`${basePath}: 기준 커밋 뒤 main에서 없어졌습니다`);
    else if (now !== file.baseSha256) conflicts.push(`${basePath}: 기준 커밋 뒤 main에서 바뀌었습니다`);
    if (file.action === 'rename' && (await blobSha(root, `HEAD:${file.path}`)) !== null) conflicts.push(`${file.path}: 옮길 자리에 main의 파일이 이미 있습니다`);
  }
  if (conflicts.length > 0) {
    throw new ApplyError(
      'conflict',
      '기준 커밋 뒤 main에서 묶음의 파일이 바뀌어 적용을 멈춥니다. 편집기에서 최신 main을 다시 불러와 맞춘 뒤 다시 내보내세요(정책 12.3).',
      conflicts,
    );
  }

  const touched = manifest.files.flatMap((file) => (file.action === 'rename' ? [file.path, file.from] : [file.path]));
  const touchedSet = new Set(touched);
  const localBranch = gitOk(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${manifest.branch}`]);
  const remoteBranch = gitOk(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${manifest.branch}`]);
  if ((localBranch || remoteBranch) && !options.ontoExisting) {
    throw new ApplyError(
      'branch',
      `브랜치 ${manifest.branch}가 이미 있습니다. 고쳐서 다시 내보낸 zip이면 --onto-existing으로 그 브랜치에 커밋을 더합니다.`,
    );
  }
  if (options.ontoExisting) {
    if (!localBranch && !remoteBranch) throw new ApplyError('branch', `--onto-existing인데 브랜치 ${manifest.branch}가 없습니다(git fetch origin 뒤 다시 확인하세요).`);
    // 그 브랜치에 이 묶음 밖의 변경이 있으면 멈춥니다(적용 프롬프트 "manifest에 없는 파일 고치기" 금지).
    const ref = localBranch ? manifest.branch : `origin/${manifest.branch}`;
    const forkPoint = git(root, ['merge-base', 'HEAD', ref]);
    const changed = git(root, ['diff', '--name-only', '--no-renames', forkPoint, ref]).split('\n').filter(Boolean);
    const outside = changed.filter((path) => !touchedSet.has(path));
    if (outside.length > 0) {
      throw new ApplyError('conflict', `브랜치 ${manifest.branch}에 이 묶음 밖의 변경이 있어 멈춥니다. 관리자에게 확인하세요.`, outside.slice(0, 20));
    }
  }
  const touchesRoadmap = touched.some((path) => path.startsWith(ROADMAP_ROOT));
  if (touchesRoadmap) {
    // content/roadmap/을 바꾸는 열린 Pull Request는 한 번에 하나뿐입니다(로드맵 편집기 정책안 H-4, 정책 12.10).
    let open: readonly OpenPullRequest[];
    try {
      open = await (options.openPullRequests ?? ghOpenPullRequests)(manifest.base.repo);
    } catch {
      throw new ApplyError(
        'repo',
        '열린 로드맵 Pull Request를 확인하지 못해 멈춥니다(로드맵 편집기 정책안 H-4). gh가 설치되어 있고 라이브러리 저장소를 읽을 수 있는지(gh api repos/<저장소>/pulls) 확인한 뒤 다시 실행하세요.',
      );
    }
    const blocking = open.filter((pr) => pr.headRefName !== manifest.branch && pr.files.some((path) => path.startsWith(ROADMAP_ROOT)));
    if (blocking.length > 0) {
      throw new ApplyError(
        'conflict',
        'content/roadmap/을 바꾸는 다른 열린 Pull Request가 있어 멈춥니다(로드맵 편집기 정책안 H-4). 앞 Pull Request가 닫히면 편집기에서 최신 main을 다시 불러와 다시 내보내세요.',
        blocking.map((pr) => `#${pr.number} ${pr.headRefName}`),
      );
    }
    notes.push('content/roadmap/을 바꾸는 다른 열린 Pull Request가 없습니다(H-4 확인).');
  }
  for (const path of touched) safeTarget(root, path);
  const common = {
    repo: manifest.base.repo,
    bundle: manifest.bundle,
    branch: manifest.branch,
    head,
    base: manifest.base.commit,
    files: manifest.files.length,
    labels: manifest.labels,
    pullRequest: manifest.pullRequest,
    touchesRoadmap,
    touchesNotebooks: touched.some((path) => path.startsWith(NOTEBOOK_ROOT)),
  };
  if (options.dryRun) return { ...common, dryRun: true, commit: null, bodyFile: null, notes };

  if (!options.ontoExisting) git(root, ['switch', '--quiet', '-c', manifest.branch]);
  else if (localBranch) git(root, ['switch', '--quiet', manifest.branch]);
  else git(root, ['switch', '--quiet', '-c', manifest.branch, '--track', `origin/${manifest.branch}`]);
  for (const file of manifest.files) {
    if (file.action === 'delete') {
      rmSync(safeTarget(root, file.path), { force: true });
      continue;
    }
    if (file.action === 'rename') rmSync(safeTarget(root, file.from), { force: true });
    const target = safeTarget(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bundle.files.get(file.path)!);
  }
  // 작업 트리는 깨끗했으므로 바뀐 것은 이 도구가 쓴 파일뿐입니다. 그래도 커밋 전에 목록과 내용을 다시 확인합니다.
  git(root, ['add', '--all', '--', '.']);
  const staged = git(root, ['diff', '--cached', '--name-only', '--no-renames']).split('\n').filter(Boolean);
  const extra = staged.filter((path) => !touchedSet.has(path));
  if (extra.length > 0) throw new ApplyError('repo', 'manifest에 없는 파일이 커밋에 들어가려 합니다. 작업 트리를 확인하세요.', extra);
  const wrong: string[] = [];
  for (const file of manifest.files) {
    if (file.action !== 'delete' && (await blobSha(root, `:${file.path}`)) !== file.sha256) wrong.push(`${file.path}: 커밋할 내용이 manifest의 해시와 다릅니다(.gitignore나 줄바꿈 설정을 확인하세요)`);
    const gone = file.action === 'delete' ? file.path : file.action === 'rename' ? file.from : null;
    if (gone && (await blobSha(root, `:${gone}`)) !== null) wrong.push(`${gone}: 지워지지 않았습니다`);
  }
  if (wrong.length > 0) throw new ApplyError('repo', '커밋할 내용이 반영 zip과 다릅니다.', wrong);
  let commit: string | null = null;
  if (staged.length === 0) {
    notes.push('브랜치에 이미 같은 내용이 있어 새 커밋을 만들지 않았습니다.');
  } else {
    git(root, ['commit', '--quiet', '-m', manifest.commit]);
    commit = git(root, ['rev-parse', 'HEAD']);
  }
  const bodyFile = join(tmpdir(), `apply-bundle-${manifest.bundle.id}-pr-body.md`);
  writeFileSync(bodyFile, `${manifest.pullRequest.body}\n`);
  return { ...common, dryRun: false, commit, bodyFile, notes };
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** 사람이 읽는 결과와 다음 차례 */
export function describeResult(result: ApplyResult): string {
  const lines: string[] = [];
  lines.push(
    result.dryRun
      ? `검사를 통과했습니다(--dry-run이라 아무것도 바꾸지 않았습니다): "${result.bundle.name}", 파일 ${result.files}개, 브랜치 ${result.branch}`
      : `적용했습니다: "${result.bundle.name}", 파일 ${result.files}개, 브랜치 ${result.branch}${result.commit ? `, 커밋 ${result.commit.slice(0, 7)}` : ''}`,
  );
  for (const note of result.notes) lines.push(`알림: ${note}`);
  if (result.dryRun) return lines.join('\n');
  const steps = [
    '적용 전 검사: pnpm install --frozen-lockfile && pnpm index --report .generated/check-report.json\n   오류가 있으면 Pull Request를 열지 말고 결과를 관리자에게 알립니다.',
    ...(result.touchesRoadmap ? ['로드맵 잠금: Pull Request를 열기 직전에 content/roadmap/을 바꾸는 다른 열린 Pull Request가 생기지 않았는지 한 번 더 봅니다(H-4).'] : []),
    `올리기: git push -u origin ${result.branch}`,
    `Pull Request(REST. Claude 세션에서는 gh pr create가 쓰는 GraphQL을 쓸 수 없음):\n   gh api repos/${result.repo}/pulls -f title=${shellQuote(result.pullRequest.title)} -f head=${result.branch} -f base=main -F body=@${result.bodyFile}${
      result.labels.length > 0
        ? `\n   라벨: gh api repos/${result.repo}/issues/<Pull Request 번호>/labels ${result.labels.map((label) => `-f 'labels[]=${label}'`).join(' ')}`
        : ''
    }${result.touchesNotebooks ? '\n   노트북을 바꿨으므로 run-notebooks 라벨로 노트북 실행 작업이 돕니다.' : ''}`,
    '보고: Pull Request 주소, 바뀐 파일 수, 적용 전 검사 결과(경고 포함), 기다릴 Actions 작업을 알립니다. 합치지 않습니다.',
  ];
  lines.push('', '다음 차례(합치기는 관리자가 합니다):', ...steps.map((step, index) => `${index + 1}. ${step}`));
  return lines.join('\n');
}

export const USAGE = [
  '사용법: node tools/apply-bundle/apply.ts <반영 zip> --repo <라이브러리 복제본> [--dry-run] [--onto-existing] [--json]',
  '  --repo           라이브러리 저장소 복제본(없으면 지금 폴더). 최신 main에 깨끗한 상태여야 합니다',
  '  --dry-run        검사만 하고 아무것도 바꾸지 않습니다',
  '  --onto-existing  고쳐서 다시 내보낸 zip을 이미 있는 묶음 브랜치에 커밋으로 더합니다',
  '  --json           결과를 JSON으로 냅니다',
].join('\n');

interface ParsedArgs {
  readonly zip: string | null;
  readonly repo: string;
  readonly flags: ReadonlySet<string>;
  readonly problems: readonly string[];
}

const KNOWN_FLAGS = new Set(['--dry-run', '--onto-existing', '--json']);

export function parseArgs(argv: readonly string[], cwd: string): ParsedArgs {
  let zip: string | null = null;
  let repo = cwd;
  const flags = new Set<string>();
  const problems: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === '--repo') {
      const value = argv[++index];
      if (value === undefined || value.startsWith('--')) problems.push('--repo 뒤에 폴더가 없습니다');
      else repo = value;
    } else if (arg.startsWith('--repo=')) repo = arg.slice('--repo='.length);
    else if (arg.startsWith('--')) {
      if (KNOWN_FLAGS.has(arg)) flags.add(arg);
      else problems.push(`모르는 선택: ${arg}`);
    } else if (zip === null) zip = arg;
    else problems.push(`남는 인자: ${arg}`);
  }
  if (zip === null) problems.push('반영 zip 경로가 없습니다');
  return { zip, repo, flags, problems };
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, process.cwd());
  if (args.problems.length > 0 || args.zip === null) {
    console.error([...args.problems, '', USAGE].join('\n'));
    return 1;
  }
  const json = args.flags.has('--json');
  let zip: Uint8Array;
  try {
    zip = new Uint8Array(readFileSync(args.zip));
  } catch {
    console.error(`반영 zip을 읽지 못했습니다: ${args.zip}\n\n${USAGE}`);
    return 1;
  }
  try {
    const result = await applyBundle({
      zip,
      repo: args.repo,
      dryRun: args.flags.has('--dry-run'),
      ontoExisting: args.flags.has('--onto-existing'),
    });
    console.log(json ? JSON.stringify(result, null, 2) : describeResult(result));
    return 0;
  } catch (error) {
    if (error instanceof ApplyError) {
      if (json) console.log(JSON.stringify({ error: error.code, message: error.message, details: error.details }, null, 2));
      else console.error([`멈춤: ${error.message}`, ...error.details.map((detail) => `  - ${detail}`)].join('\n'));
      return error.code === 'bundle' || error.code === 'not-applicable' ? 2 : 3;
    }
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
