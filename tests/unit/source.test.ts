import { describe, expect, it } from 'vitest';
import { utf8 } from '../../src/core/bytes.ts';
import { EditorError } from '../../src/core/errors.ts';
import { computeFingerprint } from '../../src/core/source/fingerprint.ts';
import { compareWithGitHubTree, isFullMatch, loadFromGitHub } from '../../src/core/source/github.ts';
import { loadFromRepoZip } from '../../src/core/source/repo-zip.ts';
import { sourceBundleSchema } from '../../src/core/source/types.ts';
import { FIXTURE_COMMIT, FIXTURE_REPO, FIXTURE_SOURCE_COUNT, fixtureFiles, mockGitHub } from '../helpers/fixture-library.ts';
import { buildGitHubZip, buildZip } from '../helpers/zip-builder.ts';

async function errorCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof EditorError) return error.code;
    throw error;
  }
}

describe('GitHub에서 불러오기', () => {
  it('API는 두 번만 부르고, 정해진 폴더의 파일만 받아 blob SHA를 대조합니다', async () => {
    const files = fixtureFiles();
    const { fetchFn, calls } = mockGitHub(files);
    const progress: string[] = [];
    const loaded = await loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: fetchFn, onProgress: (p) => progress.push(p.step) });
    const { bundle } = loaded;

    expect(sourceBundleSchema.safeParse(bundle).success).toBe(true);
    expect(calls.filter((url) => url.startsWith('https://api.github.com/'))).toHaveLength(2);
    expect(calls.some((url) => url.includes('README.md') || url.includes('scripts/'))).toBe(false);
    expect(bundle.commit).toBe(FIXTURE_COMMIT);
    expect(bundle.ref).toBe('main');
    expect(bundle.via).toBe('github');
    expect(bundle.files).toHaveLength(FIXTURE_SOURCE_COUNT);
    expect(bundle.files.map((file) => file.path)).toEqual([...bundle.files.map((file) => file.path)].sort());
    expect(bundle.verification).toMatchObject({ method: 'git-tree', matched: FIXTURE_SOURCE_COUNT, total: FIXTURE_SOURCE_COUNT });
    expect(bundle.fingerprint).toBe(await computeFingerprint(bundle.files));
    for (const file of bundle.files) expect(loaded.contents.get(file.sha256)).toEqual(files.get(file.path));
    expect(progress).toContain('files');
  });

  it('커밋 SHA로 부르면 API를 한 번(트리)만 부릅니다', async () => {
    const { fetchFn, calls } = mockGitHub(fixtureFiles());
    const loaded = await loadFromGitHub({ repo: FIXTURE_REPO, ref: FIXTURE_COMMIT, fetch: fetchFn });
    expect(calls.filter((url) => url.startsWith('https://api.github.com/'))).toHaveLength(1);
    expect(loaded.bundle.ref).toBeNull();
  });

  it('raw로 받은 파일이 트리의 해시와 다르면 거부합니다', async () => {
    const { fetchFn } = mockGitHub(fixtureFiles(), { tamperPath: 'content/tags.json' });
    expect(await errorCode(loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: fetchFn }))).toBe('source.hash-mismatch');
  });

  it('호출 한도, 잘린 트리, 없는 저장소를 알아듣게 알립니다', async () => {
    const limited = mockGitHub(fixtureFiles(), { rateLimited: true });
    try {
      await loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: limited.fetchFn });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EditorError);
      expect((error as EditorError).code).toBe('source.rate-limit');
      expect((error as EditorError).message).toContain('시간당 60번');
    }
    const truncated = mockGitHub(fixtureFiles(), { truncated: true });
    expect(await errorCode(loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: truncated.fetchFn }))).toBe('source.truncated');
    const missing = mockGitHub(fixtureFiles());
    expect(await errorCode(loadFromGitHub({ repo: { owner: 'nobody', name: 'none' }, ref: 'main', fetch: missing.fetchFn }))).toBe(
      'source.not-found',
    );
  });

  it('네트워크 오류와 취소를 구분합니다', async () => {
    const failing: typeof fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await errorCode(loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: failing }))).toBe('source.network');
    const controller = new AbortController();
    controller.abort();
    const { fetchFn } = mockGitHub(fixtureFiles());
    expect(await errorCode(loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: fetchFn, signal: controller.signal }))).toBe(
      'source.aborted',
    );
  });

  it('정해진 폴더의 심볼릭 링크는 불러오지 않고 알립니다', async () => {
    const { fetchFn } = mockGitHub(fixtureFiles(), {
      extraTree: [{ path: 'content/kb/link.mdx', mode: '120000', type: 'blob', sha: 'b'.repeat(40) }],
    });
    const { bundle } = await loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: fetchFn });
    expect(bundle.files.some((file) => file.path === 'content/kb/link.mdx')).toBe(false);
    expect(bundle.warnings.join('\n')).toContain('content/kb/link.mdx');
  });

  it('묶음을 기준 커밋의 트리와 다시 대조합니다', async () => {
    const { fetchFn } = mockGitHub(fixtureFiles());
    const { bundle } = await loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: fetchFn });
    expect(isFullMatch(await compareWithGitHubTree(bundle, { fetch: fetchFn }))).toBe(true);
    const altered = { ...bundle, files: bundle.files.map((file, i) => (i === 0 ? { ...file, gitSha: 'f'.repeat(40) } : file)) };
    const comparison = await compareWithGitHubTree(altered, { fetch: fetchFn });
    expect(isFullMatch(comparison)).toBe(false);
    expect(comparison.mismatched).toEqual([bundle.files[0]!.path]);
  });
});

