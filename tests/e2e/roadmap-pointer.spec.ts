import { expect, test, type Locator, type Page } from '@playwright/test';
import { watchPage } from './helpers.ts';
import { createBundle, expectEditable, loadRoadmapLibrary } from './roadmap-helpers.ts';

// 기본 동작 하나로 고르기·옮기기·화면 이동(로드맵 편집기 정책안 15.1, 15.6, 16.7): 도구를 바꾸지 않습니다.

type Point = { x: number; y: number };

const viewportOf = (page: Page) =>
  page.evaluate(() => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform);
    return { x: matrix.e, y: matrix.f, zoom: matrix.a };
  });

async function drag(page: Page, from: Point, by: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (by.x * i) / 8, from.y + (by.y * i) / 8);
  await page.mouse.up();
}

/** 캔버스에서 맨 위에 있는 것이 selector인 자리 */
const pointOn = (page: Page, selector: string): Promise<Point> =>
  page.evaluate((query) => {
    const area = document.querySelector('[data-testid="roadmap-canvas"]')!.getBoundingClientRect();
    for (let y = area.top + 60; y < area.bottom - 60; y += 7)
      for (let x = area.left + 60; x < area.right - 60; x += 7) if (document.elementFromPoint(x, y)?.closest(query)) return { x, y };
    throw new Error(`${query}가 보이는 자리가 없습니다`);
  }, selector);

async function insidePhase(page: Page, phase: Locator): Promise<Point> {
  const box = (await phase.boundingBox())!;
  const point = await page.evaluate(({ x, y, width, height }) => {
    const area = document.querySelector('[data-testid="roadmap-canvas"]')!.getBoundingClientRect();
    for (let py = Math.max(y + height * 0.2, area.top + 60); py < Math.min(y + height, area.bottom - 60); py += 5)
      for (let px = Math.max(x + 6, area.left + 60); px < Math.min(x + width - 6, area.right - 60); px += 5)
        if (document.elementFromPoint(px, py)?.classList.contains('react-flow__pane')) return { x: px, y: py };
    return null;
  }, box);
  expect(point).not.toBeNull();
  return point!;
}

