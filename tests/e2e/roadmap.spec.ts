import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { utf8 } from '../../src/core/bytes.ts';
import { buildGitHubZip } from '../helpers/zip-builder.ts';
import { BASE_CHANGELOG, BASE_TEXT, fixtureTexts } from '../helpers/roadmap-fixture.ts';
import { expectNoAxeViolations, routeGitHub, watchPage } from './helpers.ts';

// 5단계 로드맵 편집기(관리자 모드)의 기준을 브라우저에서(로드맵 편집기 정책안 22.4의 1·2·3·7):
// 고치지 않으면 바뀐 파일이 없고, 키보드만으로 판단 하나와 갈래 둘을 더하고, 순서를 바꾸면 페이지 order와 엣지가
// 한 묶음에 들어가며, 로드맵 반영 zip은 판 v1 → v2와 CHANGELOG 한 줄을 담습니다.

const COMMIT = 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee0a';
const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };

function roadmapFiles(): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  files.set('content/roadmap/crisp-dm.json', utf8(BASE_TEXT));
  files.set('content/roadmap/CHANGELOG.md', utf8(BASE_CHANGELOG));
  for (const page of fixtureTexts()) files.set(page.path, utf8(page.text));
  return files;
}

async function loadRoadmapLibrary(page: Page) {
  const files = roadmapFiles();
  await routeGitHub(page, { files, commit: COMMIT });
  await page.goto('./#/load');
  await page
    .getByTestId('repo-zip-drop')
    .locator('input[type=file]')
    .setInputFiles({ name: 'DataScience_Workflow_Library-main.zip', mimeType: 'application/zip', buffer: Buffer.from(buildGitHubZip(files, { commit: COMMIT })) });
  await expect(page.getByTestId('load-result')).toContainText('열었습니다');
}

async function createBundle(page: Page) {
  await page.goto('./#/bundle');
  await page.getByLabel('편집 묶음 이름').first().fill('평가 판단 더하기');
  await page.getByLabel('영문 요약').first().fill('eval-decision');
  await page.getByRole('button', { name: '편집 묶음 만들기' }).first().click();
  await expect(page.getByText('평가 판단 더하기').first()).toBeVisible();
}

