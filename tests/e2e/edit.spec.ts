import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { decodeUtf8, utf8 } from '../../src/core/bytes.ts';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { writeZip } from '../../src/core/zip/write.ts';
import { FIXTURE_SOURCE_COUNT, fixtureFiles } from '../helpers/fixture-library.ts';
import { editorText, expectNoAxeViolations, openRepoZip, routeGitHub, setEditorText, sourceMode, watchPage } from './helpers.ts';

// 3단계의 넘어가는 기준을 브라우저에서: 페이지 편집 → 초안 → 반영 zip → (적용·합치기 흉내) → "합쳐짐"
// (구축 계획 7절, 데이터베이스 편집기 정책 2절·12.1·12.2·12.9·12.10)

const PAGE = 'content/kb/theory/statistics/data-types.mdx';
const ADDED = '이 문단은 편집기에서 더했습니다.';
const MERGED_COMMIT = 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee02';
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

test('페이지를 고쳐 반영 zip으로 내보내고, 합쳐진 main을 다시 불러오면 묶음이 "합쳐짐"이 된다', async ({ page }) => {
  const watcher = await watchPage(page);
  await routeGitHub(page);
  await openRepoZip(page);
  await expect(page.getByTestId('load-result')).toContainText(`파일 ${FIXTURE_SOURCE_COUNT}개를 열었습니다`);

  // 데이터베이스 편집기에서 편집(Mod+E 자리의 단추) → 편집 묶음 만들기
  await page.goto('./#/db?open=data-types');
  await expect(page.locator('.obs-inline-title')).toHaveText('데이터 유형');
  await page.getByTestId('db-mode').click();
  const gate = page.getByTestId('edit-gate');
  await expect(gate).toContainText('편집 묶음을 먼저 만드세요');
  await gate.getByRole('button', { name: '편집 묶음 만들기' }).click();
  await expect(gate).toContainText('이름을 적으세요');
  await gate.getByLabel('편집 묶음 이름').fill('데이터 유형 다듬기');
  await gate.getByLabel('영문 요약').fill('Data Types');
  await expect(gate.getByLabel('영문 요약')).toHaveValue('data-types');
  await gate.getByRole('button', { name: '편집 묶음 만들기' }).click();

  // 편집 원문(역변환)으로 열림: 실시간 미리보기와 속성 칸 → 원문 모드 → 고치면 1초 뒤 초안 저장
  const text = page.getByTestId('page-editor-text');
  await expect(page.getByTestId('property-editor')).toContainText('data-types');
  await expect(page.getByTestId('draft-save-state')).toHaveText('바꾼 것 없음');
  await expect(page.getByTestId('page-diagnostics')).toContainText('차단 0');
  await expectNoAxeViolations(page);
  await sourceMode(page);
  await expect.poll(() => editorText(page)).toMatch(/^---\nid: data-types\n/);
  const before = await editorText(page);
  await setEditorText(page, `${before.replace(/\n*$/, '')}\n\n${ADDED}\n`);
  await expect(page.getByTestId('draft-save-state')).toContainText('초안 저장됨');
  await page.getByTestId('editor-more').click();
  await page.getByRole('button', { name: '출력(MDX) 보기' }).click();
  await expect(page.getByTestId('page-output')).toContainText(ADDED);
  await expect(page.getByTestId('db-bundle-status')).toHaveText('편집 묶음 데이터 유형 다듬기 · 초안 1');

  // 읽기 보기로 돌아가면 초안이 있다고 알림. 새로 열어도 초안에서 엶
  await page.getByTestId('db-mode').click();
  await expect(page.getByTestId('draft-note')).toContainText('데이터 유형 다듬기');
  await page.reload();
  await page.getByTestId('db-mode').click();
  await expect(text).toContainText(ADDED);
  await expect(page.getByTestId('draft-save-state')).toHaveAttribute('title', /이 편집 묶음의 초안에서 열었습니다/);

  // 편집 묶음 화면: 바뀐 페이지와 검사 → 반영 zip 내려받기
  await page.goto('./#/bundle');
  await expect(page.getByRole('heading', { level: 1, name: '편집 묶음' })).toBeVisible();
  await expect(page.getByRole('link', { name: '편집 묶음', exact: true })).toHaveAttribute('aria-current', 'page');
  const detail = page.getByTestId('bundle-detail');
  await expect(detail).toContainText('편집 중');
  await expect(page.getByTestId('bundle-pages')).toContainText(PAGE);
  await expect(page.getByTestId('bundle-pages')).toContainText('수정');
  await expect(page.getByTestId('export-reason')).toHaveText('바뀐 파일 1개를 담습니다.');
  await expectNoAxeViolations(page);
  const downloading = page.waitForEvent('download');
  await page.getByTestId('export-applicable').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^content-\d{4}-\d{2}-\d{2}-data-types\.zip$/);
  await expect(detail).toContainText('내보냄 · 합치기 기다림');
  await expect(page.getByTestId('export-next')).toContainText('반영 zip 적용 프롬프트');

  // 받은 zip은 적용 도구와 같은 검사를 통과하고, 고친 파일과 편집 원문이 들어 있음
  const bytes = new Uint8Array(await readFile((await download.path())!));
  const bundle = await readChangeBundle(bytes, pkg.version);
  expect(bundle.manifest.applicable).toBe(true);
  expect(bundle.manifest.branch).toMatch(/^content\/\d{4}-\d{2}-\d{2}-data-types$/);
  expect(bundle.manifest.files).toEqual([expect.objectContaining({ action: 'modify', path: PAGE })]);
  expect(decodeUtf8(bundle.files.get(PAGE)!)).toContain(ADDED);
  expect(decodeUtf8(bundle.originals.get(PAGE)!)).toContain(ADDED);
  expect(bundle.manifest.pullRequest.body).toContain('데이터 유형 다듬기');

  // 반영 zip 확인 칸에서 다시 열어 보기, 다시 가져오면 같은 묶음을 고름
  await page.getByTestId('bundle-drop').locator('input[type=file]').setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  await expect(page.getByTestId('bundle-summary')).toContainText('적용할 수 있음');
  await page.getByTestId('bundle-restore').click();
  await expect(page.getByText('이미 있어 그 묶음을 지금 묶음으로 골랐습니다')).toBeVisible();

  // Claude 세션이 적용해 Pull Request #7을 열었다고 흉내: 브랜치로 찾기, 검사 보고서 넣기
  await routeGitHub(page, {
    pulls: [{ branch: bundle.manifest.branch, number: 7, state: 'open', merged_at: null, html_url: 'https://github.com/RonadPansolar/DataScience_Workflow_Library/pull/7', title: bundle.manifest.pullRequest.title }],
  });
  await page.getByRole('button', { name: '브랜치로 Pull Request 찾기' }).click();
  await expect(page.getByRole('link', { name: /#7 열기/ })).toHaveAttribute('href', 'https://github.com/RonadPansolar/DataScience_Workflow_Library/pull/7');
  const report = { schema: 1, ok: true, generatedAt: '2026-12-13T12:00:00.000Z', commit: MERGED_COMMIT, errors: [], warnings: [] };
  const artifact = writeZip([{ path: 'check-report.json', data: utf8(JSON.stringify(report)) }]);
  await page.getByTestId('report-drop').locator('input[type=file]').setInputFiles({ name: 'check-report.zip', mimeType: 'application/zip', buffer: Buffer.from(artifact) });
  await expect(page.getByTestId('bundle-report')).toContainText('통과');
  await expectNoAxeViolations(page);

  // 관리자가 합친 main(바뀐 파일이 들어간 새 커밋)을 다시 불러오면 "합쳐짐"
  const merged = fixtureFiles();
  merged.set(PAGE, bundle.files.get(PAGE)!);
  await routeGitHub(page, { files: merged, commit: MERGED_COMMIT });
  await page.getByRole('button', { name: 'main 다시 불러와 합쳐짐 확인' }).click();
  await expect(page.getByText('main에 합쳐진 편집 묶음("데이터 유형 다듬기")을 닫았습니다')).toBeVisible();
  await expect(detail).toContainText('합쳐짐');
  // 끝난 묶음에는 기준을 옮기라는 뜻의 "새 main 있음"을 보이지 않습니다.
  await expect(detail).not.toContainText('새 main 있음');
  await expect(page.getByRole('heading', { name: '반영한 파일' })).toBeVisible();
  await expect(page.getByTestId('export-applicable')).toHaveCount(0);

  // 합친 뒤 다시 열면 보관 원문(내가 쓴 편집 원문)에서 엶
  await page.goto('./#/db?open=data-types');
  await page.getByTestId('db-mode').click();
  await expect(page.getByTestId('edit-gate')).toContainText('이미 main에 합쳐진 편집 묶음입니다');
  await page.getByTestId('edit-gate').getByLabel('편집 묶음 이름').fill('다음 손질');
  await page.getByTestId('edit-gate').getByLabel('영문 요약').fill('next-touch');
  await page.getByTestId('edit-gate').getByRole('button', { name: '편집 묶음 만들기' }).click();
  await expect(page.getByTestId('draft-save-state')).toHaveAttribute('title', /마지막으로 내보낸 편집 원문\(보관 원문\)에서 열었습니다/);
  await expect(text).toContainText(ADDED);
  expect(await watcher.problems()).toEqual([]);
});

test('차단이 있으면 반영 zip은 막히고 검토용 zip만 받는다', async ({ page }) => {
  const watcher = await watchPage(page);
  await routeGitHub(page);
  await openRepoZip(page);
  await expect(page.getByTestId('load-result')).toContainText(`파일 ${FIXTURE_SOURCE_COUNT}개를 열었습니다`);
  await page.goto('./#/bundle');
  const create = page.getByTestId('bundle-create');
  await create.getByLabel('편집 묶음 이름').fill('깨진 링크 시험');
  await create.getByLabel('영문 요약').fill('broken-link');
  await create.getByRole('button', { name: '편집 묶음 만들기' }).click();
  await expect(page.getByTestId('bundle-detail')).toContainText('편집 중');
  await expect(page.getByTestId('export-reason')).toHaveText('바뀐 파일이 없습니다. 페이지를 고친 뒤 내보내세요.');

  await page.goto('./#/db?open=du-explore-data&edit=1');
  await sourceMode(page);
  await expect.poll(() => editorText(page)).toContain('id: du-explore-data');
  await setEditorText(page, (await editorText(page)).replace('[[data-types]]', '[[없는-페이지]]'));
  await expect(page.getByTestId('page-diagnostics')).toContainText('차단 1');
  await expect(page.getByTestId('draft-save-state')).toContainText('초안 저장됨');

  await page.goto('./#/bundle');
  await expect(page.getByTestId('export-reason')).toContainText('차단 1개를 고쳐야 반영 zip을 만들 수 있습니다');
  await expect(page.getByTestId('bundle-plan-checks')).toContainText('없는-페이지');
  // 흐린 단추(aria-disabled)도 누르면 까닭을 알려 줍니다.
  await expect(page.getByTestId('export-applicable')).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('export-applicable').click({ force: true });
  await expect(page.getByText(/반영 zip 내려받기: 차단 1개/)).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('export-review').click();
  const download = await downloading;
  const bundle = await readChangeBundle(new Uint8Array(await readFile((await download.path())!)), pkg.version);
  expect(bundle.manifest.applicable).toBe(false);
  expect(bundle.manifest.checks.errors).toBe(1);
  await expect(page.getByTestId('bundle-detail')).toContainText('편집 중');
  await expectNoAxeViolations(page);
  expect(await watcher.problems()).toEqual([]);
});