test('도구를 바꾸지 않고 끌면 화면 이동, 누르면 고르기, 노드를 끌면 옮기기, 휠은 확대·축소', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  await expectEditable(page);
  const editor = page.getByTestId('roadmap-editor');
  await editor.getByRole('button', { name: /100%로/ }).click();
  await editor.getByRole('button', { name: '모두 펼치기' }).click();
  await editor.getByRole('region', { name: '왼쪽 패널' }).getByRole('button', { name: /mo-build-model/ }).click();
  const task = editor.locator('[data-node="mo-build-model"]');
  const phase = editor.locator('[data-node="phase-mo"]');
  await expect(task).toBeInViewport();
  await page.keyboard.press('Escape');

  // 1) 단계 상자 안쪽에서 끌기: 화면만 움직이고 고른 것도, 단계 상자의 자리도 바뀌지 않습니다.
  await task.click();
  await expect(task).toHaveAttribute('aria-pressed', 'true');
  let before = await viewportOf(page);
  await drag(page, await insidePhase(page, phase), { x: -80, y: 48 });
  await expect.poll(() => viewportOf(page)).toEqual({ x: before.x - 80, y: before.y + 48, zoom: before.zoom });
  await expect(task).toHaveAttribute('aria-pressed', 'true');
  await expect(editor.getByRole('button', { name: '되돌리기' })).toHaveAttribute('aria-disabled', 'true');

  // 2) 엣지 위에서 끌어도 화면이 움직이고 엣지를 고르지 않습니다.
  before = await viewportOf(page);
  await drag(page, await pointOn(page, '.react-flow__edge'), { x: 40, y: -40 });
  await expect.poll(() => viewportOf(page)).toEqual({ x: before.x + 40, y: before.y - 40, zoom: before.zoom });
  await expect(task).toHaveAttribute('aria-pressed', 'true');

  // 3) 단계 상자 안쪽을 누르면 그 단계를 고릅니다.
  const inside = await insidePhase(page, phase);
  await page.mouse.click(inside.x, inside.y);
  await expect(phase).toHaveAttribute('aria-pressed', 'true');
  await expect(task).toHaveAttribute('aria-pressed', 'false');

  // 4) 노드를 끌면 노드가 움직이고 화면은 그대로입니다.
  before = await viewportOf(page);
  const box = (await task.boundingBox())!;
  await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: 0, y: 40 });
  await expect.poll(async () => Math.round((await task.boundingBox())!.y - box.y)).toBe(40);
  expect(await viewportOf(page)).toEqual(before);
  await editor.getByRole('button', { name: '되돌리기' }).click();
  await expect.poll(async () => Math.round((await task.boundingBox())!.y - box.y)).toBe(0);

  // 5) 휠: 포인터 자리를 중심으로 확대·축소
  const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, 200);
  await expect.poll(async () => (await viewportOf(page)).zoom).toBeLessThan(0.9);
  const smaller = (await task.boundingBox())!;
  expect(Math.abs(smaller.x + smaller.width / 2 - at.x)).toBeLessThan(3);
  expect(Math.abs(smaller.y + smaller.height / 2 - at.y)).toBeLessThan(3);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await viewportOf(page)).zoom).toBeGreaterThan(0.95);

  // 6) Shift를 누른 채 빈 곳을 끌면 사각형 안의 노드를 여럿 고르고 화면은 그대로입니다.
  await editor.getByRole('button', { name: '전체 보기' }).click();
  before = await viewportOf(page);
  const whole = (await phase.boundingBox())!;
  await page.keyboard.down('Shift');
  await drag(page, { x: whole.x - 4, y: whole.y + whole.height * 0.2 }, { x: whole.width + 8, y: whole.height * 0.75 });
  await page.keyboard.up('Shift');
  await expect.poll(() => editor.locator('.react-flow__node-task[aria-pressed="true"]').count()).toBeGreaterThan(1);
  expect(await viewportOf(page)).toEqual(before);
  await expect(phase).toHaveAttribute('aria-pressed', 'false');
  // 고른 뒤에도 그 자리에서 끌면 화면이 움직이고, 노드를 누르면 하나만 고릅니다.
  await drag(page, await insidePhase(page, phase), { x: 24, y: 0 });
  await expect.poll(async () => Math.round((await viewportOf(page)).x - before.x)).toBe(24);
  expect(await editor.locator('.react-flow__node-task[aria-pressed="true"]').count()).toBeGreaterThan(1);
  await task.click();
  await expect(editor.locator('.react-flow__node[aria-pressed="true"]')).toHaveCount(1);

  expect(await watcher.problems()).toEqual([]);
});

test('다른 도구는 Esc, 다시 누르기, 그만두기로 기본 동작에 돌아온다', async ({ page }) => {
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  await expectEditable(page);
  const editor = page.getByTestId('roadmap-editor');
  const toolbox = editor.getByRole('toolbar', { name: '도구 상자' });
  const connect = toolbox.getByRole('button', { name: '엣지 잇기' });
  const done = editor.getByRole('group', { name: '옵션 막대' }).getByRole('button', { name: /그만두기/ });

  await expect(done).toHaveCount(0);
  await connect.click();
  await expect(connect).toHaveAttribute('aria-pressed', 'true');
  await expect(done).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(connect).toHaveAttribute('aria-pressed', 'false');

  await connect.click();
  await connect.click();
  await expect(connect).toHaveAttribute('aria-pressed', 'false');

  const flow = toolbox.getByRole('button', { name: '흐름 보기' });
  await flow.click();
  await done.click();
  await expect(flow).toHaveAttribute('aria-pressed', 'false');
  await expect(done).toHaveCount(0);
});
