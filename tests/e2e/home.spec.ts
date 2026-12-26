import { expect, test, type Page } from '@playwright/test';
import { FIXTURE_SOURCE_COUNT } from '../helpers/fixture-library.ts';
import { expectNoAxeViolations, openRepoZip, watchPage } from './helpers.ts';

// 2단계(첫 화면): 로드맵 개요, 데이터베이스 구조 요약, 저장 상태와 작업 보관, 토막상식 한 바퀴

async function loadFixture(page: Page): Promise<void> {
  await openRepoZip(page);
  await expect(page.getByTestId('load-result')).toContainText(`파일 ${FIXTURE_SOURCE_COUNT}개를 열었습니다`);
}

test('로드맵 개요는 단계 블록과 판·문제 수를 보이고, 단계를 누르면 편집기가 그 단계를 60%로 엽니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadFixture(page);
  await page.goto('./');
  const meta = page.getByTestId('overview-meta');
  await expect(meta).toContainText('판 v1');
  await expect(meta).toContainText('문제 1(오류 1 · 경고 0)');
  await expect(meta).not.toContainText('고치는 중');
  const bu = page.getByTestId('overview-phase-bu');
  await expect(bu).toContainText('비즈니스 이해');
  await expect(bu).toContainText('작업 1');
  await expect(page.getByTestId('overview-problems-bu')).toContainText('문제 1');
  await expect(bu.locator('.rmo-dot')).toHaveCount(1);
  const du = page.getByTestId('overview-phase-du');
  await expect(du).toContainText('판단 1');
  await expect(du).toContainText('작성 중 페이지 1');
  await expect(du).toHaveAccessibleName(/^2단계 데이터 이해 ?, 작업 1 ?, 판단 1 ?, 작성 중 페이지 1 ?, 로드맵 편집기에서 이 단계로 가기$/);
  await expect(page.getByTestId('overview-back')).toContainText('데이터 이해 → 비즈니스 이해');
  await expectNoAxeViolations(page);

  await du.click();
  await expect(page).toHaveURL(/#\/roadmap\?focus=phase-du$/);
  const editor = page.getByTestId('roadmap-editor');
  await expect(editor.getByRole('button', { name: /^지금 60%/ })).toBeVisible();
  await expect(editor.locator('[data-node="phase-du"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await watcher.problems()).toEqual([]);
});

test('데이터베이스 구조 요약은 사이트와 같은 기준으로 세고, 펼친 목록에서 페이지를 열 수 있습니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadFixture(page);
  await page.goto('./');
  await expect(page.getByTestId('kbs-total')).toHaveText('2');
  await expect(page.getByTestId('kbs-body')).toHaveText('2');
  await expect(page.getByTestId('kbs-hubs')).toHaveText('0');

  // 작성 현황(사이트 지식 베이스 첫 화면의 보드와 같은 기준)
  await expect(page.getByTestId('kbs-status-draft')).toContainText('작성 중 1개');
  await expect(page.getByTestId('kbs-status-review')).toContainText('검수 중 0개');
  await expect(page.getByTestId('kbs-status-published')).toContainText('공개 1개');
  await page.getByTestId('kbs-status-published').locator('summary').click();
  await expect(page.getByTestId('kbs-status-published').getByRole('link', { name: '데이터 유형' })).toBeVisible();
  await expectNoAxeViolations(page);

  // 탭은 화살표로 옮깁니다(ARIA 탭 패턴).
  const statusTab = page.getByRole('tab', { name: '작성 현황' });
  await statusTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: '컬렉션' })).toBeFocused();
  await expect(page.getByRole('tab', { name: '컬렉션' })).toHaveAttribute('aria-selected', 'true');
  const step = page.getByTestId('kbs-collection-step');
  await expect(step).toContainText('작업 단계 1쪽');
  await expect(step).toContainText('사이트 목록 1');
  // 이론 목록은 공개·검수 중만 보이므로 작성 중이 아닌 1쪽이 사이트 목록에 보입니다.
  await expect(page.getByTestId('kbs-collection-theory')).toContainText('사이트 목록 1');

  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('kbs-phase-du')).toContainText('데이터 이해 1개');
  await expect(page.getByTestId('kbs-phase-bu')).toContainText('비즈니스 이해 0개');

  await page.keyboard.press('End');
  const links = page.getByTestId('kbs-links');
  await expect(links).toContainText('관계 속성');
  await expect(links).toContainText('1개');
  await expect(links).toContainText('본문 페이지 링크');
  await expectNoAxeViolations(page);

  // 펼친 목록의 페이지는 데이터베이스 편집기에서 열립니다.
  await page.keyboard.press('Home');
  await page.getByTestId('kbs-status-draft').locator('summary').click();
  await page.getByTestId('kbs-status-draft').getByRole('link', { name: '데이터 탐색' }).click();
  await expect(page).toHaveURL(/#\/db\?open=du-explore-data$/);
  await expect(page.locator('.obs-inline-title')).toHaveText('데이터 탐색');
  expect(await watcher.problems()).toEqual([]);
});

