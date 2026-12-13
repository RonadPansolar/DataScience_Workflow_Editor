// 반영 zip 시험 자료: 기준 커밋의 파일(BASE_FILES)과 그 위의 편집 묶음 하나.
// 단위 시험(묶음 읽기·쓰기, 적용 도구)과 브라우저 시험이 함께 씁니다.
import { utf8 } from '../../src/core/bytes.ts';
import { contentCommitMessage, defaultPullRequestBody, type BundleFileInput, type ChangeBundleInput } from '../../src/core/bundle/write.ts';

export const SAMPLE_REPO = 'RonadPansolar/DataScience_Workflow_Library';
export const SAMPLE_BUNDLE_ID = 'bnd-01KCXQ5E8Z3V9T6R2N4M7P1H0G';

/** 기준 커밋에 있는 파일(저장소 경로 → 내용) */
export const BASE_FILES: Readonly<Record<string, string>> = {
  'content/kb/steps/du-explore-data.md': '---\ntitle: 데이터 탐색\nstatus: draft\n---\n\n# 데이터 탐색\n\n분포를 봅니다.\n\n요약 통계를 냅니다.\n',
  'content/kb/glossary/old-term.md': '---\ntitle: 옛 용어\n---\n\n쓰지 않는 용어입니다.\n',
  'content/kb/code/pandas-read.md': '---\ntitle: CSV 읽기\n---\n\n```python\nimport pandas as pd\n```\n',
  'content/roadmap/crisp-dm.json': '{\n  "version": 1\n}\n',
  'README.md': '# 라이브러리\n',
};

export const SAMPLE_NEW_PAGE = '---\ntitle: 결측치\nstatus: draft\n---\n\n# 결측치\n\n빈 값을 다룹니다.\n';
export const SAMPLE_MODIFIED = '---\ntitle: 데이터 탐색\nstatus: draft\n---\n\n# 데이터 탐색\n\n분포와 이상치를 봅니다.\n\n요약 통계를 냅니다.\n';

/** 고치기, 더하기, 지우기, 옮기기를 하나씩 담은 콘텐츠 묶음 */
export function sampleFiles(): BundleFileInput[] {
  return [
    {
      action: 'modify',
      path: 'content/kb/steps/du-explore-data.md',
      data: utf8(SAMPLE_MODIFIED),
      baseData: utf8(BASE_FILES['content/kb/steps/du-explore-data.md']!),
    },
    { action: 'add', path: 'content/kb/theory/missing-values.md', data: utf8(SAMPLE_NEW_PAGE) },
    { action: 'delete', path: 'content/kb/glossary/old-term.md', baseData: utf8(BASE_FILES['content/kb/glossary/old-term.md']!) },
    {
      action: 'rename',
      path: 'content/kb/code/pandas-read-csv.md',
      from: 'content/kb/code/pandas-read.md',
      data: utf8(BASE_FILES['content/kb/code/pandas-read.md']!),
      baseData: utf8(BASE_FILES['content/kb/code/pandas-read.md']!),
    },
  ];
}

export function sampleBundleInput(options: Partial<ChangeBundleInput> & { baseCommit?: string } = {}): ChangeBundleInput {
  const { baseCommit, ...overrides } = options;
  const files = overrides.files ?? sampleFiles();
  const base = overrides.base ?? {
    repo: SAMPLE_REPO,
    ref: 'main',
    commit: baseCommit ?? 'f1d89ff0123456789abcdef0123456789abcdef0',
    loadedAt: '2026-12-13T08:00:00.000Z',
  };
  const checks = overrides.checks ?? {
    errors: 0,
    warnings: 1,
    notices: 1,
    items: [
      { level: 'warning' as const, rule: 'L-16', path: 'content/kb/theory/missing-values.md', line: 1, message: '요약(description)이 비어 있습니다.' },
      { level: 'notice' as const, rule: null, path: null, line: null, message: '페이지 하나를 옮겼습니다. 옛 주소는 사이트에서 사라집니다.' },
    ],
  };
  const name = overrides.name ?? '데이터 탐색 다듬기';
  return {
    id: SAMPLE_BUNDLE_ID,
    name,
    base,
    editor: { version: '0.1.0', converter: null, roadmapEditor: null },
    branch: 'content/2026-12-13-explore-data',
    commit: contentCommitMessage(files, 'explore-data', null),
    pullRequest: { title: `content: ${name}`, body: defaultPullRequestBody({ name, base, files, checks, roadmap: null }) },
    labels: [],
    files,
    originals: [{ path: 'content/kb/steps/du-explore-data.md', data: utf8('# 데이터 탐색\n\n분포와 이상치를 봅니다.\n') }],
    checks,
    roadmap: null,
    applicable: true,
    createdAt: new Date('2026-12-13T09:00:00.000Z'),
    ...overrides,
  };
}
