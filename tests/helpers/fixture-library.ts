// 시험용 작은 라이브러리: 불러올 폴더(content/, notebooks/, templates/)의 파일과 불러오지 않을 파일이 섞여 있습니다.
// 지식 베이스 페이지는 변환기의 정규형(속성 순서, 필수 속성)으로 써 두어, 고치지 않으면 출력이 파일과 같습니다.
import { utf8 } from '../../src/core/bytes.ts';
import { gitBlobSha1Hex } from '../../src/core/hash.ts';

export const FIXTURE_REPO = { owner: 'RonadPansolar', name: 'DataScience_Workflow_Library' } as const;
export const FIXTURE_COMMIT = 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee01';

/** 작은 로드맵: 단계 둘, 작업 둘(하나는 페이지가 없어 문제 1개), 판단 하나와 갈래 둘 */
export const FIXTURE_ROADMAP = {
  version: 1,
  id: 'crisp-dm',
  title: '시험 로드맵',
  grid: 20,
  nodes: [
    { id: 'phase-bu', type: 'phase', phase: 'bu', title: '비즈니스 이해' },
    { id: 'phase-du', type: 'phase', phase: 'du', title: '데이터 이해' },
    { id: 'bu-goal', type: 'task', parent: 'phase-bu' },
    { id: 'du-explore-data', type: 'task', parent: 'phase-du' },
    { id: 'dec-ok', type: 'decision', parent: 'phase-du', title: '데이터가 충분한가?', description: '품질 보고서를 보고 판단합니다.' },
  ],
  edges: [
    { id: 'p-bu-du', type: 'sequence', from: 'phase-bu', to: 'phase-du' },
    { id: 's-du-1', type: 'sequence', from: 'du-explore-data', to: 'dec-ok' },
    { id: 'b-yes', type: 'branch', from: 'dec-ok', to: 'phase-bu', label: '예' },
    { id: 'b-no', type: 'branch', from: 'dec-ok', to: 'du-explore-data', label: '아니오' },
    { id: 'f-du-bu', type: 'feedback', from: 'phase-du', to: 'phase-bu', label: '목표 조정' },
  ],
} as const;

/** 라이브러리 f1d89ff의 templates/theory.mdx와 같은 모양(새 페이지 시험) */
export const THEORY_TEMPLATE = `---
id: {{id}}
title: 개념 이름(한국어)
type: theory
description: 이 개념을 한 줄로, 80자 이내
status: draft
level: beginner
domain: statistics
prerequisites: []
sources: []
tags: []
aliases: []
created: {{date}}
---

{/* 다른 페이지 링크는 [[id]], 블록으로 가려면 [[id#^블록]]. */}

## 핵심 요약

<Block id="summary">

다른 페이지에 삽입될 핵심 요약입니다.

</Block>

## 원리

<Block id="formula">

$$
\\text{수식}
$$

</Block>
`;

export function fixtureFiles(): Map<string, Uint8Array> {
  return new Map<string, Uint8Array>([
    [
      'content/kb/theory/statistics/data-types.mdx',
      utf8('---\nid: data-types\ntitle: 데이터 유형\ntype: theory\ndescription: 변수를 측정 수준으로 나눕니다.\nstatus: published\ndomain: statistics\ncreated: 2026-12-01\n---\n\n## 명목형\n\n범주에 **이름**만 붙인 변수입니다.\n'),
    ],
    [
      'content/kb/steps/du/du-explore-data.mdx',
      utf8(
        '---\nid: du-explore-data\ntitle: 데이터 탐색\ntype: step\ndescription: 분포와 이상치를 봅니다.\nstatus: draft\nphase: du\norder: 3\ncrisp_task: Explore Data\noutputs:\n  - 탐색 보고서\ntheories:\n  - data-types\ncreated: 2026-12-01\n---\n\n<Prerequisites />\n\n[[data-types]]를 먼저 읽습니다.\n',
      ),
    ],
    ['content/kb/theory/statistics/_assets/data-types/data-types--diagram.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3])],
    ['content/tags.json', utf8('{\n  "groups": []\n}\n')],
    ['content/roadmap/crisp-dm.json', utf8(`${JSON.stringify(FIXTURE_ROADMAP, null, 2)}\n`)],
    ['notebooks/pandas/pandas-fillna.ipynb', utf8('{"cells": [], "nbformat": 4}\n')],
    ['templates/theory.mdx', utf8(THEORY_TEMPLATE)],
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
  /** 브랜치로 찾는 Pull Request(GET /pulls?head=) */
  readonly pulls?: readonly { branch: string; number: number; state: 'open' | 'closed'; merged_at: string | null; html_url: string; title: string }[];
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
    if (url.startsWith(`https://api.github.com/repos/${base}/pulls?`)) {
      const head = new URL(url).searchParams.get('head') ?? '';
      return Response.json((options.pulls ?? []).filter((pull) => `${FIXTURE_REPO.owner}:${pull.branch}` === head).map(({ branch: _branch, ...pull }) => pull));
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
