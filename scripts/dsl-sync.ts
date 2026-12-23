/**
 * 라이브러리의 공용 부품(@dsl/schema, @dsl/validate, @dsl/roadmap-ui)을 특정 커밋에 고정해 받습니다
 * (로드맵 편집기 정책안 24.7 "고정", 구축 5-1). 받은 사본은 vendor/dsl/<부품>/에 두고, 커밋과 파일마다의
 * Git blob 해시를 dsl-packages.json에 적습니다. 편집기는 package.json의 link: 의존으로 이 사본을 씁니다.
 *
 *   node scripts/dsl-sync.ts <커밋>   그 커밋의 packages/<부품>/(package.json, src/)을 받아 사본과 잠금 파일을 새로 씀
 *   node scripts/dsl-sync.ts --check  사본이 잠금 파일과 같은지 확인(인터넷 없이, pnpm check)
 *
 * 받을 때는 GitHub API를 한 번(파일 목록), raw 주소를 파일마다 부릅니다. 받은 내용의 blob 해시가 목록과 다르면 멈춥니다.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const LOCK = path.join(ROOT, 'dsl-packages.json');
const VENDOR = path.join(ROOT, 'vendor', 'dsl');
const REPO = 'RonadPansolar/DataScience_Workflow_Library';
const PACKAGES = ['schema', 'validate', 'roadmap-ui'] as const;

interface Lock {
  note: string;
  repo: string;
  commit: string;
  packages: string[];
  files: Record<string, string>;
}

/** Git이 파일 내용에 매기는 blob 해시(git hash-object) */
export function gitBlobSha(data: Uint8Array): string {
  return createHash('sha1').update(`blob ${data.byteLength}\0`).update(data).digest('hex');
}

/** 저장소 경로 packages/<부품>/… → 사본 경로 vendor/dsl/<부품>/… */
function vendorPath(repoPath: string): string {
  return path.join(VENDOR, repoPath.slice('packages/'.length));
}

function wanted(repoPath: string): boolean {
  return PACKAGES.some((name) => repoPath === `packages/${name}/package.json` || repoPath.startsWith(`packages/${name}/src/`));
}

function listVendored(dir = VENDOR): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listVendored(full) : [full];
  });
}

function check(): number {
  if (!fs.existsSync(LOCK)) {
    console.error('dsl-packages.json이 없습니다. node scripts/dsl-sync.ts <커밋>으로 받으세요.');
    return 1;
  }
  const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8')) as Lock;
  const problems: string[] = [];
  for (const [repoPath, sha] of Object.entries(lock.files)) {
    const file = vendorPath(repoPath);
    if (!fs.existsSync(file)) problems.push(`없음: ${repoPath}`);
    else if (gitBlobSha(fs.readFileSync(file)) !== sha) problems.push(`바뀜: ${repoPath}`);
  }
  const known = new Set(Object.keys(lock.files).map(vendorPath));
  for (const file of listVendored()) if (!known.has(file)) problems.push(`잠금에 없는 파일: ${path.relative(ROOT, file)}`);
  if (problems.length > 0) {
    console.error(`공용 부품 사본이 잠금(${lock.commit.slice(0, 7)})과 다릅니다. 사본은 손으로 고치지 않고 라이브러리에서 고친 뒤 다시 받습니다.`);
    for (const problem of problems) console.error(`  ${problem}`);
    return 1;
  }
  console.log(`공용 부품 사본이 잠금과 같습니다(${lock.repo} ${lock.commit.slice(0, 7)}, 파일 ${Object.keys(lock.files).length}개).`);
  return 0;
}

async function sync(commit: string): Promise<number> {
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    console.error('커밋은 40자리 해시로 적습니다(브랜치 이름은 받지 않음).');
    return 2;
  }
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'dsl-editor-sync' };
  const tree = await fetch(`https://api.github.com/repos/${REPO}/git/trees/${commit}?recursive=1`, { headers });
  if (!tree.ok) {
    console.error(`파일 목록을 받지 못했습니다(HTTP ${tree.status}).`);
    return 1;
  }
  const body = (await tree.json()) as { truncated: boolean; tree: { path: string; type: string; sha: string }[] };
  if (body.truncated) {
    console.error('파일 목록이 잘려 왔습니다. 저장소가 너무 큽니다.');
    return 1;
  }
  const entries = body.tree.filter((entry) => entry.type === 'blob' && wanted(entry.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
  for (const name of PACKAGES) {
    if (!entries.some((entry) => entry.path === `packages/${name}/package.json`)) {
      console.error(`그 커밋에 packages/${name}/package.json이 없습니다.`);
      return 1;
    }
  }
  const files: Record<string, string> = {};
  const contents = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const response = await fetch(`https://raw.githubusercontent.com/${REPO}/${commit}/${entry.path}`);
    if (!response.ok) {
      console.error(`${entry.path}를 받지 못했습니다(HTTP ${response.status}).`);
      return 1;
    }
    const data = new Uint8Array(await response.arrayBuffer());
    if (gitBlobSha(data) !== entry.sha) {
      console.error(`${entry.path}의 해시가 파일 목록과 다릅니다.`);
      return 1;
    }
    files[entry.path] = entry.sha;
    contents.set(entry.path, data);
  }
  fs.rmSync(VENDOR, { recursive: true, force: true });
  for (const [repoPath, data] of contents) {
    const file = vendorPath(repoPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  const lock: Lock = {
    note: '라이브러리 공용 부품의 고정 사본(로드맵 편집기 정책안 24.7). vendor/dsl/은 손으로 고치지 않고 node scripts/dsl-sync.ts <커밋>으로 받습니다. pnpm check가 사본과 이 파일을 견줍니다.',
    repo: REPO,
    commit,
    packages: [...PACKAGES],
    files,
  };
  fs.writeFileSync(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`공용 부품 ${entries.length}개 파일을 ${commit.slice(0, 7)}에서 받았습니다.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  process.exitCode = arg === '--check' ? check() : arg ? await sync(arg) : (console.error('사용법: node scripts/dsl-sync.ts <커밋> | --check'), 2);
}
