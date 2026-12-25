import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations, watchPage } from './helpers.ts';
import { createBundle, loadRoadmapLibrary } from './roadmap-helpers.ts';

// 화살표 모양 고치기(로드맵 편집기 정책안 5.2, 16.9): 캔버스의 손잡이 끌기와, 같은 일을 하는 속성 패널의 입력란(WCAG 2.5.7).

const EDGE = 'b-data-no';

async function onEdge(page: Page, id: string, at: number) {
  return page.locator(`.react-flow__edge[data-id="${id}"] .react-flow__edge-path`).evaluate((element, t) => {
    const line = element as SVGPathElement;
    const point = line.getPointAtLength(line.getTotalLength() * t).matrixTransform(line.getScreenCTM()!);
    return { x: point.x, y: point.y };
  }, at);
}

async function dragHandle(page: Page, name: string, dx: number, dy: number, release = true) {
  const box = (await page.locator(`[data-edge-handle="${name}"]`).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8);
  if (release) await page.mouse.up();
}

test('엣지의 방향·꺾이는 자리·라벨 자리를 끌어서, 그리고 패널로 고친다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const right = editor.getByRole('region', { name: '오른쪽 패널' });
  await page.keyboard.press('Alt+0');
  await page.keyboard.press('KeyM');
  await editor.getByRole('button', { name: '전체 보기' }).click();

  const path = page.locator(`.react-flow__edge[data-id="${EDGE}"] .react-flow__edge-path`);
  const original = await path.getAttribute('d');
  const at = await onEdge(page, EDGE, 0.3);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('[data-edge-handle]')).toHaveCount(4);
  const shape = right.getByRole('group', { name: /^화살표 모양/ });
  await expect(shape).toHaveAccessibleName('화살표 모양 · 자동');
  const bend = shape.getByRole('spinbutton', { name: /1번째 세로선/ });
  await expect(bend).toHaveValue('10');

  // 막대를 왼쪽으로: 화살표가 상자 밖으로 돌아 길어집니다.
  await dragHandle(page, 'bend-0', -30, 0);
  await expect(bend).not.toHaveValue('10');
  const moved = Number(await bend.inputValue());
  expect(moved).toBeLessThan(0);
  expect(Math.abs(moved % 10)).toBe(0);
  await expect(page.getByTestId('roadmap-version-status')).toContainText('v1 → v2 예정');

  // 라벨은 선을 따라
  const label = shape.getByRole('slider', { name: /"아니오" 글자 자리/ });
  const percent = Number(await label.inputValue());
  await dragHandle(page, 'label', 0, 40);
  await expect(label).not.toHaveValue(String(percent));

  // 끄는 도중 Esc는 취소
  const kept = await path.getAttribute('d');
  await dragHandle(page, 'to', 60, -40, false);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(path).toHaveAttribute('d', kept!);

  // 도착점을 카드 위쪽으로 끌면 위로 들어갑니다.
  const card = (await editor.locator('[data-node="du-collect-initial-data"]').boundingBox())!;
  await dragHandle(page, 'to', card.width * 0.6, -card.height / 2 - 4);
  const arrive = shape.getByRole('group', { name: /^도착 방향/ });
  await expect(arrive.getByRole('button', { name: '위' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(path).toHaveAttribute('d', kept!);

  // 끌지 않는 길(WCAG 2.5.7): 사이트의 "내 연결선 모양" 패널과 같은 단추, 그리고 숫자 칸
  await arrive.getByRole('button', { name: '아래' }).click();
  await expect(arrive.getByRole('button', { name: '아래' })).toHaveAttribute('aria-pressed', 'true');
  await expect(path).not.toHaveAttribute('d', kept!);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(path).toHaveAttribute('d', kept!);
  await shape.getByRole('button', { name: '1번째 세로선 왼쪽으로 10px' }).click();
  await expect(bend).toHaveValue(String(moved - 10));
  await right.getByRole('button', { name: '꺾임 더하기' }).click();
  await expect(shape.getByRole('spinbutton', { name: /3번째 세로선/ })).toBeVisible();
  await right.getByRole('button', { name: '꺾임 줄이기' }).click();
  await shape.getByRole('button', { name: '도착점 아래로 10px' }).click();
  const arrivePoint = shape.getByRole('spinbutton', { name: /도착점/ });
  await expect(arrivePoint).toHaveValue('10');
  await arrivePoint.fill('-23');
  await arrivePoint.press('Enter');
  await expect(arrivePoint).toHaveValue('-20');

  // 글자 자리 막대: 키를 누르고 있는 동안은 미리 보이기만, 떼면 되돌리기 한 번
  const beforeSlide = Number(await label.inputValue());
  await label.focus();
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowRight');
  await expect(label).toHaveValue(String(beforeSlide + 2));
  await page.keyboard.press('ControlOrMeta+z');
  await expect(label).toHaveValue(String(beforeSlide));

  // 도움말 탭을 보고 있어도 화살표를 누르면 속성 탭으로
  await right.getByRole('tab', { name: '도움말' }).click();
  const again = await onEdge(page, EDGE, 0.85);
  await page.mouse.click(again.x, again.y);
  await expect(shape).toBeVisible();
  await editor.getByRole('button', { name: /100%로/ }).click();
  await expectNoAxeViolations(page);

  await right.getByRole('button', { name: '자동 모양으로' }).click();
  await expect(path).toHaveAttribute('d', original!);
  await expect(page.getByTestId('roadmap-version-status')).toHaveText('v1');
  expect(await watcher.problems()).toEqual([]);
});
