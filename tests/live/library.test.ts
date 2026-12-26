import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildConvertLibrary, contextFor } from '../../src/core/convert/context.ts';
import { convertPage } from '../../src/core/convert/convert.ts';
import { reversePage } from '../../src/core/convert/reverse.ts';
import { summarizeKb } from '../../src/core/kb/summary.ts';
import { loadLibraryData } from '../../src/core/library/load.ts';
import { roadmapOverview } from '../../src/core/roadmap/overview.ts';
import { fetchCommitSha, fetchTree, loadFromGitHub } from '../../src/core/source/github.ts';
import { loadFromRepoZip } from '../../src/core/source/repo-zip.ts';
import baseline from './library-baseline.json' with { type: 'json' };
import dslLock from '../../dsl-packages.json' with { type: 'json' };
import { readExtensionFiles } from '../../src/core/roadmap/extension.ts';
import { checkRoadmapRules } from '../../src/core/roadmap/rules.ts';
import { writeRoadmap } from '../../src/core/roadmap/write.ts';

// 매일 라이브러리 main을 추적하는 시험입니다(계획 8.3, 데이터베이스 편집기 정책 13.2의 불러오기·라이브러리 추적).
// LIBRARY_COMMIT: 시험할 커밋(없으면 main). LIBRARY_ZIP: 같은 커밋의 GitHub 저장소 zip 경로(없으면 zip 비교를 건너뜀).

const repo = { owner: 'RonadPansolar', name: 'DataScience_Workflow_Library' };
const token = process.env.GITHUB_TOKEN;

// 시험에서만 Actions가 자동으로 주는 토큰을 API 요청에 붙여 호출 한도를 넉넉히 씁니다. 편집기 코드에는 토큰이 없습니다.
const testFetch: typeof fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!token || !url.startsWith('https://api.github.com/')) return fetch(input, init);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
};

let commitPromise: Promise<string> | undefined;
function targetCommit(): Promise<string> {
  commitPromise ??= process.env.LIBRARY_COMMIT
    ? Promise.resolve(process.env.LIBRARY_COMMIT)
    : fetchCommitSha(repo, 'main', { fetch: testFetch });
  return commitPromise;
}

