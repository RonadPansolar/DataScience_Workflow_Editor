import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { expectClearControls, expectNoAxeViolations, expectNoPageScroll, watchPage } from './helpers.ts';
import { createBundle, extensionFiles, loadRoadmapLibrary, methodFiles, openProblems, slottedRoadmap } from './roadmap-helpers.ts';

// 레시피 화면(정책안 10절, 14.5, 15.11): 만들기, 고르기, 조합 수, 순서와 뺀 작업, 되돌리기, 가져오기, 반영 zip.

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const fold = (name: string) => `[data-fold^="${name}"] > summary`;

test('레시피를 만들어 방법을 고르고, 조합을 정하고, 반영 zip과 시퀀스 파일로 주고받는다', async ({ page }) => {
  const watcher = await watchPage(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles(), slottedRoadmap()]);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const screens = editor.getByRole('group', { name: '화면', exact: true });
  const right = editor.getByRole('region', { name: '오른쪽 패널' });

  // 1) 만들기: 비어 있는 목록 → 창 → 작성 화면. 목록에서는 오른쪽 패널이 없고, 열면 요약이 보입니다.
  await screens.getByRole('button', { name: '레시피' }).click();
  const list = page.getByTestId('recipes');
  await expect(list).toContainText('아직 레시피가 없습니다');
  await expect(right).toHaveCount(0);
  await list.getByRole('button', { name: '레시피 만들기' }).click();
  const dialog = page.getByTestId('recipe-dialog');
  await expect(dialog.getByTestId('dialog-reason')).toContainText('제목');
  await dialog.getByTestId('recipe-title').fill('고객 이탈 예측 기본 실험');
  await dialog.getByTestId('recipe-id').fill('recipe-churn-test');
  await expectNoAxeViolations(page);
  await dialog.getByRole('button', { name: '레시피 만들기' }).click();
  const composer = page.getByTestId('recipe-composer');
  const panel = right.getByTestId('recipe-panel');
  await expect(composer).toContainText('고칠 것 1');
  await expect(panel).toContainText('mo-build-model 제목');
  await expect(panel).not.toContainText(/단계 s\d/);

  // 2) 고르기: 부적합한 방법은 고를 수 없고, 둘을 고르면 나란히 비교가 됩니다.
  const slot = composer.locator('[data-slot]');
  await expect(slot).toHaveCount(1);
  await expect(slot.getByRole('checkbox', { name: /^랜덤 포레스트/ })).toBeDisabled();
  await slot.getByRole('checkbox', { name: /^로지스틱 회귀/ }).check();
  await slot.getByRole('checkbox', { name: /KNN/ }).check();
  await expect(composer).toContainText('반영할 수 있음');
  await expect(slot.getByRole('button', { name: '나란히 비교' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByTestId('recipe-count')).toContainText('2번 실행');

  // 3) 맥락의 조언을 넣고, 같은 방법을 다른 값으로 하나 더 견줍니다.
  await composer.locator(fold('recipe-basics')).click();
  await composer.getByRole('checkbox', { name: '범주 불균형' }).check();
  const card = slot.locator('[data-fold^="recipe-option"]').first();
  await expect(card).toContainText('권하는 값 1');
  await card.locator('summary').click();
  await card.getByRole('button', { name: /balanced 넣기$/ }).click();
  await expect(card.locator('summary')).toContainText('balanced');
  await card.getByRole('button', { name: '다른 값으로 하나 더 견주기' }).click();
  await expect(slot.locator('[data-fold^="recipe-option"]')).toHaveCount(3);
  await expect(panel.getByTestId('recipe-count')).toContainText('3번 실행');
  await panel.getByRole('textbox', { name: '시드' }).fill('1, 2');
  await expect(panel.getByTestId('recipe-count')).toContainText('6번 실행');
  await panel.getByRole('button', { name: '골라서 견주기' }).click();
  await panel.getByRole('group', { name: '고른 조합' }).getByRole('checkbox').last().uncheck();
  await expect(panel.getByTestId('recipe-count')).toContainText('4번 실행');
  await expectClearControls(page, '레시피 작성');
  await expectNoAxeViolations(page);
  await expectNoPageScroll(page, '레시피 작성');

  // 4) 글자 칸: 가운데를 고치다 멈춰도 커서가 그 자리에 있습니다.
  const title = composer.getByRole('textbox', { name: '제목' });
  await title.focus();
  await page.keyboard.press('Home');
  await page.keyboard.type('첫 ');
  await page.waitForTimeout(900);
  expect(await title.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe(2);
  await title.blur();
  await expect(composer.getByRole('heading', { level: 2 })).toHaveText('첫 고객 이탈 예측 기본 실험');
  await composer.locator(fold('recipe-basics')).click();

  // 5) 순서와 빼기: 단계를 넘는 옮기기는 까닭을 알리고, 필수 작업은 까닭을 적어야 뺍니다.
  const step = (id: string) => composer.locator('[data-step]', { has: page.getByRole('heading', { name: `${id} 제목` }) });
  await step('mo-select-modeling-techniques').getByRole('button', { name: '순서·메모' }).click();
  await page.getByRole('button', { name: '위로', exact: true }).click();
  await expect(page.getByText(/단계의 순서.*바꾸지 않습니다/).first()).toBeVisible();
  await step('mo-assess-model').getByRole('button', { name: '순서·메모' }).click();
  await page.getByRole('button', { name: '빼기…' }).click();
  const reason = page.getByTestId('recipe-step-dialog');
  await expect(reason.getByTestId('dialog-reason')).toContainText('까닭');
  await reason.getByRole('textbox').fill('비교는 다음 실험에서 합니다');
  await reason.getByRole('button', { name: '빼기', exact: true }).click();
  await expect(step('mo-assess-model').getByRole('button', { name: '순서·메모' })).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(step('mo-assess-model').getByRole('button', { name: '순서·메모' })).toBeVisible();

  // 6) 목록: 복제하고, 문제가 난 레시피는 문제 목록에서 바로 엽니다.
  await composer.getByRole('button', { name: '목록' }).click();
  await list.getByRole('button', { name: '더 보기' }).click();
  await list.getByRole('button', { name: /^복제/ }).click();
  await expect(dialog.getByTestId('recipe-id')).toHaveValue('recipe-churn-test-2');
  await dialog.getByTestId('recipe-id').fill('recipe-churn-copy');
  await dialog.getByRole('button', { name: '복제하기' }).click();
  for (const name of [/^로지스틱 회귀 △/, /KNN/]) await slot.getByRole('checkbox', { name }).uncheck();
  await expect(composer).toContainText('고칠 것 1');
  await composer.getByRole('button', { name: '목록' }).click();
  await expect(list.getByRole('row')).toHaveCount(3);
  await expectClearControls(page, '레시피 목록');
  await expectNoAxeViolations(page);
  const problems = await openProblems(page);
  await problems.getByRole('button', { name: /\[Q-3\]/ }).click();
  await expect(composer.getByRole('heading', { level: 2 })).toHaveText('첫 고객 이탈 예측 기본 실험 사본');
  // 고칠 것이 있으면 편집 묶음의 그 파일 줄에도 보입니다.
  await page.goto('./#/bundle');
  await expect(page.getByRole('row', { name: /recipe-churn-copy/ })).toContainText('차단 1');
  await page.goto('./#/roadmap');
  await screens.getByRole('button', { name: '레시피' }).click();
  await list.getByRole('button', { name: '첫 고객 이탈 예측 기본 실험 사본' }).click();
  await composer.getByRole('button', { name: '더 보기' }).click();
  await composer.getByRole('button', { name: '지우기', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /지우기/ }).last().click();
  await expect(list.getByRole('row')).toHaveCount(2);

  // 7) 밝은 작업 공간
  await editor.getByRole('menuitem', { name: '보기' }).click();
  await page.getByRole('menuitemradio', { name: /밝은 작업 공간/ }).click();
  await list.getByRole('button', { name: '첫 고객 이탈 예측 기본 실험' }).click();
  await expectNoAxeViolations(page);

  // 8) 반영 zip: 레시피 파일과 CHANGELOG. "어휘·레시피" 줄은 다듬을 수 있습니다(21.1).
  await page.goto('./#/bundle');
  const line = page.getByTestId('changelog-extension-line');
  await expect(line).toHaveValue('레시피 recipe-churn-test 추가');
  await expect(page.getByTestId('changelog-line')).toHaveCount(0);
  await line.fill('첫 레시피로 고객 이탈 예측을 더했습니다');
  await page.getByRole('button', { name: '한 줄 저장' }).click();
  await expect(line).toHaveValue('첫 레시피로 고객 이탈 예측을 더했습니다');
  await expectNoAxeViolations(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-applicable').click()]);
  const zip = await readChangeBundle(new Uint8Array(readFileSync((await download.path())!)), pkg.version);
  expect([...zip.files.keys()].sort()).toEqual(['content/roadmap/CHANGELOG.md', 'content/roadmap/recipes/recipe-churn-test.json']);
  expect(zip.manifest.commit).toContain('add recipe-churn-test.json');
  const text = (path: string) => new TextDecoder().decode(zip.files.get(path));
  expect(text('content/roadmap/CHANGELOG.md').match(/첫 레시피로 고객 이탈 예측을 더했습니다/g)).toHaveLength(1);
  const recipe = JSON.parse(text('content/roadmap/recipes/recipe-churn-test.json')) as { title: string; comparison: { strategy: string; seeds: number[]; combinations: unknown[] } };
  expect(recipe).toMatchObject({ title: '첫 고객 이탈 예측 기본 실험', contexts: ['imbalanced'], comparison: { strategy: 'selected', seeds: [1, 2] } });
  expect(recipe.comparison.combinations).toHaveLength(2);

  // 9) 작업자의 시퀀스 파일을 레시피로 가져옵니다(10.1).
  await page.goto('./#/roadmap');
  await screens.getByRole('button', { name: '레시피' }).click();
  await list.getByRole('button', { name: '시퀀스 파일 가져오기' }).click();
  const input = dialog.getByTestId('sequence-drop').locator('input[type=file]');
  await input.setInputFiles({ name: 'wrong.json', mimeType: 'application/json', buffer: Buffer.from('{"kind":"dsl.roadmap-edit"}') });
  await expect(dialog.getByRole('alert')).toContainText('실험 시퀀스 파일');
  const sequence = { ...recipe, kind: 'dsl.sequence', id: 'seq-01JF8K2T6Y3Q', title: '내 이탈 실험', createdAt: '2026-12-27', basedOn: { roadmap: 'crisp-dm', roadmapVersion: 1, recipe: 'recipe-churn-test' } };
  await input.setInputFiles({ name: 'mine.dsl-sequence.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sequence)) });
  await expect(dialog.getByTestId('recipe-title')).toHaveValue('내 이탈 실험');
  // id는 복제한 레시피의 이름에 번호를 붙여 제안하고, 고칠 수 있습니다(32-1).
  await expect(dialog.getByTestId('recipe-id')).toHaveValue('recipe-churn-test-2');
  await expect(dialog.getByRole('button', { name: '레시피로 가져오기' })).toBeEnabled();
  await expectNoAxeViolations(page);
  await dialog.getByTestId('recipe-id').fill('recipe-worker-churn');
  await expect(dialog.getByTestId('recipe-id')).toHaveValue('recipe-worker-churn');
  await dialog.getByRole('button', { name: '레시피로 가져오기' }).click();
  await expect(composer.getByRole('heading', { level: 2 })).toHaveText('내 이탈 실험');
  await expect(panel.getByTestId('recipe-count')).toContainText('4번 실행');

  expect(await watcher.problems()).toEqual([]);
});

test('고칠 파라미터가 없는 방법에는 "다른 값으로 하나 더 견주기"를 보이지 않는다', async ({ page }) => {
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles(), slottedRoadmap()]);
  await createBundle(page);
  await page.goto('./#/roadmap');
  await page.getByRole('group', { name: '화면', exact: true }).getByRole('button', { name: '레시피' }).click();
  await page.getByTestId('recipes').getByRole('button', { name: '레시피 만들기' }).click();
  const dialog = page.getByTestId('recipe-dialog');
  await dialog.getByTestId('recipe-title').fill('숫자 변수 실험');
  await dialog.getByTestId('recipe-id').fill('recipe-numeric');
  await dialog.getByRole('combobox', { name: /^데이터/ }).selectOption({ value: 'numeric' });
  await dialog.getByRole('button', { name: '레시피 만들기' }).click();
  const slot = page.getByTestId('recipe-composer').locator('[data-slot]');
  const again = (name: string) => slot.locator('[data-fold^="recipe-option"]').filter({ hasText: name });
  await slot.getByRole('checkbox', { name: /^랜덤 포레스트/ }).check();
  await again('랜덤 포레스트').locator('summary').click();
  await expect(again('랜덤 포레스트')).toContainText('고칠 파라미터가 없습니다');
  await expect(again('랜덤 포레스트').getByRole('button')).toHaveCount(0);
  await slot.getByRole('checkbox', { name: /KNN/ }).check();
  await again('KNN').locator('summary').click();
  await expect(again('KNN').getByRole('button', { name: '다른 값으로 하나 더 견주기' })).toBeVisible();
});

test('"고칠 것"에 커서를 올리면 바로 아래에 까닭과 할 일이 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles(), slottedRoadmap()]);
  await createBundle(page);
  await page.goto('./#/roadmap');
  await page.getByRole('group', { name: '화면', exact: true }).getByRole('button', { name: '레시피' }).click();
  await page.getByTestId('recipes').getByRole('button', { name: '레시피 만들기' }).click();
  const dialog = page.getByTestId('recipe-dialog');
  await dialog.getByTestId('recipe-title').fill('고객 이탈 예측 기본 실험');
  await dialog.getByTestId('recipe-id').fill('recipe-churn-test');
  await dialog.getByRole('button', { name: '레시피 만들기' }).click();
  const composer = page.getByTestId('recipe-composer');
  const state = composer.getByTestId('recipe-state');
  const box = composer.getByRole('tooltip');
  await expect(state).toHaveText(/고칠 것 1/);

  // 0.5초가 지나야 보이고, 문구 바로 아래에 뜹니다. 상자로 커서를 옮겨도 남아 있습니다.
  await state.hover();
  await page.waitForTimeout(200);
  await expect(box).toBeHidden();
  await expect(box).toBeVisible();
  await expect(box).toContainText('아직 고르지 않았습니다');
  await expect(box).toContainText('1개 이상 켜세요');
  const [label, under] = [(await state.boundingBox())!, (await box.boundingBox())!];
  expect(under.y - (label.y + label.height)).toBeGreaterThanOrEqual(0);
  expect(under.y - (label.y + label.height)).toBeLessThan(12);
  expect(Math.abs(under.x - label.x)).toBeLessThan(2);
  await expectNoAxeViolations(page);
  await box.hover();
  await page.waitForTimeout(400);
  await expect(box).toBeVisible();
  await page.mouse.move(700, 850);
  await expect(box).toBeHidden();

  // 누르거나 키보드로 옮겨 가면 기다리지 않고, Esc로 닫습니다.
  await state.click();
  await expect(box).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  await expectClearControls(page, '레시피 상태');

  // 목록에서도 같은 상자가 보이고, 고르고 나면 문구가 바뀝니다.
  await composer.getByRole('button', { name: '목록' }).click();
  const list = page.getByTestId('recipes');
  await list.getByTestId('recipe-state').hover();
  await expect(list.getByRole('tooltip')).toContainText('아직 고르지 않았습니다');
  await expectClearControls(page, '레시피 목록');
  await list.getByRole('button', { name: '고객 이탈 예측 기본 실험', exact: true }).click();
  await composer.locator('[data-slot]').getByRole('checkbox', { name: /^로지스틱 회귀/ }).check();
  await expect(composer).toContainText('반영할 수 있음');
  await expect(state).toHaveCount(0);
});

test('"더 보기"의 목록은 스크롤하지 않아도 모두 보이고 눌린다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles(), slottedRoadmap()]);
  await createBundle(page);
  await page.goto('./#/roadmap');
  await page.getByRole('group', { name: '화면', exact: true }).getByRole('button', { name: '레시피' }).click();
  const list = page.getByTestId('recipes');
  await list.getByRole('button', { name: '레시피 만들기' }).click();
  const dialog = page.getByTestId('recipe-dialog');
  await dialog.getByTestId('recipe-title').fill('고객 이탈 예측 기본 실험');
  await dialog.getByTestId('recipe-id').fill('recipe-churn-test');
  await dialog.getByRole('button', { name: '레시피 만들기' }).click();
  const composer = page.getByTestId('recipe-composer');
  await expect(composer).toBeVisible();

  /** 열린 목록의 단추가 모두 창 안에 있고, 그 자리를 눌렀을 때 다른 것에 가리지 않는지 봅니다. */
  const hidden = () =>
    page.locator('.more-panel').evaluate((panel) =>
      [...panel.querySelectorAll('button')].filter((button) => {
        const box = button.getBoundingClientRect();
        return [box.top + 2, box.bottom - 2].some((y) => !button.contains(document.elementFromPoint(box.left + box.width / 2, y)));
      }).map((button) => button.textContent),
    );

  // 목록에 레시피가 하나뿐일 때: 표에 스크롤이 생기지 않고 단추 바로 아래에 보입니다.
  await composer.getByRole('button', { name: '목록' }).click();
  const more = list.getByRole('button', { name: '더 보기' });
  await more.click();
  await expect(page.locator('.more-panel').getByRole('button')).toHaveCount(2);
  expect(await hidden()).toEqual([]);
  const wrap = list.getByRole('region', { name: '레시피 표' });
  expect(await wrap.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(0);
  const [button, panel] = [(await more.boundingBox())!, (await page.locator('.more-panel').boundingBox())!];
  expect(Math.abs(panel.y - (button.y + button.height) - 4)).toBeLessThan(2);
  await expectNoAxeViolations(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.more-panel')).toHaveCount(0);
  await expect(more).toBeFocused();

  // 단추가 창 아래쪽에 있으면 위로 펼칩니다. 스크롤하면 단추를 따라가고, 단추가 보이지 않게 되면 닫힙니다.
  await list.getByRole('button', { name: '고객 이탈 예측 기본 실험', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 560 });
  const last = composer.getByRole('button', { name: '순서·메모' }).last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(page.locator('.more-panel').getByRole('button')).toHaveCount(5);
  expect(await hidden()).toEqual([]);
  await composer.evaluate((element) => {
    let box: Element | null = element;
    while (box && !(box.scrollTop > 0)) box = box.parentElement;
    (box ?? element).scrollTop = 0;
  });
  await expect(page.locator('.more-panel')).toHaveCount(0);
});

test('편집 묶음이 없으면 레시피를 볼 수만 있다', async ({ page }) => {
  const recipe = readFileSync(new URL('../../samples/extension/content/roadmap/recipes/recipe-churn-baseline.json', import.meta.url));
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles(), slottedRoadmap(), ['content/roadmap/recipes/recipe-churn-baseline.json', new Uint8Array(recipe)]]);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  await editor.getByRole('group', { name: '화면', exact: true }).getByRole('button', { name: '레시피' }).click();
  const list = page.getByTestId('recipes');
  await expect(list.getByRole('button', { name: '레시피 만들기' })).toBeDisabled();
  await list.locator('[data-recipe] th').getByRole('button').click();
  const composer = page.getByTestId('recipe-composer');
  await expect(composer.locator('[data-slot]').getByRole('checkbox').first()).toBeDisabled();
  await expectClearControls(page, '레시피(읽기)');
  await expectNoAxeViolations(page);
});

test('편집 묶음이 없으면 "더 보기"의 복제·지우기가 흐리게 보이고 눌리지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const recipe = readFileSync('samples/extension/content/roadmap/recipes/recipe-churn-baseline.json');
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles(), slottedRoadmap(), ['content/roadmap/recipes/recipe-churn-baseline.json', new Uint8Array(recipe)]]);
  await page.goto('./#/roadmap');
  await page.getByRole('group', { name: '화면', exact: true }).getByRole('button', { name: '레시피' }).click();
  const list = page.getByTestId('recipes');
  await list.getByRole('button', { name: '더 보기' }).click();
  const items = page.locator('.more-panel').getByRole('button');
  await expect(items).toHaveCount(2);
  for (const item of await items.all()) {
    await expect(item).toBeDisabled();
    await expect(item).toHaveCSS('opacity', '0.5');
  }
  await expectClearControls(page, '읽기 전용 레시피의 더 보기');
  await expectNoAxeViolations(page);
});
