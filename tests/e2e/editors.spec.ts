import { expect, test } from '@playwright/test';
import { FIXTURE_SOURCE_COUNT } from '../helpers/fixture-library.ts';
import { expectNoAxeViolations, openRepoZip, watchPage } from './helpers.ts';
import { openProblems } from './roadmap-helpers.ts';

async function loadFixture(page: import('@playwright/test').Page): Promise<void> {
  await openRepoZip(page);
  await expect(page.getByTestId('load-result')).toContainText(`파일 ${FIXTURE_SOURCE_COUNT}개를 열었습니다`);
}

test('첫 화면은 두 편집기로 가는 큰 단추와 그 아래 오늘의 토막상식을 보입니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await page.goto('./');
  const db = page.getByTestId('open-db-editor');
  const roadmap = page.getByTestId('open-roadmap-editor');
  await expect(db).toContainText('데이터베이스 편집기');
  await expect(roadmap).toContainText('로드맵 편집기');
  const tip = page.getByTestId('tip-card');
  await expect(tip.getByRole('heading', { name: '오늘의 토막상식' })).toBeVisible();
  // 큰 단추가 토막상식보다 위에 있습니다.
  const [dbBox, tipBox] = await Promise.all([db.boundingBox(), tip.boundingBox()]);
  expect(dbBox!.y + dbBox!.height).toBeLessThanOrEqual(tipBox!.y);

  const first = await page.getByTestId('tip-headline').getAttribute('data-tip-id');
  await expect(page.getByTestId('tip-position')).toContainText('1 / 60');
  await tip.getByRole('button', { name: '다른 토막상식' }).click();
  await expect(page.getByTestId('tip-position')).toContainText('2 / 60');
  const second = await page.getByTestId('tip-headline').getAttribute('data-tip-id');
  expect(second).not.toBe(first);
  // 다시 열면 다음 글로 넘어갑니다(차례는 localStorage에 남음).
  await page.reload();
  await expect(page.getByTestId('tip-position')).toContainText('3 / 60');
  const third = await page.getByTestId('tip-headline').getAttribute('data-tip-id');
  expect([first, second]).not.toContain(third);
  expect(await page.evaluate(() => window.localStorage.getItem('dsl-editor:tips'))).toContain(third!);

  await db.click();
  await expect(page.getByTestId('db-editor')).toBeVisible();
  expect(await watcher.problems()).toEqual([]);
});

test('라이브러리가 없어도 두 편집기의 메뉴와 도구를 둘러볼 수 있습니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await page.goto('./#/roadmap');
  await expect(page.getByTestId('roadmap-editor')).toBeVisible();
  await expect(page.getByTestId('roadmap-canvas')).toContainText('아직 불러온 라이브러리가 없습니다.');
  await expect(page.getByRole('menubar', { name: '로드맵 편집기 메뉴' })).toBeVisible();
  await expect(page.getByRole('toolbar', { name: '도구 상자' }).getByRole('button')).toHaveCount(7);
  await expectNoAxeViolations(page);

  await page.goto('./#/db');
  await expect(page.getByTestId('db-editor')).toContainText('아직 불러온 라이브러리가 없습니다.');
  await expectNoAxeViolations(page);
  expect(await watcher.problems()).toEqual([]);
});

test('데이터베이스 편집기: 파일 탐색기, 속성, 개요, 찾기, 도움말', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadFixture(page);
  await page.goto('./#/db');
  const editor = page.getByTestId('db-editor');
  await editor.locator('.obs-tree-folder', { hasText: 'theory' }).click();
  await editor.locator('.obs-tree-folder', { hasText: 'statistics' }).click();
  await editor.getByRole('button', { name: '데이터 유형' }).click();
  await expect(page.locator('.obs-inline-title')).toHaveText('데이터 유형');
  await expect(editor.getByRole('region', { name: '속성' })).toContainText('data-types');
  await expect(editor.getByRole('complementary', { name: '오른쪽 사이드바' })).toContainText('명목형');
  await expect(editor.getByRole('navigation', { name: '열린 페이지' })).toContainText('데이터 유형');
  await expectNoAxeViolations(page);

  await editor.getByRole('button', { name: '찾기', exact: true }).click();
  await expect(page.locator('#obs-search-input')).toBeFocused();
  await page.locator('#obs-search-input').fill('이름');
  await expect(editor.locator('.obs-search-results')).toContainText('데이터 유형');

  // 아주 작은 도움말 단추 → 글·표·코드·수식, 편집 화면 도움말
  await page.getByTestId('db-help-button').click();
  const help = page.getByRole('dialog', { name: '데이터베이스 편집기 도움말' });
  await expect(help).toBeVisible();
  await expect(help.getByRole('navigation', { name: '도움말 차례' }).getByRole('button')).toHaveText([/글 작성/, /표 작성/, /코드 작성/, /수식 작성/, /편집 화면 쓰기/]);
  await expect(help.getByRole('heading', { name: '글 작성', level: 3 })).toBeVisible();
  await expectNoAxeViolations(page);
  await help.getByRole('button', { name: /수식 작성/ }).click();
  await expect(help.getByRole('heading', { name: '수식 작성', level: 3 })).toBeVisible();
  expect(await help.locator('math').count()).toBeGreaterThan(50);
  await help.getByRole('button', { name: /코드 작성/ }).click();
  await help.getByRole('link', { name: '수식 작성' }).first().click();
  await expect(help.getByRole('heading', { name: '수식 작성', level: 3 })).toBeVisible();
  await expect(page).toHaveURL(/#\/db$/);
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();

  await page.goto('./#/db?open=du-explore-data');
  await expect(page.locator('.obs-inline-title')).toHaveText('데이터 탐색');
  expect(await watcher.problems()).toEqual([]);
});