test('키보드만으로 판단 하나와 갈래 둘을 더하고, 순서를 바꿔 로드맵 반영 zip(v1 → v2)을 내보낸다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadRoadmapLibrary(page);

  // 편집 묶음이 없으면 읽기 전용이고 이유를 알립니다.
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  await expect(editor.locator('[data-node="dec-data-ok"]')).toBeVisible();
  await expect(page.getByTestId('roadmap-bundle-status')).toHaveText('편집 묶음 없음(읽기 전용)');
  await expect(editor.getByRole('button', { name: '문제 0 목록 보기' })).toBeVisible();

  await createBundle(page);
  // 22.4의 1: 열고 아무것도 바꾸지 않으면 바뀐 파일이 없습니다.
  await expect(page.getByTestId('export-reason')).toContainText('바뀐 파일이 없습니다');

  await page.goto('./#/roadmap');
  await expect(page.getByTestId('roadmap-bundle-status')).toHaveText('묶음: 평가 판단 더하기');
  await expect(page.getByTestId('roadmap-version-status')).toHaveText('v1');

  // 22.4의 7: 키보드만으로. Alt+0으로 캔버스에 포커스를 두고 Tab으로 노드를 고름
  await page.keyboard.press('Alt+0');
  await editor.locator('[data-node="ev-determine-next-steps"]').focus();
  await page.keyboard.press('KeyD');
  const nodeDialog = page.getByTestId('roadmap-node-dialog');
  await expect(nodeDialog).toBeVisible();
  await expect(nodeDialog.getByRole('combobox')).toHaveValue('phase-ev');
  await nodeDialog.getByTestId('node-title').fill('평가 결과를 받아들이는가?');
  await nodeDialog.getByTestId('node-description').fill('성공 기준과 견줘 판단합니다.');
  await nodeDialog.getByTestId('node-id').fill('dec-eval-ok');
  await expectNoAxeViolations(page);
  await nodeDialog.getByTestId('node-id').press('Enter');
  await expect(nodeDialog).toBeHidden();
  await expect(editor.locator('[data-node="dec-eval-ok"]')).toBeVisible();
  // 갈래가 없어 N-9가 문제 목록에 보임
  await expect(editor.getByRole('region', { name: '아래 패널' })).toContainText('[N-9] dec-eval-ok');

  const connect = async (to: string, label: string) => {
    await editor.locator('[data-node="dec-eval-ok"]').focus();
    await page.keyboard.press('KeyE');
    const dialog = page.getByTestId('roadmap-edge-dialog');
    await expect(dialog.getByTestId('edge-from')).toHaveValue('dec-eval-ok');
    await expect(dialog.getByTestId('edge-type')).toHaveValue('branch');
    await dialog.getByTestId('edge-to').selectOption(to);
    await dialog.getByTestId('edge-label').fill(label);
    await dialog.getByTestId('edge-label').press('Enter');
    await expect(dialog).toBeHidden();
  };
  await connect('phase-de', '예');
  await connect('ev-evaluate-results', '아니오');
  // 진행 흐름: 마지막 평가 작업 → 판단
  await editor.locator('[data-node="ev-determine-next-steps"]').focus();
  await page.keyboard.press('KeyE');
  const edgeDialog = page.getByTestId('roadmap-edge-dialog');
  await expect(edgeDialog.getByTestId('edge-type')).toHaveValue('sequence');
  await edgeDialog.getByTestId('edge-to').selectOption('dec-eval-ok');
  await edgeDialog.getByTestId('edge-id').press('Enter');
  await expect(edgeDialog).toBeHidden();
  const bottom = editor.getByRole('region', { name: '아래 패널' });
  const noBlocking = async () => {
    await expect(bottom.getByRole('img', { name: '오류' })).toHaveCount(0);
    await expect(bottom.getByRole('img', { name: '경고' })).toHaveCount(0);
  };
  await noBlocking();
  // 남는 것은 알림뿐: 판이 오름(H-6), 화면이 바뀌는 작업 단계 페이지(H-7)
  await expect(bottom).toContainText('[H-6]');
  await expect(page.getByTestId('roadmap-version-status')).toHaveText('v1 → v2 예정');

  // 되돌리기·다시 하기(16.6)
  await expect(bottom).toContainText('[H-7] ev-determine-next-steps');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(bottom).not.toContainText('[H-7] ev-determine-next-steps');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(bottom).toContainText('[H-7] ev-determine-next-steps');
  await noBlocking();

  // 22.4의 3: 작업 순서 바꾸기(Alt+↓)는 페이지 order와 sequence 엣지를 한 묶음에
  await editor.locator('[data-node="du-describe-data"]').focus();
  await page.keyboard.press('Alt+ArrowDown');
  const reorder = page.getByTestId('roadmap-reorder-dialog');
  await expect(reorder).toContainText('새 순서');
  await expect(reorder.getByTestId('reorder-rewire')).toBeChecked();
  await reorder.getByRole('button', { name: '순서 바꾸기' }).click();
  await expect(reorder).toBeHidden();
  await noBlocking();
  await expect(bottom).toContainText('[H-7] du-describe-data');

  // 편집 묶음 화면: 판 v1 → v2, CHANGELOG 한 줄, 바뀐 파일
  await page.goto('./#/bundle');
  const roadmap = page.getByTestId('roadmap-export');
  await expect(roadmap.getByTestId('roadmap-version')).toContainText('v1');
  await expect(roadmap.getByTestId('roadmap-version')).toContainText('v2');
  await expect(roadmap.getByTestId('changelog-line')).toHaveValue(/판단 dec-eval-ok 추가/);
  await roadmap.getByTestId('changelog-line').fill('평가 판단 dec-eval-ok와 갈래 2개 추가, 데이터 이해 순서 바꿈');
  await roadmap.getByRole('button', { name: '한 줄 저장' }).click();
  await expect(page.getByTestId('roadmap-affected')).toContainText('du-describe-data');
  await expectNoAxeViolations(page);

  const downloading = page.waitForEvent('download');
  await page.getByTestId('export-applicable').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^roadmap-\d{4}-\d{2}-\d{2}-eval-decision-v2\.zip$/);
  const bytes = new Uint8Array(await readFile((await download.path())!));
  const read = await readChangeBundle(bytes, pkg.version);
  expect(read.manifest.branch).toMatch(/^roadmap\//);
  expect(read.manifest.labels).toEqual(['roadmap']);
  expect(read.manifest.roadmap).toEqual({ from: 1, to: 2, changelog: '평가 판단 dec-eval-ok와 갈래 2개 추가, 데이터 이해 순서 바꿈' });
  expect(read.manifest.editor.roadmapEditor).toBe('1.0.0');
  expect(read.manifest.commit.split('\n')[0]).toBe('roadmap: v2 eval-decision');
  expect(read.manifest.files.map((file) => file.path).sort()).toEqual([
    'content/kb/steps/data-understanding/du-describe-data.mdx',
    'content/kb/steps/data-understanding/du-explore-data.mdx',
    'content/roadmap/CHANGELOG.md',
    'content/roadmap/crisp-dm.json',
  ]);
  const changelog = new TextDecoder().decode(read.files.get('content/roadmap/CHANGELOG.md')!);
  expect(changelog).toMatch(/\| 2 \| \d{4}-\d{2}-\d{2} \| 평가 판단 dec-eval-ok와 갈래 2개 추가, 데이터 이해 순서 바꿈 \|\n$/);
  const json = JSON.parse(new TextDecoder().decode(read.files.get('content/roadmap/crisp-dm.json')!)) as { version: number };
  expect(json.version).toBe(2);
  expect(new TextDecoder().decode(read.files.get('content/kb/steps/data-understanding/du-describe-data.mdx')!)).toContain('order: 3');
  expect(await watcher.problems()).toEqual([]);
});