describe('저장소 zip 열기', () => {
  it('GitHub 모양 zip에서 기준 커밋과 파일을 읽고, GitHub에서 불러온 묶음과 지문이 같습니다', async () => {
    const files = fixtureFiles();
    const fromZip = await loadFromRepoZip(buildGitHubZip(files, { commit: FIXTURE_COMMIT }), {
      fileName: 'DataScience_Workflow_Library-main.zip',
      expectedRepo: FIXTURE_REPO,
    });
    const { fetchFn } = mockGitHub(files);
    const fromGitHub = await loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: fetchFn });

    expect(fromZip.bundle.commit).toBe(FIXTURE_COMMIT);
    expect(fromZip.bundle.ref).toBe('main');
    expect(fromZip.bundle.via).toBe('repo-zip');
    expect(fromZip.bundle.zip).toEqual({ fileName: 'DataScience_Workflow_Library-main.zip', root: 'DataScience_Workflow_Library-main/' });
    expect(fromZip.bundle.verification.method).toBe('none');
    expect(fromZip.bundle.files).toEqual(fromGitHub.bundle.files);
    expect(fromZip.bundle.fingerprint).toBe(fromGitHub.bundle.fingerprint);
    expect(fromZip.bundle.warnings).toEqual([]);
  });

  it('커밋 정보가 없으면 기준 커밋을 모름으로 두고 알립니다', async () => {
    const { bundle } = await loadFromRepoZip(buildGitHubZip(fixtureFiles(), { commit: null }), { fileName: 'x.zip', expectedRepo: FIXTURE_REPO });
    expect(bundle.commit).toBeNull();
    expect(bundle.warnings.join('\n')).toContain('기준 커밋을 알 수 없습니다');
  });

  it('다른 저장소 이름의 폴더면 알립니다', async () => {
    const zip = buildGitHubZip(fixtureFiles(), { root: 'Other_Repo-main/', commit: FIXTURE_COMMIT });
    const { bundle } = await loadFromRepoZip(zip, { fileName: 'x.zip', expectedRepo: FIXTURE_REPO });
    expect(bundle.ref).toBeNull();
    expect(bundle.warnings.join('\n')).toContain('다른 저장소');
  });

  it('맨 위 폴더가 하나가 아니거나 맨 위에 파일이 있으면 저장소 zip이 아니라고 알립니다', async () => {
    const twoRoots = buildZip([
      { name: 'a/content/x.md', data: utf8('x') },
      { name: 'b/content/y.md', data: utf8('y') },
    ]);
    expect(await errorCode(loadFromRepoZip(twoRoots, { fileName: 'x.zip' }))).toBe('source.not-repo-zip');
    const loose = buildZip([{ name: 'a/content/x.md', data: utf8('x') }, { name: 'README.md', data: utf8('y') }]);
    expect(await errorCode(loadFromRepoZip(loose, { fileName: 'x.zip' }))).toBe('source.not-repo-zip');
  });

  it('정해진 폴더에 파일이 없거나 위험한 경로가 있으면 거부합니다', async () => {
    const empty = buildZip([{ name: 'repo-main/README.md', data: utf8('x') }]);
    expect(await errorCode(loadFromRepoZip(empty, { fileName: 'x.zip' }))).toBe('source.empty');
    const evil = buildZip([{ name: 'repo-main/content/../../evil.md', data: utf8('x') }]);
    expect(await errorCode(loadFromRepoZip(evil, { fileName: 'x.zip' }))).toBe('zip.bad-path');
  });
});
