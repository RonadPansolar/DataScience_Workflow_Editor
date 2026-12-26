import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { utf8 } from '../../src/core/bytes.ts';
import { loadFromGitHub } from '../../src/core/source/github.ts';
import { FIXTURE_COMMIT, FIXTURE_REPO, FIXTURE_SOURCE_COUNT, fixtureFiles, mockGitHub } from '../helpers/fixture-library.ts';
import { buildZip } from '../helpers/zip-builder.ts';
import { expectNoAxeViolations, openRepoZip, routeGitHub, watchPage } from './helpers.ts';

async function expectedFingerprint(): Promise<string> {
  const { fetchFn } = mockGitHub(fixtureFiles());
  return (await loadFromGitHub({ repo: FIXTURE_REPO, ref: 'main', fetch: fetchFn })).bundle.fingerprint;
}

test('첫 화면은 빈 상태를 보이고, CSP 위반과 접근성 위반이 없습니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1, name: '첫 화면' })).toBeVisible();
  await expect(page.getByTestId('empty-state')).toHaveText('아직 불러온 라이브러리가 없습니다.');
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  // 인터넷은 끊겼을 때만 알립니다.
  await expect(page.getByTestId('status-base')).toBeVisible();
  await expect(page.getByTestId('status-offline')).toHaveCount(0);
  await expectNoAxeViolations(page);
  for (const path of ['#/load', '#/archive', '#/bundle', '#/about']) {
    await page.goto(`./${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoAxeViolations(page);
  }
  expect(await watcher.problems()).toEqual([]);
});

test('GitHub에서 불러오면 API를 두 번만 부르고, 모든 파일의 해시가 저장소와 같습니다', async ({ page }) => {
  const watcher = await watchPage(page);
  const { calls } = await routeGitHub(page);
  await page.goto('./#/load');
  await page.getByRole('button', { name: 'GitHub에서 불러오기' }).click();
  const result = page.getByTestId('load-result');
  await expect(result).toContainText('모두 GitHub 트리의 해시와 같습니다');
  expect(calls.filter((url) => url.startsWith('https://api.github.com/'))).toHaveLength(2);

  await result.getByRole('link', { name: '원본 묶음 보기' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '원본 묶음' })).toBeFocused();
  await expect(page.getByTestId('source-verification')).toContainText(`GitHub 트리와 해시 ${FIXTURE_SOURCE_COUNT}/${FIXTURE_SOURCE_COUNT} 일치`);
  await expect(page.getByTestId('source-commit')).toHaveText(FIXTURE_COMMIT);
  await expect(page.getByTestId('source-file-count')).toHaveText(String(FIXTURE_SOURCE_COUNT));
  await expect(page.getByTestId('source-fingerprint')).toHaveAttribute('data-fingerprint', await expectedFingerprint());
  await expect(page.getByTestId('status-base')).toContainText(`main@${FIXTURE_COMMIT.slice(0, 7)}`);
  await expectNoAxeViolations(page);

  await page.getByRole('button', { name: '보기: content/tags.json' }).click();
  const viewer = page.getByRole('dialog');
  await expect(viewer).toContainText('"groups": []');
  await viewer.getByRole('button', { name: '닫기' }).click();
  await expect(viewer).toBeHidden();
  expect(await watcher.problems()).toEqual([]);
});

test('같은 커밋의 저장소 zip을 열면 GitHub에서 불러온 묶음과 지문이 같습니다', async ({ page }) => {
  await routeGitHub(page);
  await page.goto('./#/load');
  await page.getByRole('button', { name: 'GitHub에서 불러오기' }).click();
  await expect(page.getByTestId('load-result')).toContainText('모두 GitHub 트리의 해시와 같습니다');

  await openRepoZip(page);
  const result = page.getByTestId('load-result');
  await expect(result).toContainText(`파일 ${FIXTURE_SOURCE_COUNT}개를 열었습니다`);
  await expect(result.getByTestId('same-commit-compare')).toContainText('지문이 같습니다');

  await result.getByRole('link', { name: '원본 묶음 보기' }).click();
  await expect(page.getByTestId('source-fingerprint')).toHaveAttribute('data-fingerprint', await expectedFingerprint());
  await page.getByRole('button', { name: 'GitHub 트리와 대조' }).click();
  await expect(page.getByTestId('source-verification')).toContainText(`${FIXTURE_SOURCE_COUNT}/${FIXTURE_SOURCE_COUNT} 일치`);
});

test('위험한 경로가 든 zip은 받지 않습니다', async ({ page }) => {
  const evil = buildZip([
    { name: 'repo-main/' },
    { name: 'repo-main/content/../../../evil.txt', data: utf8('x') },
  ]);
  await openRepoZip(page, { name: 'evil.zip', mimeType: 'application/zip', buffer: Buffer.from(evil) });
  await expect(page.getByTestId('load-result')).toContainText('안전하지 않은 경로');
  await page.goto('./');
  await expect(page.getByTestId('empty-state')).toBeVisible();
});

test('GitHub API 호출 한도에 걸리면 기다릴 시각과 zip 열기를 안내합니다', async ({ page }) => {
  await routeGitHub(page, { rateLimited: true });
  await page.goto('./#/load');
  await page.getByRole('button', { name: 'GitHub에서 불러오기' }).click();
  await expect(page.getByTestId('load-result')).toContainText('시간당 60번');
  await expect(page.getByTestId('load-result')).toContainText('저장소 zip');
});

test('작업 보관 파일을 내보내 다른 브라우저 맥락에서 가져오면 같은 원본 묶음이 돌아옵니다', async ({ page, browser }, testInfo) => {
  await openRepoZip(page);
  await expect(page.getByTestId('load-result')).toContainText('열었습니다');
  await page.goto('./#/source');
  const fingerprint = await page.getByTestId('source-fingerprint').getAttribute('data-fingerprint');

  await page.goto('./#/archive');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '작업 보관 파일 내보내기' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^dsl-work-archive-\d{4}-\d{2}-\d{2}-\d{4}\.zip$/);
  const saved = testInfo.outputPath('archive.zip');
  await download.saveAs(saved);

  const other = await browser.newContext({ ...testInfo.project.use, serviceWorkers: 'block' });
  const otherPage = await other.newPage();
  await otherPage.goto('./#/archive');
  await expect(otherPage.getByRole('heading', { level: 1, name: '작업 보관 파일' })).toBeVisible();
  await otherPage
    .getByTestId('archive-drop')
    .locator('input[type=file]')
    .setInputFiles({ name: 'archive.zip', mimeType: 'application/zip', buffer: await readFile(saved) });
  const dialog = otherPage.getByRole('dialog');
  await expect(dialog).toContainText('원본 묶음 1개');
  await dialog.getByRole('button', { name: '가져온 파일로 바꾸기' }).click();
  await otherPage.goto('./#/source');
  await expect(otherPage.getByTestId('source-fingerprint')).toHaveAttribute('data-fingerprint', fingerprint!);
  await other.close();
});
