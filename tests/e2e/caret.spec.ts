import { expect, test, type Locator, type Page } from '@playwright/test';
import { watchPage } from './helpers.ts';
import { createBundle, expectEditable, extensionFiles, loadRoadmapLibrary, methodFiles } from './roadmap-helpers.ts';

// 치는 동안 저장되는 입력칸: 저장된 값이 돌아와도 커서가 그 자리에 있고 그사이 친 글자가 사라지지 않습니다.

const stateOf = (field: Locator) => field.evaluate((element) => ({ text: (element as HTMLInputElement).value, at: (element as HTMLInputElement).selectionStart }));
const caretTo = (field: Locator, at: number) =>
  field.evaluate((element, position) => {
    (element as HTMLInputElement).focus();
    (element as HTMLInputElement).setSelectionRange(position, position);
  }, at);

/** 글 가운데를 고치며 저장(0.5초)이 겹치도록 띄엄띄엄 칩니다. */
async function typeInMiddle(page: Page, field: Locator) {
  await field.fill('가나다라마바사');
  await field.blur();
  await page.waitForTimeout(900);
  await caretTo(field, 3);
  await page.keyboard.press('Space');
  await page.waitForTimeout(1200);
  expect(await stateOf(field)).toEqual({ text: '가나다 라마바사', at: 4 });
  for (const key of ['a', 'b', 'c', 'd']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(540);
  }
  await page.waitForTimeout(900);
  expect(await stateOf(field)).toEqual({ text: '가나다 abcd라마바사', at: 8 });
}

test('글 가운데를 고치다 멈춰도 커서가 맨 뒤로 가지 않는다', async ({ page, browserName }) => {
  test.setTimeout(120_000);
  const watcher = await watchPage(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles()]);
  await createBundle(page);
  await page.goto('./#/roadmap');
  await expectEditable(page);
  const editor = page.getByTestId('roadmap-editor');
  const right = editor.getByRole('region', { name: '오른쪽 패널' });
  const screens = editor.getByRole('group', { name: '화면', exact: true });

  // 1) 판단 노드의 제목과 설명
  await editor.locator('[data-node="dec-model-ok"]').click();
  await typeInMiddle(page, right.getByRole('textbox', { name: '제목' }));
  await typeInMiddle(page, right.getByRole('textbox', { name: '설명' }));

  // 2) 다듬는 칸(id): 가운데에 친 대문자가 소문자로 바뀌어도 커서는 그 자리
  await screens.getByRole('button', { name: '커버리지' }).click();
  await page.getByTestId('coverage').getByRole('button', { name: /^슬롯 더하기.*mo-build-model/ }).click();
  const dialog = page.getByTestId('slot-new-dialog');
  await dialog.getByRole('button', { name: /^학습 알고리즘/ }).click();
  const id = dialog.getByTestId('slot-id');
  await id.fill('abcdef');
  await caretTo(id, 3);
  await page.keyboard.press('Shift+X');
  await page.keyboard.press('y');
  expect(await stateOf(id)).toEqual({ text: 'abcxydef', at: 5 });
  await dialog.getByLabel(/^지도학습/).check();
  await dialog.getByRole('button', { name: '슬롯 더하기', exact: true }).click();

  // 3) 슬롯의 제목과 설명
  const panel = right.getByTestId('slot-panel');
  const description = panel.getByRole('textbox', { name: '설명' });
  await typeInMiddle(page, panel.getByRole('textbox', { name: '제목' }));
  await typeInMiddle(page, description);

  // 4) 한글 조합: 앞에 친 것이 저장되는 동안 조합 중인 글자가 끊기지 않습니다.
  if (browserName === 'chromium') {
    const ime = await page.context().newCDPSession(page);
    await caretTo(description, 3);
    await page.keyboard.press('Space');
    for (const text of ['ㅎ', '하', '한']) {
      await ime.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
      await page.waitForTimeout(350);
    }
    await ime.send('Input.insertText', { text: '한' });
    await page.waitForTimeout(1200);
    expect(await stateOf(description)).toEqual({ text: '가나다 한 abcd라마바사', at: 5 });
  }

  // 5) 칸을 떠나 되돌리면 저장된 앞 값이 보입니다.
  const typed = (await stateOf(description)).text;
  await editor.getByRole('button', { name: '되돌리기' }).click();
  await expect(description).not.toHaveValue(typed);
  await editor.getByRole('button', { name: '다시 하기' }).click();
  await expect(description).toHaveValue(typed);
  expect(await watcher.problems()).toEqual([]);
});
