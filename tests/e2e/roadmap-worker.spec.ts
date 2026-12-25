import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { expectNoAxeViolations, watchPage } from './helpers.ts';
import { createBundle, loadRoadmapLibrary } from './roadmap-helpers.ts';

// 작업자 편집 가져오기(로드맵 편집기 정책안 24.6, 24.9의 6): 라이브러리 사이트의 작업자 모드가 내보낸 파일
// (samples/roadmap/worker-edit.dsl-roadmap-edit.json, 사이트 e2e/roadmap-worker.spec.ts의 DECISION_EDIT와 같은 모양)을
// 가져와 비교 보기에 제안으로 깔고, 판단 노드 하나와 갈래·진행을 받아들이면 정본 id의 편집 묶음이 되어 반영 zip이 나옵니다.
// 그 zip을 라이브러리 복제본에 적용해 저장소 검사를 통과하는지는 library-build.yml(build-roadmap-sample.ts --worker)이 봅니다.

const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
const SAMPLE = 'samples/roadmap/worker-edit.dsl-roadmap-edit.json';

async function openWorkerDialog(page: Page) {
  await page.getByTestId('roadmap-editor').getByRole('menuitem', { name: '파일' }).click();
  await page.getByRole('menuitem', { name: /작업자 편집 가져오기/ }).click();
  await expect(page.getByTestId('worker-file-dialog')).toBeVisible();
}

test('작업자 편집을 가져와 판단 하나와 갈래를 받아들이면 정본 id의 로드맵 반영 zip이 된다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  await expect(page.getByTestId('roadmap-bundle-status')).toHaveText('묶음: 평가 판단 더하기');

  // 가져오기 창: 파일을 고르면 무엇이 들었는지 보이고, 확인해야 제안으로 깔립니다.
  await openWorkerDialog(page);
  const dialog = page.getByTestId('worker-file-dialog');
  await expect(dialog.getByRole('button', { name: '파일 고르기' })).toBeFocused();
  await expect(dialog.getByTestId('dialog-reason')).toHaveText('먼저 파일을 고르세요.');
  await dialog.locator('input[type=file]').setInputFiles(SAMPLE);
  await expect(dialog.getByRole('status')).toContainText('내 노드 1 · 내 연결선 3 · 옮긴 자리 1');
  await expectNoAxeViolations(page);
  await dialog.getByRole('button', { name: '제안으로 보기' }).click();
  await expect(dialog).toBeHidden();

  // 비교 보기로 바뀌고, 오른쪽 패널의 "작업자 제안"에 항목이 깔림
  const panel = editor.getByRole('region', { name: '오른쪽 패널' });
  await expect(panel.getByRole('tab', { name: '작업자 제안' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel).toContainText('작업자 편집: worker-edit.dsl-roadmap-edit.json');
  await expect(editor.locator('.rm-proposed')).toHaveCount(2); // 내 판단 1, 옮김 1
  await expect(editor.locator('.rm-proposal-lines g')).toHaveCount(3);
  await expect(panel).toContainText('숨긴 노드');
  await expectNoAxeViolations(page);

  // 노드를 받아들이기 전에는 갈래를 받아들일 수 없음
  const items = panel.locator('.rm-worker-item');
  await expect(items.filter({ hasText: 'my-2' })).toContainText('노드 제안을 받아들입니다');

  // 판단 노드 하나 받아들이기(정본 id 제안 dec-1)
  const decision = items.filter({ hasText: 'my-dec-1' });
  await expect(decision.getByLabel('정본 id')).toHaveValue('dec-1');
  await decision.getByRole('button', { name: '받아들이기' }).click();
  await expect(decision).toContainText('받아들임');
  await expect(editor.locator('[data-node="dec-1"]')).toBeVisible();
  await expect(editor.locator('.rm-proposed')).toHaveCount(1);

  // 연결선 셋 받아들이기(정본 id s-bu-4, b-1-yes, b-1-no)
  for (const [key, id] of [['my-1', 's-bu-4'], ['my-2', 'b-1-yes'], ['my-3', 'b-1-no']] as const) {
    const item = items.filter({ hasText: key });
    await expect(item.getByLabel('정본 id')).toHaveValue(id);
    await item.getByRole('button', { name: '받아들이기' }).click();
    await expect(item).toContainText('받아들임');
  }
  await expect(editor.locator('.rm-proposal-lines g')).toHaveCount(0);
  // 자리 제안은 버림(되돌릴 수 있음)
  await items.filter({ hasText: '옮기기' }).getByRole('button', { name: '버리기' }).click();
  await expect(editor.locator('.rm-proposed')).toHaveCount(0);

  const bottom = editor.getByRole('region', { name: '아래 패널' });
  await expect(bottom.getByRole('img', { name: '오류' })).toHaveCount(0);
  await expect(bottom.getByRole('img', { name: '경고' })).toHaveCount(0);
  await expect(page.getByTestId('roadmap-version-status')).toHaveText('v1 → v2 예정');

  // 되돌리기로 마지막 연결선을 되돌리면 다시 제안이 됨
  await page.keyboard.press('ControlOrMeta+z');
  await expect(items.filter({ hasText: 'my-3' })).toContainText('제안');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(items.filter({ hasText: 'my-3' })).toContainText('받아들임');

  // 반영 zip
  await page.goto('./#/bundle');
  const downloading = page.waitForEvent('download');
  await page.getByTestId('export-applicable').click();
  const download = await downloading;
  const read = await readChangeBundle(new Uint8Array(await readFile((await download.path())!)), pkg.version);
  expect(read.manifest.applicable).toBe(true);
  expect(read.manifest.roadmap?.from).toBe(1);
  expect(read.manifest.roadmap?.to).toBe(2);
  const json = JSON.parse(new TextDecoder().decode(read.files.get('content/roadmap/crisp-dm.json')!)) as { nodes: { id: string }[]; edges: { id: string; from: string; to: string }[] };
  expect(json.nodes.some((n) => n.id === 'dec-1')).toBe(true);
  expect(json.nodes.some((n) => n.id.startsWith('my-'))).toBe(false);
  expect(json.edges.filter((e) => e.from === 'dec-1' || e.to === 'dec-1').map((e) => e.id).sort()).toEqual(['b-1-no', 'b-1-yes', 's-bu-4']);
  expect(await watcher.problems()).toEqual([]);
});

test('형식이 맞지 않는 작업자 편집 파일은 받지 않는다', async ({ page }) => {
  await loadRoadmapLibrary(page);
  await page.goto('./#/roadmap');
  const sample = JSON.parse(await readFile(SAMPLE, 'utf8'));
  await openWorkerDialog(page);
  const dialog = page.getByTestId('worker-file-dialog');
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'bad.dsl-roadmap-edit.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...sample, nodes: [{ ...sample.nodes[0], id: 'dec-not-mine' }] })),
  });
  await expect(dialog.getByRole('alert').filter({ hasText: '형식이 맞지 않아 가져오지 않습니다' })).toBeVisible();
  await expect(dialog.getByTestId('dialog-reason')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('roadmap-editor').getByRole('tab', { name: '작업자 제안' })).toHaveCount(0);
});
