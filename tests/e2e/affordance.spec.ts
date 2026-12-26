import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { utf8 } from '../../src/core/bytes.ts';
import { expectClearControls, expectNoAxeViolations } from './helpers.ts';
import { createBundle, extensionFiles, loadRoadmapLibrary, openProblems } from './roadmap-helpers.ts';

// 화면 규칙(AGENTS.md "화면 만들 때"): 누를 수 있는 것은 어느 화면에서나 누를 수 있게 보입니다.
// 관리자 제보(2026-12-26): 커버리지의 "슬롯 더하기"가 글자처럼 보이고 커서도 바뀌지 않아 단추인 줄 몰랐습니다.

const METHODS = new URL('../../samples/extension/content/kb/methods/', import.meta.url);
const methodFiles = (): [string, Uint8Array][] =>
  readdirSync(METHODS, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.mdx'))
    .map((name) => [`content/kb/methods/${name.replaceAll('\\', '/')}`, utf8(readFileSync(new URL(name, METHODS), 'utf8'))]);

test('모든 화면에서 누를 수 있는 것은 손 모양 커서이고, 무엇을 바꾸는 표 안의 단추에는 테두리가 있다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles()]);
  await expectClearControls(page, '불러오기');
  await page.goto('./#/bundle');
  await expectClearControls(page, '편집 묶음(없음)');
  await createBundle(page);
  await expectClearControls(page, '편집 묶음');
  await page.getByTestId('bundle-more').click();
  await expectClearControls(page, '편집 묶음의 더 보기');
  for (const [path, name] of [
    ['#/', '첫 화면'],
    ['#/source', '원본 묶음'],
    ['#/archive', '작업 보관'],
    ['#/about', '정보'],
  ] as const) {
    await page.goto(`./${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectClearControls(page, name);
  }

  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const screens = editor.getByRole('group', { name: '화면', exact: true });
  await expectClearControls(page, '캔버스');
  await openProblems(page);
  await editor.getByRole('button', { name: '모두 펼치기' }).click();
  await editor.getByRole('region', { name: '왼쪽 패널' }).getByRole('button', { name: /du-explore-data/ }).first().click();
  await expectClearControls(page, '캔버스에서 작업을 고르고 문제 목록을 연 화면');
  await editor.getByRole('menuitem', { name: '편집', exact: true }).click();
  await expectClearControls(page, '메뉴');
  await page.keyboard.press('Escape');

  await screens.getByRole('button', { name: '커버리지' }).click();
  await expectClearControls(page, '커버리지');
  const add = page.getByTestId('coverage').getByRole('button', { name: /^슬롯 더하기/ }).first();
  expect(await add.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe('1px');
  await add.click();
  await expectClearControls(page, '슬롯 더하기 창');
  await page.keyboard.press('Escape');
  await screens.getByRole('button', { name: '어휘' }).click();
  await expectClearControls(page, '어휘');
  await editor.getByRole('button', { name: '왼쪽 패널', exact: true }).click();
  await editor.getByRole('tab', { name: '분류 체계' }).click();
  await editor.getByRole('treeitem', { name: /^로지스틱 회귀 / }).click();
  await expect(page.getByTestId('method-form')).toBeVisible();
  await expectClearControls(page, '방법 속성 폼');
  await expectNoAxeViolations(page);

  await page.goto('./#/db?open=du-explore-data');
  await expect(page.getByTestId('db-editor')).toBeVisible();
  await expectClearControls(page, '데이터베이스 편집기(읽기)');
  await page.goto('./#/db?open=logistic-regression&edit=1');
  await expect(page.getByTestId('page-editor')).toBeVisible();
  await page.getByTestId('editor-more').click();
  await expectClearControls(page, '데이터베이스 편집기(편집)');
  await expectNoAxeViolations(page);
});

test('편집 묶음이 없으면 로드맵 편집기의 주 단추가 다음 할 일로 데려간다', async ({ page }) => {
  await loadRoadmapLibrary(page, extensionFiles());
  await page.goto('./#/roadmap');
  await page.getByTestId('roadmap-editor').getByRole('link', { name: '편집 시작하기' }).click();
  await expect(page.getByTestId('bundle-create')).toBeVisible();
});