test('로드맵 편집기: 캔버스, 메뉴 막대, 도구 상자, 패널, 명령 팔레트', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadFixture(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const task = editor.locator('[data-node="du-explore-data"]');
  // 이름: 종류·순서 + 보이는 글(공용 노드 부품) + 단계·상태(정책안 17.2). 보이는 글이 이름에 그대로 들어갑니다(WCAG 2.5.3).
  await expect(task).toHaveAccessibleName(/^작업 3\. .*데이터 탐색.*, 데이터 이해 단계/);
  await expect(editor.locator('[data-node="phase-bu"]')).toHaveAccessibleName(/^단계 1\. .*비즈니스 이해.*, 작업 1개/);
  await expectNoAxeViolations(page);

  // 문제: 시험용 로드맵은 단계가 둘뿐(N-3 네 개)이고 페이지가 없는 작업이 하나(N-5). 편집기 검사는 정책안 12.4 전부
  await expect(editor.getByRole('button', { name: '문제 5 목록 보기' })).toBeVisible();
  // 문제 목록은 접혀 있다가 "문제 N"으로 엽니다. 줄을 누르면 그 자리로 갑니다.
  await expect(editor.getByRole('region', { name: '아래 패널' })).toHaveCount(0);
  const bottom = await openProblems(page);
  await expect(bottom).toContainText('bu-goal');
  await expectNoAxeViolations(page);
  await bottom.getByRole('button', { name: /bu-goal/ }).click();
  const right = editor.getByRole('region', { name: '오른쪽 패널' });
  await expect(right).toContainText('bu-goal');

  // 개요에서 고르면 캔버스 가운데로 옮기고, 노드를 누르면 속성이 보입니다.
  const left = editor.getByRole('region', { name: '왼쪽 패널' });
  await left.getByRole('button', { name: '모두 펼치기' }).click();
  await left.getByRole('button', { name: /데이터 탐색/ }).click();
  await bottom.getByRole('button', { name: '아래 패널 접기' }).click();
  await expect(bottom).toHaveCount(0);
  await task.click();
  await expect(task).toHaveAttribute('aria-pressed', 'true');
  await expect(right).toContainText('작업 · 데이터 이해');
  await expect(right.getByRole('heading', { name: '데이터 탐색' })).toBeVisible();
  await expect(right).toContainText('content/kb/steps/du/du-explore-data.mdx');

  // 메뉴 막대: 키보드로 열고 닫기
  const viewMenu = editor.getByRole('menuitem', { name: '보기', exact: true });
  await viewMenu.click();
  const menu = editor.getByRole('menu', { name: '보기' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { name: /편집 모드/ })).toHaveAttribute('aria-checked', 'true');
  await expect(menu.getByRole('menuitemradio', { name: /비교 모드/ })).toHaveAttribute('aria-disabled', 'true');
  // 누른 단추에 포커스를 주지 않는 브라우저(Safari)도 있어, 키보드로 다시 엽니다.
  await viewMenu.click();
  await expect(menu).toBeHidden();
  await viewMenu.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitemradio', { name: /편집 모드/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(editor.getByRole('menu', { name: '도구' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('menu')).toHaveCount(0);
  await expect(editor.getByRole('menuitem', { name: '도구', exact: true })).toBeFocused();

  // 도구 상자: 지금 쓸 수 없는 일은 까닭을 알려 줍니다(편집 묶음이 없으면 고칠 수 없음).
  const toolbox = editor.getByRole('toolbar', { name: '도구 상자' });
  await toolbox.getByRole('button', { name: '판단 더하기' }).click({ force: true });
  await expect(page.getByRole('region', { name: '알림' })).toContainText('판단 더하기: 편집 묶음이 없습니다');
  // 고르기와 화면 이동은 늘 되는 기본 동작이라 도구 상자에 없습니다.
  await expect(toolbox.getByRole('button', { name: /선택|화면 이동/ })).toHaveCount(0);
  await toolbox.getByRole('button', { name: '흐름 보기' }).hover();
  await expect(page.getByRole('tooltip').filter({ hasText: '진행 흐름' })).toBeVisible();

  // 한 글자 단축키는 캔버스에 포커스가 있을 때만: G는 격자 보기를 켭니다.
  const view = editor.getByRole('group', { name: '격자와 미니맵' });
  const grid = view.getByRole('button', { name: '격자 보기' });
  await expect(grid).toHaveAttribute('aria-pressed', 'false');
  await editor.getByTestId('roadmap-canvas').focus();
  await page.keyboard.press('g');
  await expect(grid).toHaveAttribute('aria-pressed', 'true');

  // 명령 팔레트: 초성으로 찾기
  await page.keyboard.press('ControlOrMeta+p');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox').fill('ㅁㄴㅁ');
  await expect(palette.getByRole('option').first()).toContainText('미니맵');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(view.getByRole('button', { name: '미니맵' })).toHaveAttribute('aria-pressed', 'true');
  await expectNoAxeViolations(page);
  await view.getByRole('button', { name: '미니맵' }).click();

  await task.click();
  await right.getByRole('button', { name: '제목·설명·본문 고치기' }).click();
  await expect(page.locator('.obs-inline-title')).toHaveText('데이터 탐색');
  expect(await watcher.problems()).toEqual([]);
});
