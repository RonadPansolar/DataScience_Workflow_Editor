// 라이브러리 빌드 시험 준비(데이터베이스 편집기 정책 13.2 "저장소 빌드"·"적용"·"왕복", 13.3 표본 문서).
//
// 라이브러리 복제본(main 브랜치, 깨끗한 작업 트리)에서 다음을 합니다.
//   1. 유형별 표본 7개(samples/types/*.md)와 그림 하나를 편집 묶음 하나로 묶어, 편집기와 같은 코드로 내보내기 전 검사를 하고
//      반영 zip을 만듭니다. 차단 오류가 하나라도 있으면 멈춥니다.
//   2. 적용 도구(tools/apply-bundle/apply.ts)로 그 반영 zip을 복제본에 적용합니다(manifest의 브랜치와 커밋 하나).
//   3. 묶음에 들지 않은 기존 페이지를 모두 역변환한 뒤 다시 변환해 작업 트리에 씁니다(왕복). 차단 오류가 있거나
//      두 번째 변환이 첫 번째와 다르면 멈춥니다.
// 그다음 워크플로(.github/workflows/library-build.yml)가 복제본에서 `pnpm index`와 `pnpm build`를 돌립니다.
//
//   node tests/library/build-samples.ts --repo <라이브러리 복제본> [--zip <반영 zip을 남길 경로>]
//
// 끝 코드: 0 준비됨, 1 사용법 오류, 2 표본이나 왕복이 검사를 통과하지 못함, 3 적용 도구가 멈춤
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import katex from 'katex';
import pkg from '../../package.json' with { type: 'json' };
import { decodeUtf8 } from '../../src/core/bytes.ts';
import { buildConvertLibrary, contextFor, fileIdOf } from '../../src/core/convert/context.ts';
import { convertPage } from '../../src/core/convert/convert.ts';
import { reversePage } from '../../src/core/convert/reverse.ts';
import type { ConvertContext } from '../../src/core/convert/types.ts';
import { exportBundle, planBundle } from '../../src/core/edit/export.ts';
import { buildOverlay } from '../../src/core/edit/overlay.ts';
import type { Draft, DraftAsset, EditBundle } from '../../src/core/edit/types.ts';
import { describeError } from '../../src/core/errors.ts';
import { sha256Hex } from '../../src/core/hash.ts';
import { loadLibraryData } from '../../src/core/library/load.ts';
import { loadFromRepoZip } from '../../src/core/source/repo-zip.ts';
import { ApplyError, applyBundle } from '../../tools/apply-bundle/apply.ts';

const REPO = { owner: 'RonadPansolar', name: 'DataScience_Workflow_Library' };
const SAMPLES = new URL('../../samples/types/', import.meta.url);
const BUNDLE_ID = 'bnd-01M9SAMP1E5W8B9G3K7R2Q4D6N';

/** 표본 편집 원문과 라이브러리 경로. 새 페이지는 .mdx(B-0e), 기존 페이지(작업 단계, 개요)는 원래 경로입니다(정책 12.4, 14.2). */
const PAGES = [
  { file: 'theory.md', path: 'content/kb/theory/statistics/variance-and-standard-deviation.mdx' },
  { file: 'code.md', path: 'content/kb/code/pandas/pandas-value-counts.mdx' },
  { file: 'error.md', path: 'content/kb/errors/pandas/pandas-valueerror-length-mismatch.mdx' },
  { file: 'term.md', path: 'content/kb/glossary/term-variance.mdx' },
  { file: 'guide.md', path: 'content/kb/guides/guide-customer-data-quality.mdx' },
  { file: 'step.md', path: 'content/kb/steps/data-understanding/du-explore-data.mdx' },
  { file: 'overview.md', path: 'content/kb/theory/index.mdx' },
] as const;

const IMAGES = [
  {
    file: 'variance-and-standard-deviation--spread-comparison.png',
    path: 'content/kb/theory/statistics/_assets/variance-and-standard-deviation/variance-and-standard-deviation--spread-comparison.png',
    type: 'image/png',
  },
] as const;

class SampleError extends Error {}

function git(repo: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** 수식 검사(B-32): 편집기와 같은 KaTeX 설정 */
const checkMath: NonNullable<ConvertContext['checkMath']> = (tex, display) => {
  try {
    katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', output: 'mathml' });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message.replace(/^KaTeX parse error: /, '') : String(error);
  }
};

function parseArgs(argv: readonly string[]): { repo: string; zip: string | null } {
  let repo: string | null = null;
  let zip: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') repo = argv[++i] ?? null;
    else if (argv[i] === '--zip') zip = argv[++i] ?? null;
    else throw new SampleError(`모르는 인자입니다: ${argv[i]}`);
  }
  if (!repo) throw new SampleError('사용법: node tests/library/build-samples.ts --repo <라이브러리 복제본> [--zip <반영 zip 경로>]');
  return { repo: resolve(repo), zip: zip ? resolve(zip) : null };
}

