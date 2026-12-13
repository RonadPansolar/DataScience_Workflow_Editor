// 적용 도구 시험(데이터베이스 편집기 정책 12.10, 13.2): 임시 Git 저장소에 표본 반영 zip을 적용합니다.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { utf8 } from '../../src/core/bytes.ts';
import { writeChangeBundle, type ChangeBundleInput } from '../../src/core/bundle/write.ts';
import { applyBundle, ApplyError, describeResult, main, parseArgs } from '../../tools/apply-bundle/apply.ts';
import { BASE_FILES, SAMPLE_MODIFIED, SAMPLE_NEW_PAGE, sampleBundleInput } from '../helpers/bundle-fixture.ts';

let root: string;
let repo: string;

function git(...args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function write(path: string, text: string): void {
  const target = join(repo, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
}

function read(path: string): string {
  return readFileSync(join(repo, path), 'utf8');
}

async function bundle(overrides: Partial<ChangeBundleInput> = {}): Promise<Uint8Array> {
  return (await writeChangeBundle(sampleBundleInput({ baseCommit: git('rev-parse', 'HEAD'), ...overrides }))).bytes;
}

async function failure(promise: Promise<unknown>): Promise<ApplyError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApplyError) return error;
    throw error;
  }
  throw new Error('멈추지 않았습니다');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'apply-bundle-'));
  repo = join(root, 'library');
  mkdirSync(repo);
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', '시험');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.autocrlf', 'false');
  for (const [path, text] of Object.entries(BASE_FILES)) write(path, text);
  git('add', '--all');
  git('commit', '--quiet', '-m', '처음');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('적용 도구', () => {
  it('manifest의 브랜치에 커밋 하나를 만들고 main은 그대로 둔다', async () => {
    const main = git('rev-parse', 'HEAD');
    const zip = await bundle();
    const result = await applyBundle({ zip, repo, toolVersion: '0.1.0' });
    expect(result.dryRun).toBe(false);
    expect(result.branch).toBe('content/2026-12-13-explore-data');
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe(result.branch);
    expect(git('rev-parse', 'main')).toBe(main);
    expect(git('rev-list', '--count', `main..${result.branch}`)).toBe('1');
    expect(git('log', '-1', '--format=%B')).toBe(sampleBundleInput().commit);
    expect(read('content/kb/steps/du-explore-data.md')).toBe(SAMPLE_MODIFIED);
    expect(read('content/kb/theory/missing-values.md')).toBe(SAMPLE_NEW_PAGE);
    expect(existsSync(join(repo, 'content/kb/glossary/old-term.md'))).toBe(false);
    expect(existsSync(join(repo, 'content/kb/code/pandas-read.md'))).toBe(false);
    expect(read('content/kb/code/pandas-read-csv.md')).toBe(BASE_FILES['content/kb/code/pandas-read.md']);
    expect(git('status', '--porcelain')).toBe('');
    expect(git('diff', '--name-only', '--no-renames', 'main', 'HEAD').split('\n').sort()).toEqual([
      'content/kb/code/pandas-read-csv.md',
      'content/kb/code/pandas-read.md',
      'content/kb/glossary/old-term.md',
      'content/kb/steps/du-explore-data.md',
      'content/kb/theory/missing-values.md',
    ]);
    expect(readFileSync(result.bodyFile!, 'utf8')).toContain('데이터 탐색 다듬기');
    const text = describeResult(result);
    expect(text).toContain('pnpm index --report');
    expect(text).toContain(`git push -u origin ${result.branch}`);
    expect(text).toContain('gh api repos/RonadPansolar/DataScience_Workflow_Library/pulls -f title=');
    expect(text).toContain(`-F body=@${result.bodyFile}`);
    expect(text).not.toContain('labels[]');
    expect(text).not.toContain('H-4');
  });

  it('diff.patch는 기준 커밋에 그대로 적용된다', async () => {
    const { bytes } = await writeChangeBundle(sampleBundleInput({ baseCommit: git('rev-parse', 'HEAD') }));
    const { unzipSync } = await import('fflate');
    const patch = join(root, 'diff.patch');
    writeFileSync(patch, unzipSync(bytes)['_changes/diff.patch']!);
    git('apply', '--check', patch);
    git('apply', patch);
    expect(read('content/kb/steps/du-explore-data.md')).toBe(SAMPLE_MODIFIED);
  });

  it('--dry-run은 검사만 하고 아무것도 바꾸지 않는다', async () => {
    const result = await applyBundle({ zip: await bundle(), repo, dryRun: true, toolVersion: '0.1.0' });
    expect(result.dryRun).toBe(true);
    expect(result.commit).toBeNull();
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(git('branch', '--list', result.branch)).toBe('');
    expect(git('status', '--porcelain')).toBe('');
  });

  it('기준 커밋 뒤 main이 앞서도 묶음의 파일이 그대로면 최신 main 위에 적용한다', async () => {
    const zip = await bundle();
    write('README.md', '# 라이브러리\n\n고친 안내\n');
    git('commit', '--quiet', '-am', '다른 변경');
    const result = await applyBundle({ zip, repo, toolVersion: '0.1.0' });
    expect(result.notes.join('\n')).toContain('앞서 있어');
    expect(git('rev-parse', 'HEAD~1')).toBe(git('rev-parse', 'main'));
  });

  it('기준 커밋 뒤 main에서 묶음의 파일이 바뀌었으면 멈춘다', async () => {
    const zip = await bundle();
    write('content/kb/steps/du-explore-data.md', '누군가 먼저 고침\n');
    write('content/kb/theory/missing-values.md', '같은 이름의 새 파일\n');
    git('add', '--all');
    git('commit', '--quiet', '-m', '먼저 고침');
    const error = await failure(applyBundle({ zip, repo, toolVersion: '0.1.0' }));
    expect(error.code).toBe('conflict');
    expect(error.details).toEqual([
      'content/kb/steps/du-explore-data.md: 기준 커밋 뒤 main에서 바뀌었습니다',
      'content/kb/theory/missing-values.md: 더하려는 파일이 main에 이미 있습니다',
    ]);
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
  });

  it('작업 트리가 깨끗하지 않거나 main이 아니면 멈춘다', async () => {
    const zip = await bundle();
    write('notes.txt', '커밋하지 않은 파일');
    expect((await failure(applyBundle({ zip, repo, toolVersion: '0.1.0' }))).code).toBe('repo');
    rmSync(join(repo, 'notes.txt'));
    git('switch', '--quiet', '-c', 'other');
    expect((await failure(applyBundle({ zip, repo, toolVersion: '0.1.0' }))).code).toBe('repo');
    expect((await failure(applyBundle({ zip, repo: root, toolVersion: '0.1.0' }))).code).toBe('repo');
  });

  it('검토용 zip, 더 새 판의 zip, 변조된 zip은 적용하지 않는다', async () => {
    const review = await bundle({
      applicable: false,
      checks: { errors: 1, warnings: 0, notices: 0, items: [{ level: 'error', rule: 'P-1', path: 'content/kb/steps/du-explore-data.md', line: 2, message: '제목이 없습니다.' }] },
    });
    const notApplicable = await failure(applyBundle({ zip: review, repo, toolVersion: '0.1.0' }));
    expect(notApplicable.code).toBe('not-applicable');
    expect(notApplicable.details).toEqual(['[P-1] content/kb/steps/du-explore-data.md 제목이 없습니다.']);
    const newer = await bundle({ editor: { version: '2.0.0', converter: null, roadmapEditor: null } });
    expect((await failure(applyBundle({ zip: newer, repo, toolVersion: '1.0.0' }))).code).toBe('bundle');
    const zip = await bundle();
    const tampered = zip.slice();
    tampered[tampered.length - 200] = tampered[tampered.length - 200]! ^ 0xff;
    expect((await failure(applyBundle({ zip: tampered, repo, toolVersion: '0.1.0' }))).code).toBe('bundle');
  });

  it('다른 저장소의 복제본이나 origin/main과 다른 main에는 적용하지 않는다', async () => {
    const zip = await bundle();
    git('remote', 'add', 'origin', 'https://github.com/someone/other-repo.git');
    expect((await failure(applyBundle({ zip, repo, toolVersion: '0.1.0' }))).code).toBe('repo');
    git('remote', 'set-url', 'origin', 'https://github.com/RonadPansolar/DataScience_Workflow_Library.git');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    write('README.md', '로컬에서만 고침\n');
    git('commit', '--quiet', '-am', '로컬 커밋');
    const behind = await failure(applyBundle({ zip, repo, toolVersion: '0.1.0' }));
    expect(behind.code).toBe('repo');
    expect(behind.message).toContain('origin/main');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const result = await applyBundle({ zip, repo, toolVersion: '0.1.0' });
    expect(result.commit).not.toBeNull();
  });

  it('브랜치가 이미 있으면 멈추고, --onto-existing이면 고친 커밋을 더한다', async () => {
    const first = await applyBundle({ zip: await bundle(), repo, toolVersion: '0.1.0' });
    git('switch', '--quiet', 'main');
    const fixed = sampleBundleInput().files.map((file) =>
      file.path === 'content/kb/theory/missing-values.md' ? { ...file, data: utf8(`${SAMPLE_NEW_PAGE}\n고친 문장입니다.\n`) } : file,
    );
    const zip = await bundle({ files: fixed });
    expect((await failure(applyBundle({ zip, repo, toolVersion: '0.1.0' }))).code).toBe('branch');
    const second = await applyBundle({ zip, repo, ontoExisting: true, toolVersion: '0.1.0' });
    expect(second.commit).not.toBe(first.commit);
    expect(git('rev-list', '--count', `main..${second.branch}`)).toBe('2');
    expect(read('content/kb/theory/missing-values.md')).toContain('고친 문장입니다.');
    git('switch', '--quiet', 'main');
    const same = await applyBundle({ zip, repo, ontoExisting: true, toolVersion: '0.1.0' });
    expect(same.commit).toBeNull();
    expect(same.notes.join('\n')).toContain('새 커밋을 만들지 않았습니다');
  });

  it('--onto-existing이어도 브랜치에 묶음 밖의 변경이 있으면 멈춘다', async () => {
    const first = await applyBundle({ zip: await bundle(), repo, toolVersion: '0.1.0' });
    write('content/kb/steps/other.md', '손으로 더한 파일\n');
    git('add', '--all');
    git('commit', '--quiet', '-m', '손으로 더함');
    git('switch', '--quiet', 'main');
    const error = await failure(applyBundle({ zip: await bundle(), repo, ontoExisting: true, toolVersion: '0.1.0' }));
    expect(error.code).toBe('conflict');
    expect(error.details).toEqual(['content/kb/steps/other.md']);
    expect(first.branch).toBe('content/2026-12-13-explore-data');
  });

  it('심볼릭 링크를 따라 저장소 밖에 쓰지 않는다', async () => {
    const outside = join(root, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(repo, 'content/kb/theory'));
    git('add', '--all');
    git('commit', '--quiet', '-m', '링크');
    const error = await failure(applyBundle({ zip: await bundle(), repo, toolVersion: '0.1.0' }));
    expect(error.code).toBe('repo');
    expect(existsSync(join(outside, 'missing-values.md'))).toBe(false);
  });

  it('로드맵 묶음은 content/roadmap/을 바꾸는 다른 열린 Pull Request가 있으면 멈춘다(H-4)', async () => {
    const zip = await bundle({
      branch: 'roadmap/2026-12-13-eval-branch',
      labels: ['roadmap'],
      files: [{ action: 'modify', path: 'content/roadmap/crisp-dm.json', data: utf8('{\n  "version": 2\n}\n'), baseData: utf8(BASE_FILES['content/roadmap/crisp-dm.json']!) }],
      roadmap: { from: 1, to: 2, changelog: null },
      commit: 'roadmap: v2',
    });
    const asked: string[] = [];
    const blocked = await failure(
      applyBundle({
        zip,
        repo,
        toolVersion: '0.1.0',
        openPullRequests: (name) => {
          asked.push(name);
          return [
            { number: 7, headRefName: 'content/2026-12-12-typo', files: ['content/kb/steps/a.mdx'] },
            { number: 8, headRefName: 'roadmap/2026-12-12-layout', files: ['content/roadmap/crisp-dm.json'] },
          ];
        },
      }),
    );
    expect(asked).toEqual(['RonadPansolar/DataScience_Workflow_Library']);
    expect(blocked.code).toBe('conflict');
    expect(blocked.details).toEqual(['#8 roadmap/2026-12-12-layout']);
    const unknown = await failure(
      applyBundle({
        zip,
        repo,
        toolVersion: '0.1.0',
        openPullRequests: () => {
          throw new Error('gh 없음');
        },
      }),
    );
    expect(unknown.code).toBe('repo');
    expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    // 같은 묶음 브랜치의 Pull Request(고쳐서 다시 내보낸 zip)와 로드맵 밖의 Pull Request는 막지 않음
    const result = await applyBundle({
      zip,
      repo,
      toolVersion: '0.1.0',
      openPullRequests: () => [
        { number: 9, headRefName: 'roadmap/2026-12-13-eval-branch', files: ['content/roadmap/crisp-dm.json'] },
        { number: 7, headRefName: 'content/2026-12-12-typo', files: ['content/kb/steps/a.mdx'] },
      ],
    });
    const text = describeResult(result);
    expect(text).toContain('H-4 확인');
    expect(text).toContain("-f 'labels[]=roadmap'");
  });

  it('콘텐츠 묶음은 열린 Pull Request를 묻지 않는다', async () => {
    const result = await applyBundle({
      zip: await bundle(),
      repo,
      toolVersion: '0.1.0',
      openPullRequests: () => {
        throw new Error('부르면 안 됨');
      },
    });
    expect(result.touchesRoadmap).toBe(false);
  });
});