test('저장 상태와 작업 보관: 원문 보관소의 내용과 마지막 내보낸 때를 보이고, 상태 표시줄도 같은 상태입니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadFixture(page);
  await page.goto('./');
  await expect(page.getByTestId('save-status')).toBeVisible();
  await expect(page.getByTestId('store-contents')).toContainText('원본 묶음 1개(최근 5개까지, 편집 묶음이 쓰는 기준은 더 남김) · 편집 묶음 0개 · 초안 0개');
  await expect(page.getByTestId('archive-last')).toContainText('아직 내보낸 적 없음');
  await expect(page.getByTestId('archive-reminder')).toHaveCount(0);
  const label = (await page.getByTestId('save-status').locator('.chip').innerText()).replace(/^[✓▲⊗]\s*/, '');
  await expect(page.getByTestId('status-storage')).toContainText(`저장: ${label}`);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '작업 보관 파일 내보내기' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.zip$/);
  await expect(page.getByTestId('archive-last')).toContainText('방금');

  await page.goto('./#/roadmap');
  await expect(page.getByTestId('roadmap-save-status')).toContainText(`저장: ${label}`);
  await page.goto('./#/db');
  await expect(page.getByTestId('db-save-status')).toContainText(`저장: ${label}`);
  expect(await watcher.problems()).toEqual([]);
});

test('토막상식 60개는 한 바퀴 안에서 겹치지 않고, 다음 바퀴의 첫 글은 직전 글과 다릅니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await page.goto('./');
  const tip = page.getByTestId('tip-card');
  const next = tip.getByRole('button', { name: '다른 토막상식' });
  await expect(page.getByTestId('tip-position')).toContainText('1 / 60 · 1바퀴째');
  const seen: string[] = [(await page.getByTestId('tip-headline').getAttribute('data-tip-id'))!];
  for (let i = 2; i <= 60; i++) {
    await next.click();
    await expect(page.getByTestId('tip-position')).toContainText(`${i} / 60`);
    seen.push((await page.getByTestId('tip-headline').getAttribute('data-tip-id'))!);
  }
  expect(new Set(seen).size).toBe(60);

  const round = page.getByTestId('tip-round');
  await round.locator('summary').click();
  await expect(page.getByTestId('tip-round-seen')).toHaveText('60');
  await expect(page.getByTestId('tip-round-repeated')).toHaveText('0');
  await expect(page.getByTestId('tip-round-list').locator('li')).toHaveCount(60);
  await expectNoAxeViolations(page);

  await next.click();
  await expect(page.getByTestId('tip-position')).toContainText('1 / 60 · 2바퀴째');
  const firstOfNext = await page.getByTestId('tip-headline').getAttribute('data-tip-id');
  expect(firstOfNext).not.toBe(seen[59]);
  await expect(page.getByTestId('tip-round-seen')).toHaveText('1');
  expect(await watcher.problems()).toEqual([]);
});

test('로드맵 편집기의 작업 공간 색은 어둡게가 기본이고, 밝게·시스템 설정 따르기로 바꾸면 이 브라우저에 남습니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadFixture(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  await expect(editor).toHaveAttribute('data-theme', 'dark');

  const viewMenu = editor.getByRole('menuitem', { name: '보기', exact: true });
  await viewMenu.click();
  const menu = editor.getByRole('menu', { name: '보기' });
  await expect(menu.getByRole('menuitemradio', { name: /어두운 작업 공간/ })).toHaveAttribute('aria-checked', 'true');
  await menu.getByRole('menuitemradio', { name: /밝은 작업 공간/ }).click();
  await expect(editor).toHaveAttribute('data-theme', 'light');
  await expectNoAxeViolations(page);

  // 명령 팔레트도 밝은 색으로 뜹니다.
  await editor.getByTestId('roadmap-canvas').focus();
  await page.keyboard.press('ControlOrMeta+p');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  await expect(palette).toHaveClass(/palette-light/);
  await expectNoAxeViolations(page);
  await page.keyboard.press('Escape');

  await page.reload();
  await expect(page.getByTestId('roadmap-editor')).toHaveAttribute('data-theme', 'light');

  await viewMenu.click();
  await menu.getByRole('menuitemradio', { name: /시스템 설정 따르기/ }).click();
  await expect(editor).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(editor).toHaveAttribute('data-theme', 'dark');
  expect(await watcher.problems()).toEqual([]);
});

test('로드맵 캔버스의 확대·축소 키는 =와 -이고, 브라우저 확대 키(Ctrl/⌘와 함께)는 가로채지 않습니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadFixture(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const zoom = (value: number) => editor.getByRole('button', { name: new RegExp(`^지금 ${value}%`) });
  await editor.getByRole('button', { name: '100%로' }).first().click();
  await expect(zoom(100)).toBeVisible();
  await editor.getByTestId('roadmap-canvas').focus();
  await page.keyboard.press('Equal');
  await expect(zoom(125)).toBeVisible();
  await page.keyboard.press('Minus');
  await page.keyboard.press('Minus');
  await expect(zoom(75)).toBeVisible();
  // Ctrl/⌘+= 는 편집기가 처리하지 않으므로 캔버스 확대가 그대로입니다.
  const prevented = await page.evaluate(() => {
    const event = new KeyboardEvent('keydown', { key: '=', code: 'Equal', ctrlKey: true, metaKey: true, bubbles: true, cancelable: true });
    document.querySelector('[data-testid="roadmap-canvas"]')!.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await expect(zoom(75)).toBeVisible();
  expect(await watcher.problems()).toEqual([]);
});
