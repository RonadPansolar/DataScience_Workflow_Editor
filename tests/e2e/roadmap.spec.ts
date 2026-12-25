import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { ROADMAP_EDITOR_VERSION } from '../../src/core/roadmap/prepare.ts';
import { expectNoAxeViolations, watchPage } from './helpers.ts';
import { createBundle, loadRoadmapLibrary } from './roadmap-helpers.ts';

// 5단계 로드맵 편집기(관리자 모드)의 기준을 브라우저에서(로드맵 편집기 정책안 22.4의 1·2·3·7):
// 고치지 않으면 바뀐 파일이 없고, 키보드만으로 판단 하나와 갈래 둘을 더하고, 순서를 바꾸면 페이지 order와 엣지가
// 한 묶음에 들어가며, 로드맵 반영 zip은 판 v1 → v2와 CHANGELOG 한 줄을 담습니다.

const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };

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

  // 16.3의 3: 노드에 포커스를 두고 E → Tab·Shift+Tab은 갈 수 있는 도착만 돌고 → Enter
  const focusedId = () => page.evaluate(() => document.activeElement?.closest('[data-node]')?.getAttribute('data-node') ?? null);
  const tabTo = async (target: string) => {
    for (let i = 0; i < 60 && (await focusedId()) !== target; i++) await page.keyboard.press('Tab');
    expect(await focusedId()).toBe(target);
  };
  const connect = async (to: string, label: string) => {
    await editor.locator('[data-node="dec-eval-ok"]').focus();
    await page.keyboard.press('KeyE');
    await expect(page.getByTestId('roadmap-canvas')).toContainText('엣지 잇기 · 출발 dec-eval-ok');
    await tabTo(to);
    await page.keyboard.press('Enter');
    const dialog = page.getByTestId('roadmap-edge-dialog');
    await expect(dialog.getByTestId('edge-from')).toHaveAttribute('data-value', 'dec-eval-ok');
    await expect(dialog.getByTestId('edge-to')).toHaveAttribute('data-value', to);
    await expect(dialog.getByTestId('edge-type')).toHaveValue('branch');
    await dialog.getByTestId('edge-label').fill(label);
    await dialog.getByTestId('edge-label').press('Enter');
    await expect(dialog).toBeHidden();
  };
  await connect('phase-de', '예');
  await connect('ev-evaluate-results', '아니오');
  // 진행 흐름: 마지막 평가 작업 → 판단. 이을 수 있는 종류가 sequence 하나뿐이라 창 없이 바로 만듦
  await editor.locator('[data-node="ev-determine-next-steps"]').focus();
  await page.keyboard.press('KeyE');
  await tabTo('dec-eval-ok');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('roadmap-edge-dialog')).toBeHidden();
  const bottom = editor.getByRole('region', { name: '아래 패널' });
  const noBlocking = async () => {
    await expect(bottom.getByRole('img', { name: '오류' })).toHaveCount(0);
    await expect(bottom.getByRole('img', { name: '경고' })).toHaveCount(0);
  };
  await noBlocking();
  // 고친 뒤에도 캔버스에 엣지가 모두 그려집니다(노드를 새로 만들 때 잰 크기를 넘김, 2026-12-25 관리자 제보)
  await expect(editor.locator('.react-flow__edge')).toHaveCount(36);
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
  expect(read.manifest.editor.roadmapEditor).toBe(ROADMAP_EDITOR_VERSION);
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

  // 22.4의 5: 내보낸 반영 zip을 다시 가져오면 같은 편집 묶음(로드맵 초안, 순서 바뀐 페이지, CHANGELOG 줄)이 됩니다.
  await page.getByTestId('bundle-drop').locator('input[type=file]').setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  await expect(page.getByTestId('bundle-summary')).toContainText('적용할 수 있음');
  await page.getByTestId('bundle-restore').click();
  await page.goto('./#/roadmap');
  await expect(editor.locator('[data-node="dec-eval-ok"]')).toBeVisible();
  await expect(page.getByTestId('roadmap-version-status')).toHaveText('v1 → v2 예정');
  expect(await watcher.problems()).toEqual([]);
});
