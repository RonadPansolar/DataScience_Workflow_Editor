import { expect, test } from '@playwright/test';
import { expectNoAxeViolations, watchPage } from './helpers.ts';
import { createBundle, loadRoadmapLibrary } from './roadmap-helpers.ts';

// 엣지 잇기 창의 출발·도착 고르기 칸(NodePicker): 친 글자가 보이고, 한글·하이픈·초성·가운데 글자로 찾으며,
// 목록의 Enter·Esc는 창을 닫지 않습니다(관리자 제보 2026-12-24).

test('엣지 잇기 창에서 출발·도착을 이름·id·초성으로 찾아 고른다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  await expect(page.getByTestId('roadmap-canvas')).toContainText('편집 모드');

  // 메뉴 엣지 → 엣지 잇기…(고른 노드가 없으니 출발·도착이 비어 있음)
  await editor.getByRole('menuitem', { name: '엣지', exact: true }).click();
  await editor.getByRole('menuitem', { name: /^엣지 잇기/ }).click();
  const dialog = page.getByTestId('roadmap-edge-dialog');
  await expect(dialog).toBeVisible();
  const from = dialog.getByTestId('edge-from');
  const to = dialog.getByTestId('edge-to');
  await expect(from).toHaveAttribute('data-value', '');

  // 1) 친 글자가 그대로 보이고, 가운데 글자(det)로 찾습니다.
  await from.click();
  const fromList = dialog.getByRole('listbox').first();
  await expect(fromList).toBeVisible();
  await page.keyboard.type('det');
  await expect(from).toHaveValue('det');
  await expect(fromList.locator('[data-node-option="ev-determine-next-steps"]')).toBeVisible();
  await expect(fromList.locator('[data-node-option="phase-bu"]')).toHaveCount(0);

  // 2) 하이픈을 넣어 좁히고, Enter는 고르기만 하고 창을 닫지 않습니다.
  await page.keyboard.type('ermine-next');
  await expect(from).toHaveValue('determine-next');
  await expect(fromList.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(from).toHaveAttribute('data-value', 'ev-determine-next-steps');
  await expect(from).toHaveValue(/\(ev-determine-next-steps\)$/);
  await expect(dialog.getByRole('listbox')).toHaveCount(0);

  // 3) 한글 이름의 가운데 글자로 찾습니다(작업도 이름이 보임).
  await to.click();
  await page.keyboard.insertText('배포');
  const toList = dialog.getByRole('listbox');
  await expect(toList.locator('[data-node-option="phase-de"]')).toBeVisible();
  // 초성으로도
  await to.fill('ㅂㅍ');
  await expect(toList.locator('[data-node-option="phase-de"]')).toBeVisible();
  // 띄어 쓴 낱말은 차례와 상관없이
  await to.fill('de 단계');
  await expect(toList.locator('[data-node-option="phase-de"]')).toBeVisible();
  // 맞는 것이 없으면 안내
  await to.fill('zzzz');
  await expect(toList).toContainText('맞는 노드가 없습니다');

  // 4) Esc는 목록만 닫고 친 글자를 버립니다. 창은 그대로입니다.
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('listbox')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(to).toHaveAttribute('data-value', '');
  await expect(to).toHaveValue('');

  // 5) 화살표로 고르고 줄을 눌러 고르기
  await to.fill('phase-');
  await expect(toList.getByRole('option')).toHaveCount(6);
  await expectNoAxeViolations(page);
  await toList.locator('[data-node-option="phase-de"]').click();
  await expect(to).toHaveAttribute('data-value', 'phase-de');
  await expect(dialog.getByTestId('edge-type')).toBeVisible();

  // 6) 목록이 닫힌 뒤의 Esc는 창을 닫습니다.
  await to.focus();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await watcher.problems()).toEqual([]);
});