describe('적용 도구 명령줄', () => {
  it('인자를 읽고 잘못된 인자는 사용법 오류(1)로 끝낸다', async () => {
    expect(parseArgs(['a.zip', '--repo', '/r', '--dry-run'], '/cwd')).toEqual({ zip: 'a.zip', repo: '/r', flags: new Set(['--dry-run']), problems: [] });
    expect(parseArgs(['a.zip'], '/cwd').repo).toBe('/cwd');
    expect(parseArgs(['--repo=/x', 'a.zip', 'b.zip', '--force'], '/cwd').problems).toEqual(['남는 인자: b.zip', '모르는 선택: --force']);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await main([])).toBe(1);
    expect(await main([join(root, 'none.zip'), '--repo', repo])).toBe(1);
    errors.mockRestore();
  });

  it('적용하면 0, 검토용 zip이면 2, 충돌이면 3으로 끝낸다', async () => {
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const zipPath = join(root, 'bundle.zip');
    const reviewPath = join(root, 'review.zip');
    writeFileSync(zipPath, await bundle());
    writeFileSync(
      reviewPath,
      await bundle({ applicable: false, checks: { errors: 1, warnings: 0, notices: 0, items: [] } }),
    );
    expect(await main([reviewPath, '--repo', repo])).toBe(2);
    expect(await main([zipPath, '--repo', repo, '--dry-run', '--json'])).toBe(0);
    expect(JSON.parse(String(logs.mock.calls.at(-1)?.[0])).dryRun).toBe(true);
    write('content/kb/steps/du-explore-data.md', '먼저 고침\n');
    git('commit', '--quiet', '-am', '먼저 고침');
    expect(await main([zipPath, '--repo', repo])).toBe(3);
    logs.mockRestore();
    errors.mockRestore();
  });
});