async function main(): Promise<number> {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
  const { repo } = args;

  // 복제본의 HEAD를 GitHub 저장소 zip과 같은 모양(커밋이 적힌 zip)으로 묶어, 편집기의 "저장소 zip 열기"로 읽습니다.
  const commit = git(repo, ['rev-parse', 'HEAD']);
  const archive = execFileSync('git', ['-C', repo, 'archive', '--format=zip', `--prefix=${REPO.name}-${commit}/`, commit], { maxBuffer: 512 * 1024 * 1024 });
  const loaded = await loadFromRepoZip(new Uint8Array(archive), { fileName: `${REPO.name}-${commit}.zip`, expectedRepo: REPO });
  const shaByPath = new Map(loaded.bundle.files.map((file) => [file.path, file.sha256]));
  const read = (path: string) => {
    const sha = shaByPath.get(path);
    return sha ? loaded.contents.get(sha) : undefined;
  };
  const data = await loadLibraryData(loaded.bundle, async (sha) => loaded.contents.get(sha));
  const paths = loaded.bundle.files.map((file) => file.path);
  const library = buildConvertLibrary({ kb: data.kb, read, paths });
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  console.log(`라이브러리 ${REPO.owner}/${REPO.name} ${commit.slice(0, 7)}: 파일 ${paths.length}개, 지식 베이스 ${data.kb.pages.length}쪽`);

  // 1. 표본을 편집 묶음 하나로 내보냅니다.
  const drafts: Draft[] = PAGES.map(({ file, path }) => {
    const base = shaByPath.get(path) ?? null;
    return {
      key: `${BUNDLE_ID}|${path}`,
      bundleId: BUNDLE_ID,
      path,
      source: readFileSync(new URL(file, SAMPLES), 'utf8'),
      baseSha256: base,
      isNew: base === null,
      updatedAt: now,
    };
  });
  const assets: DraftAsset[] = await Promise.all(
    IMAGES.map(async ({ file, path, type }) => {
      const bytes = new Uint8Array(readFileSync(new URL(file, SAMPLES)));
      return {
        key: `${BUNDLE_ID}|${path}`,
        bundleId: BUNDLE_ID,
        path,
        data: bytes,
        sha256: await sha256Hex(bytes),
        size: bytes.byteLength,
        type,
        baseSha256: shaByPath.get(path) ?? null,
        deleted: false,
        updatedAt: now,
      };
    }),
  );
  const overlay = buildOverlay({ base: { kb: data.kb, library, paths }, drafts, assets, today, checkMath });
  const plan = await planBundle({ drafts, assets, source: loaded.bundle, read, library: overlay.library, today, checkMath });
  for (const item of plan.checks.items) {
    console.log(`  [${item.level}] ${item.rule ?? '-'} ${item.path ?? ''}${item.line ? `:${item.line}` : ''} ${item.message}`);
  }
  console.log(`내보내기 전 검사: 차단 ${plan.checks.errors}, 경고 ${plan.checks.warnings}, 알림 ${plan.checks.notices}`);
  if (plan.checks.errors > 0) {
    console.error('표본에 차단 오류가 있어 멈춥니다. 위 목록의 [error] 줄을 고치세요.');
    return 2;
  }
  const bundle: EditBundle = {
    id: BUNDLE_ID,
    name: '라이브러리 빌드 시험 표본',
    summary: 'library-build-samples',
    kind: 'content',
    sourceId: loaded.bundle.id,
    repo: `${REPO.owner}/${REPO.name}`,
    ref: 'main',
    baseCommit: commit,
    createdAt: now,
    updatedAt: now,
    status: 'editing',
    exportedAt: null,
    exported: null,
    branch: null,
    prNumber: null,
    report: null,
  };
  const written = await exportBundle({ bundle, plan, source: loaded.bundle, editorVersion: pkg.version, applicable: true });
  if (args.zip) writeFileSync(args.zip, written.bytes);
  console.log(`반영 zip: ${written.fileName} (${written.bytes.byteLength} 바이트, 파일 ${plan.files.length}개)${args.zip ? ` → ${args.zip}` : ''}`);

  // 2. 적용 도구로 적용합니다.
  try {
    const result = await applyBundle({ zip: written.bytes, repo, toolVersion: pkg.version });
    console.log(`적용: 브랜치 ${result.branch}, 커밋 ${result.commit?.slice(0, 7) ?? '(없음)'}, 파일 ${result.files}개`);
    for (const note of result.notes) console.log(`  ${note}`);
  } catch (error) {
    if (error instanceof ApplyError) {
      console.error(`적용 도구가 멈췄습니다(${error.code}): ${error.message}`);
      for (const line of error.details) console.error(`  ${line}`);
      return 3;
    }
    throw error;
  }

  // 3. 나머지 기존 페이지 왕복: 역변환 → 변환. 차단 오류 0, 고정점이어야 합니다.
  const inBundle = new Set<string>(PAGES.map((page) => page.path));
  let same = 0;
  let normalized = 0;
  const problems: string[] = [];
  for (const page of data.kb.pages) {
    // 템플릿(templates/)은 지식 베이스 페이지가 아니므로 왕복하지 않습니다.
    if (!page.path.startsWith('content/kb/') || inBundle.has(page.path)) continue;
    const text = decodeUtf8(read(page.path)!, false);
    const reversed = reversePage(text, { fileId: fileIdOf(page.path), index: library.index });
    const ctx = contextFor(library, page.path, { today, checkMath });
    const first = convertPage(reversed.source, ctx);
    for (const d of first.diagnostics) if (d.level === 'error') problems.push(`${page.path}:${d.line ?? '?'} ${d.rule} ${d.message}`);
    const second = convertPage(reversePage(first.output, { fileId: fileIdOf(page.path), index: library.index }).source, ctx);
    if (second.output !== first.output) problems.push(`${page.path}: 다시 변환한 출력이 첫 출력과 다릅니다(고정점 아님)`);
    if (first.output === text) {
      same++;
      continue;
    }
    normalized++;
    writeFileSync(join(repo, page.path), first.output);
  }
  console.log(`왕복: 기존 페이지 ${same + normalized}쪽 가운데 바이트까지 같음 ${same}, 정규화 ${normalized}`);
  if (problems.length > 0) {
    console.error('왕복에서 문제가 났습니다.');
    for (const line of problems) console.error(`  ${line}`);
    return 2;
  }
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const { title, details } = describeError(error);
    console.error(title);
    for (const line of details) console.error(`  ${line}`);
    process.exitCode = 2;
  },
);