describe('라이브러리 main 추적', () => {
  it('GitHub 불러오기와 저장소 zip이 같은 원본 묶음(파일과 해시)을 만듭니다', async () => {
    const commit = await targetCommit();
    const fromGitHub = await loadFromGitHub({ repo, ref: commit, fetch: testFetch });
    expect(fromGitHub.bundle.commit).toBe(commit);
    expect(fromGitHub.bundle.files.length).toBeGreaterThan(0);
    expect(fromGitHub.bundle.verification.matched).toBe(fromGitHub.bundle.files.length);

    const zipPath = process.env.LIBRARY_ZIP;
    if (!zipPath) return;
    const fromZip = await loadFromRepoZip(new Uint8Array(readFileSync(zipPath)), { fileName: 'library.zip', expectedRepo: repo });
    expect(fromZip.bundle.commit).toBe(commit);
    expect(fromZip.bundle.files).toEqual(fromGitHub.bundle.files);
    expect(fromZip.bundle.fingerprint).toBe(fromGitHub.bundle.fingerprint);
  });

  it(`편집기가 따르는 라이브러리 파일이 기준 커밋 ${baseline.commit.slice(0, 7)}과 같습니다`, async () => {
    const commit = await targetCommit();
    const tree = await fetchTree(repo, commit, { fetch: testFetch });
    const watched = (path: string): boolean =>
      baseline.watch.some((item) => (item.endsWith('/') ? path.startsWith(item) : path === item));
    const current = new Map(tree.filter((entry) => entry.type === 'blob' && watched(entry.path)).map((entry) => [entry.path, entry.sha]));
    const expected = new Map(Object.entries(baseline.files));
    const changed = [...current].filter(([path, sha]) => expected.has(path) && expected.get(path) !== sha).map(([path]) => path);
    const added = [...current.keys()].filter((path) => !expected.has(path));
    const removed = [...expected.keys()].filter((path) => !current.has(path));
    const message = [
      `라이브러리 ${commit.slice(0, 7)}에서 편집기가 따르는 파일이 기준 커밋 ${baseline.commit.slice(0, 7)}과 다릅니다.`,
      '바뀐 내용을 편집기(검사 규칙, 스키마, 불러오기)에 반영한 뒤 tests/live/library-baseline.json을 새 커밋으로 고칩니다.',
    ].join(' ');
    expect({ changed, added, removed }, message).toEqual({ changed: [], added: [], removed: [] });
  });

  it('두 편집기가 실제 로드맵과 페이지를 읽습니다(로드맵 미리보기, 파일 탐색기, 연결)', async () => {
    const commit = await targetCommit();
    const loaded = await loadFromGitHub({ repo, ref: commit, fetch: testFetch });
    const data = await loadLibraryData(loaded.bundle, async (sha256) => loaded.contents.get(sha256));
    expect(data.missing).toEqual([]);
    expect(data.roadmapError).toBeNull();
    const view = data.roadmap!.view;
    expect(view.nodes.filter((node) => node.type === 'phase')).toHaveLength(6);
    // 작업 노드는 모두 같은 id의 작업 단계 페이지에서 제목을 가져옵니다.
    for (const node of view.nodes.filter((candidate) => candidate.type === 'task')) expect(node.page, node.id).not.toBeNull();
    expect(view.edges).toHaveLength(data.roadmap!.file.edges.length);
    // 라이브러리 저장소 검사를 통과한 main이면 화면 검사에도 오류가 없습니다.
    expect(data.roadmap!.problems.filter((problem) => problem.level === 'error')).toEqual([]);
    const kbPages = data.kb.pages.filter((page) => page.root === 'content/kb');
    expect(kbPages.length).toBeGreaterThan(0);
    expect(kbPages.filter((page) => page.frontMatterError)).toEqual([]);

    // 첫 화면 요약(2단계): 숫자끼리 맞고, 저장소 검사를 통과한 main이면 찾지 못한 대상이 없습니다.
    const summary = summarizeKb(data.kb);
    const overview = roadmapOverview(view, data.roadmap!.problems);
    expect(summary.total).toBe(summary.hubs + summary.body);
    const boardTotal = summary.board.draft + summary.board.review + summary.board.published;
    expect(boardTotal + summary.deprecated.length + summary.unknownStatus.length).toBe(summary.body);
    expect(summary.unknownStatus.map((page) => page.path)).toEqual([]);
    expect(summary.links).toMatchObject({ relationsMissing: 0, unresolved: 0, frontMatterErrors: 0, untyped: 0 });
    // 작업 노드와 작업 단계 페이지는 1:1이므로(로드맵 정책 N-5) 단계마다 작업 수가 같습니다.
    const stepPages = summary.collections.find((collection) => collection.type === 'step')!.pages;
    for (const phase of overview.phases) {
      expect(stepPages.filter((page) => page.data?.phase === phase.phase).length, phase.phase).toBe(phase.tasks);
    }
  });

  it('로드맵 편집기: main의 crisp-dm.json은 쓰기 규칙의 정규형이고(왕복 바이트 같음, 정책안 21.2의 7), 편집기 검사에 오류와 로드맵 경고가 없습니다', async () => {
    const commit = await targetCommit();
    const loaded = await loadFromGitHub({ repo, ref: commit, fetch: testFetch });
    const data = await loadLibraryData(loaded.bundle, async (sha256) => loaded.contents.get(sha256));
    const file = data.roadmap!.file;
    const text = new TextDecoder().decode(loaded.contents.get(loaded.bundle.files.find((item) => item.path === 'content/roadmap/crisp-dm.json')!.sha256)!);
    expect(writeRoadmap(file)).toBe(text);
    const byPath = new Map(loaded.bundle.files.map((item) => [item.path, loaded.contents.get(item.sha256)]));
    const extension = readExtensionFiles([...byPath.keys()], (path) => (byPath.get(path) ? new TextDecoder().decode(byPath.get(path)) : null));
    const issues = checkRoadmapRules({ raw: JSON.parse(text), base: file, kb: data.kb, extension: { base: extension, baseKb: data.kb, head: extension } }).issues;
    // 방법을 채우는 동안의 경고(S-7 모자란 슬롯, M-7·M-9 작성 중인 방법)는 라이브러리의 할 일이고 편집기의 어긋남이 아닙니다.
    expect(issues.filter((issue) => issue.level === 'error' || (issue.level === 'warning' && !/^[SM]-/.test(issue.rule)))).toEqual([]);
  });

  it(`고정한 공용 부품(dsl-packages.json ${dslLock.commit.slice(0, 7)})이 라이브러리의 그 커밋과 같고, main에 부품이 있으면 main과도 같습니다(정책안 24.7)`, async () => {
    const pinned = await fetchTree(repo, dslLock.commit, { fetch: testFetch });
    const inPackages = (path: string) => dslLock.packages.some((name) => path === `packages/${name}/package.json` || path.startsWith(`packages/${name}/src/`));
    const at = (tree: readonly { path: string; sha: string; type: string }[]) =>
      Object.fromEntries(tree.filter((entry) => entry.type === 'blob' && inPackages(entry.path)).map((entry) => [entry.path, entry.sha]));
    expect(at(pinned)).toEqual(dslLock.files);
    const main = at(await fetchTree(repo, await targetCommit(), { fetch: testFetch }));
    if (Object.keys(main).length === 0) return; // 라이브러리 main이 아직 공용 부품을 받지 않음(5-1 전)
    expect(main, '라이브러리 main의 공용 부품이 고정한 커밋과 다릅니다. node scripts/dsl-sync.ts <main 커밋>으로 올리고 편집기 시험을 돌리세요.').toEqual(dslLock.files);
  });

  it('변환기 왕복: 모든 페이지를 역변환해 다시 변환하면 차단 오류가 없고, 한 번 더 돌려도 같습니다(정책 9.3, 13.2)', async () => {
    const commit = await targetCommit();
    const loaded = await loadFromGitHub({ repo, ref: commit, fetch: testFetch });
    const data = await loadLibraryData(loaded.bundle, async (sha256) => loaded.contents.get(sha256));
    const byPath = new Map(loaded.bundle.files.map((file) => [file.path, loaded.contents.get(file.sha256)]));
    const library = buildConvertLibrary({ kb: data.kb, read: (path) => byPath.get(path), paths: [...byPath.keys()] });
    const pages = data.kb.pages.filter((page) => page.root === 'content/kb');
    let unchanged = 0;
    for (const page of pages) {
      const ctx = contextFor(library, page.path, { today: '2026-12-13' });
      const source = reversePage(page.text, { fileId: ctx.fileId, index: library.index }).source;
      const output = convertPage(source, ctx);
      expect(output.diagnostics.filter((d) => d.level === 'error'), page.path).toEqual([]);
      const again = convertPage(reversePage(output.output, { fileId: ctx.fileId, index: library.index }).source, ctx);
      expect(again.output, page.path).toBe(output.output);
      if (output.output === page.text) unchanged++;
    }
    // f1d89ff 기준 64쪽 가운데 59쪽이 바이트까지 같고, 나머지는 정규화(P-3 따옴표, C-1 콜아웃, I-20 물결표)입니다.
    expect(unchanged / pages.length).toBeGreaterThan(0.8);
  });
});
