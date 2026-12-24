import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoAxeViolations, watchPage } from './helpers.ts';
import { createBundle, loadRoadmapLibrary } from './roadmap-helpers.ts';

// React Flow 13 캔버스의 마우스 조작과 끌지 않는 길(로드맵 편집기 정책안 16.1, 22.4의 8·11):
// 끌어 옮기기, 손잡이로 잇기, 도구로 누른 자리에 더하기, 캔버스 위 바로 고치기(한글 조합 중 Enter), 패널 입력란, 비교 모드.

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
  await page.mouse.up();
}

async function center(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

test('마우스로 옮기고 잇고 더하며, 같은 일을 패널 입력란으로도 하고, 비교 모드로 main과 견준다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const canvas = page.getByTestId('roadmap-canvas');
  const right = editor.getByRole('region', { name: '오른쪽 패널' });
  await expect(canvas).toContainText('편집 모드');
  // 미니맵(M)은 오른쪽 아래 노드를 가리므로 끕니다.
  await page.keyboard.press('Alt+0');
  await page.keyboard.press('KeyM');
  await expect(editor.locator('.react-flow__minimap')).toHaveCount(0);
  await editor.getByRole('button', { name: '전체 보기' }).click();

  // 1) 끌어 옮기기(16.2): 최종 산출물을 아래로 끌면 20px 격자에 맞춰 좌표가 적힙니다.
  const report = editor.locator('[data-node="deliv-final-report"]');
  await report.click();
  const yInput = right.getByLabel('위치 y', { exact: false }).first();
  const before = Number(await yInput.inputValue());
  const zoom = await page.evaluate(() => {
    const viewport = document.querySelector('.react-flow__viewport') as HTMLElement;
    return new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a;
  });
  const start = await center(report);
  await drag(page, start, { x: start.x, y: start.y + 120 * zoom });
  await expect(yInput).not.toHaveValue(String(before));
  const after = Number(await yInput.inputValue());
  expect(after % 20).toBe(0);
  expect(after - before).toBeGreaterThanOrEqual(80);
  // 끌지 않는 길: 같은 값을 패널의 ↑·↓ 단추와 입력란으로
  await right.getByRole('button', { name: '위치 y 20 줄이기' }).click();
  await expect(yInput).toHaveValue(String(after - 20));
  await page.keyboard.press('ControlOrMeta+z');
  await expect(yInput).toHaveValue(String(after));

  // 2) 도구로 누른 자리에 더하기(15.1): 판단 도구를 고르고 데이터 준비 상자의 빈 곳을 누릅니다.
  await editor.getByRole('toolbar', { name: '도구 상자' }).getByRole('button', { name: '판단 더하기' }).click();
  const dp = await center(editor.locator('[data-node="phase-dp"]'));
  await page.mouse.click(dp.box.x + dp.box.width / 2, dp.box.y + dp.box.height - 30 * zoom);
  const nodeDialog = page.getByTestId('roadmap-node-dialog');
  await expect(nodeDialog).toBeVisible();
  await expect(nodeDialog.getByRole('combobox')).toHaveValue('phase-dp');
  await nodeDialog.getByTestId('node-title').fill('준비가 끝났는가?');
  await nodeDialog.getByTestId('node-description').fill('모델링에 쓸 데이터가 갖춰졌는지 봅니다.');
  await nodeDialog.getByTestId('node-id').fill('dec-prep-ok');
  await nodeDialog.getByTestId('node-id').press('Enter');
  const added = editor.locator('[data-node="dec-prep-ok"]');
  await expect(added).toBeVisible();

  // 3) 손잡이를 끌어 잇기(16.3의 1): 새 판단의 오른쪽 손잡이를 모델링 단계 상자 머리에 놓으면 종류·라벨 창이 뜹니다.
  await added.hover();
  const handle = added.locator('.rm-edit-handle[data-handlepos="right"]');
  const from = await center(handle);
  const mo = await center(editor.locator('[data-node="phase-mo"]'));
  await drag(page, from, { x: mo.box.x + 2, y: mo.box.y + 24 * zoom });
  const edgeDialog = page.getByTestId('roadmap-edge-dialog');
  await expect(edgeDialog).toBeVisible();
  await expect(edgeDialog.getByTestId('edge-from')).toHaveAttribute('data-value', 'dec-prep-ok');
  await expect(edgeDialog.getByTestId('edge-to')).toHaveAttribute('data-value', 'phase-mo');
  await expect(edgeDialog.getByTestId('edge-type')).toHaveValue('branch');
  await edgeDialog.getByTestId('edge-label').fill('예');
  await edgeDialog.getByTestId('edge-label').press('Enter');
  await expect(edgeDialog).toBeHidden();

  // 4) 캔버스 위 바로 고치기(15.9): 두 번 누르면 입력란. 한글 조합 중의 Enter는 확정하지 않습니다(17.4, 22.4의 11).
  // 접근성 검사는 100%에서 합니다(작게 줄인 캔버스의 노드는 그림이라 누를 크기 기준의 예외, 정책안 19.6). 개요에서 고르면 그 노드로 화면을 옮깁니다.
  await editor.getByRole('button', { name: /100%로/ }).click();
  await editor.getByRole('region', { name: '왼쪽 패널' }).getByRole('button', { name: /준비가 끝났는가/ }).click();
  await added.dblclick();
  const inline = page.getByTestId('roadmap-inline');
  await expect(inline).toBeFocused();
  await inline.fill('데이터 준비가 끝났는가?');
  await inline.evaluate((element) => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
  await expect(inline).toBeVisible();
  await expectNoAxeViolations(page);
  await inline.press('Enter');
  await expect(inline).toBeHidden();
  await expect(added).toContainText('데이터 준비가 끝났는가?');
  // F2와 Esc: 원래 글자로
  await added.click();
  await added.focus();
  await page.keyboard.press('F2');
  await inline.fill('바뀌면 안 됨');
  await inline.press('Escape');
  await expect(added).toContainText('데이터 준비가 끝났는가?');

  // 5) 패널 입력란(15.10): 이어진 입력은 되돌리기 한 번
  await added.click();
  const title = right.getByLabel('제목', { exact: false }).first();
  await title.fill('준비 완료?');
  await title.press('Tab');
  await expect(added).toContainText('준비 완료?');
  await page.keyboard.press('Escape');
  await added.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(added).toContainText('데이터 준비가 끝났는가?');

  // 6) 복사·붙여넣기(15.7)와 규칙 설명(20.4)
  await added.click();
  await added.focus();
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(editor.locator('[data-node="dec-prep-ok-2"]')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor.locator('[data-node="dec-prep-ok-2"]')).toHaveCount(0);
  const bottom = editor.getByRole('region', { name: '아래 패널' });
  await bottom.getByRole('button', { name: /^규칙 설명 ?: N-9$/ }).first().click();
  const helpDialog = page.getByRole('dialog').filter({ hasText: '로드맵 검사 규칙' });
  await expect(helpDialog).toBeVisible();
  await expect(helpDialog.locator('#help-rules-n-9')).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(helpDialog).toBeHidden();

  // 7) 비교 모드(14.3): 더한 노드는 초록 테두리, 옮긴 노드는 파랑 점선. 고치는 도구는 쓸 수 없습니다.
  await page.keyboard.press('ControlOrMeta+Alt+3');
  await expect(canvas).toHaveAttribute('data-mode', 'compare');
  await expect(editor.locator('.react-flow__node.is-added[data-id="dec-prep-ok"]')).toBeVisible();
  await expect(editor.locator('.react-flow__node.is-moved[data-id="deliv-final-report"]')).toBeVisible();
  await editor.getByRole('button', { name: /100%로/ }).click();
  await expectNoAxeViolations(page);
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await expect(canvas).toHaveAttribute('data-mode', 'edit');

  expect(await watcher.problems()).toEqual([]);
});

test('같은 편집 묶음의 로드맵은 한 탭만 고치고, 다른 탭은 넘겨받을 수 있다(16.8, 22.4의 6)', async ({ page, context }) => {
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  await expect(page.getByTestId('roadmap-canvas')).toContainText('편집 모드');
  await expect(page.getByTestId('roadmap-locked')).toHaveCount(0);
  const second = await context.newPage();
  await second.goto('./#/roadmap');
  await expect(second.getByTestId('roadmap-locked')).toBeVisible();
  await second.getByTestId('roadmap-take-over').click();
  await expect(second.getByTestId('roadmap-locked')).toHaveCount(0);
  await expect(page.getByTestId('roadmap-locked')).toBeVisible();
});
