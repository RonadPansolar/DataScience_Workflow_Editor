// 시험용 작은 라이브러리: 불러올 폴더(content/, notebooks/, templates/)의 파일과 불러오지 않을 파일이 섞여 있습니다.
import { utf8 } from '../../src/core/bytes.ts';
import { gitBlobSha1Hex } from '../../src/core/hash.ts';

export const FIXTURE_REPO = { owner: 'RonadPansolar', name: 'DataScience_Workflow_Library' } as const;
export const FIXTURE_COMMIT = 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee01';

export function fixtureFiles(): Map<string, Uint8Array> {
  return new Map<string, Uint8Array>([
    [
      'content/kb/theory/statistics/data-types.mdx',
      utf8('---\nid: data-types\ntype: theory\ntitle: 데이터 유형\n---\n\n## 명목형\n\n범주에 **이름**만 붙인 변수입니다.\n'),
    ],
    ['content/kb/steps/du/du-explore-data.mdx', utf8('---\nid: du-explore-data\ntype: step\ntitle: 데이터 탐색\norder: 3\n---\n\n<Prerequisites />\n')],
    ['content/kb/theory/statistics/_assets/data-types/data-types--diagram.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3])],
    ['content/tags.json', utf8('{\n  "groups": []\n}\n')],
    ['content/roadmap/crisp-dm.json', utf8('{\n  "version": 1,\n  "id": "crisp-dm"\n}\n')],
    ['notebooks/pandas/pandas-fillna.ipynb', utf8('{"cells": [], "nbformat": 4}\n')],
    ['templates/theory.mdx', utf8('---\nid:\ntype: theory\n---\n')],
    ['README.md', utf8('# 라이브러리\n')],
    ['scripts/build-index.ts', utf8('export {};\n')],
    ['.github/workflows/ci.yml', utf8('name: ci\n')],
  ]);
}

/** 불러올 폴더 아래의 파일 수 */
export const FIXTURE_SOURCE_COUNT = 7;

export interface MockGitHubOptions {
  readonly commit?: string;
  /** raw에서 이 경로를 받으면 내용을 바꿔 보냅니다 */
  readonly tamperPath?: string;
  readonly rateLimited?: boolean;
  readonly truncated?: boolean;
  readonly extraTree?: readonly { path: string; mode: string; type: string; sha: string }[];
}

/** GitHub API와 raw 주소를 흉내 내는 fetch. 부른 주소를 calls에 모읍니다. */
export function mockGitHub(files: ReadonlyMap<string, Uint8Array>, options: MockGitHubOptions = {}) {
  const commit = options.commit ?? FIXTURE_COMMIT;
  const base = `${FIXTURE_REPO.owner}/${FIXTURE_REPO.name}`;
  const calls: string[] = [];
  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url === `https://api.github.com/repos/${base}/commits/main`) {
      if (options.rateLimited) {
        return new Response('{"message":"API rate limit exceeded"}', {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1797104922' },
        });
      }
      return new Response(commit, { headers: { 'content-type': 'application/vnd.github.sha' } });
    }
    if (url === `https://api.github.com/repos/${base}/git/trees/${commit}?recursive=1`) {
      const dirs = new Set<string>();
      const blobs = [];
      for (const [path, bytes] of files) {
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
        blobs.push({ path, mode: '100644', type: 'blob', sha: await gitBlobSha1Hex(bytes), size: bytes.byteLength });
      }
      const tree = [
        ...[...dirs].map((path) => ({ path, mode: '040000', type: 'tree', sha: 'a'.repeat(40) })),
        ...blobs,
        ...(options.extraTree ?? []),
      ];
      return Response.json({ sha: commit, tree, truncated: options.truncated ?? false });
    }
    const rawPrefix = `https://raw.githubusercontent.com/${base}/${commit}/`;
    if (url.startsWith(rawPrefix)) {
      const path = url.slice(rawPrefix.length).split('/').map(decodeURIComponent).join('/');
      const bytes = files.get(path);
      if (!bytes) return new Response('404: Not Found', { status: 404 });
      if (path === options.tamperPath) return new Response(utf8('바뀐 내용'));
      return new Response(new Uint8Array(bytes));
    }
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  return { fetchFn, calls, commit };
}
