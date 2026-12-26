import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations, openFold, watchPage } from './helpers.ts';
import { createBundle, extensionFiles, loadRoadmapLibrary } from './roadmap-helpers.ts';

// 분류 체계와 방법 속성(정책안 8.5~8.7, 14.5, 15.11): 방법군 둘과 방법 하나를 만들어 속성을 채우고, 옮기고, 되돌리고,
// 데이터베이스 편집기와 나눠 고치는 자리(2.2)를 확인합니다.

async function addNode(page: Page, button: string, values: { title: string; id: string; description: string; parent?: string; problem?: string }) {
  const panel = page.getByTestId('taxonomy-panel');
  await panel.getByRole('button', { name: button, exact: true }).click();
  const dialog = page.getByTestId('taxonomy-new-dialog');
  if (values.parent !== undefined) await dialog.getByTestId('taxonomy-parent').selectOption(values.parent);
  await dialog.getByTestId('taxonomy-title').fill(values.title);
  await dialog.getByTestId('taxonomy-id').fill(values.id);
  await dialog.getByTestId('taxonomy-description').fill(values.description);
  if (values.problem) await dialog.getByTestId('taxonomy-problem').selectOption(values.problem);
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test('첫 방법군과 방법을 만들고 속성을 채운 뒤, 옮기고 되돌리고, 데이터베이스 편집기로 이어진다', async ({ page }) => {
  const watcher = await watchPage(page);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await loadRoadmapLibrary(page, extensionFiles());
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  await editor.getByRole('tab', { name: '분류 체계' }).click();
  const panel = page.getByTestId('taxonomy-panel');
  await expect(panel).toContainText('아직 방법군이 없습니다');

  // 1) 방법군 → 하위 방법군 → 방법. 새로 만든 것을 고르므로 다음 것은 그 안에 들어갑니다.
  await addNode(page, '방법군 더하기', { title: '분류', id: 'classification', description: '정해진 범주를 맞히는 방법입니다' });
  const tree = panel.getByRole('tree');
  await expect(tree.getByRole('treeitem', { name: /^분류 / })).toHaveAttribute('aria-selected', 'true');
  await addNode(page, '방법군 더하기', { title: '전처리', id: 'preprocessing', description: '모델에 넣기 전에 바꾸는 방법입니다', parent: '' });
  await tree.getByRole('treeitem', { name: /^분류 / }).click();
  await addNode(page, '방법 더하기', { title: '로지스틱 회귀', id: 'logistic-regression', description: '범주에 속할 확률을 가중합으로 맞힙니다', problem: 'classification' });
  const method = tree.getByRole('treeitem', { name: /^로지스틱 회귀 / });
  await expect(method).toHaveAttribute('aria-level', '2');

  // 2) 속성 폼: 빠진 속성이 보이고, 고른 값이 저장되며, 이어서 누른 것도 잃지 않습니다.
  const form = page.getByTestId('method-form');
  const checklist = form.getByTestId('publish-checklist');
  await expect(checklist).toContainText('속성 target');
  await openFold(form, 'method-data');
  await form.getByLabel('이진 범주').check();
  await form.getByLabel('다중 범주').check();
  await form.locator('[data-field="features"]').getByLabel('이산형').selectOption('native');
  await form.locator('[data-field="features"]').getByLabel('연속형').selectOption('native');
  await form.locator('[data-field="features"]').getByLabel('명목형').selectOption('prep:fam-preprocessing');
  await form.locator('[data-field="features"]').getByLabel('순서형').selectOption('prep:fam-preprocessing');
  await form.getByLabel('결측 없음').check();
  await form.getByLabel('데이터에서 값을 배움', { exact: true }).selectOption('true');
  await expect(checklist).not.toContainText(/속성 (?:target|features|fit|requires)/);
  await expect(checklist).toContainText('남은 템플릿 안내 글');
  await expect(form.getByLabel('이진 범주')).toBeChecked();
  await expect(form.getByLabel('다중 범주')).toBeChecked();

  // 3) 파라미터 창: 스키마에 맞지 않으면 저장할 수 없습니다.
  await openFold(form, 'method-params');
  await form.getByRole('button', { name: '파라미터 더하기' }).click();
  const param = page.getByTestId('param-dialog');
  await param.getByLabel(/이름 name/).fill('C');
  await param.getByLabel(/기본값/).fill('-1');
  await param.getByLabel(/가장 작은 값/).fill('0');
  await expect(param.getByTestId('dialog-reason')).toContainText('범위');
  await param.getByLabel(/기본값/).fill('1.0');
  await param.getByRole('button', { name: '조언 더하기' }).click();
  await param.getByLabel(/^맥락/).selectOption('small-data');
  await param.getByLabel('까닭').fill('표본이 적으면 규제를 세게 합니다');
  await expectNoAxeViolations(page);
  await param.getByRole('button', { name: '더하기', exact: true }).click();
  await expect(form.getByRole('row', { name: /^C/ })).toContainText('0 ~ 끝없음');

  // 4) 적합성 미리보기(8.7)
  await openFold(form, 'method-fitness');
  const fitness = form.getByTestId('fitness-preview');
  await expect(fitness).toContainText('△ 준비 필요');
  await expect(fitness).toContainText('방법군 "전처리"');
  await fitness.getByLabel('예시 데이터').selectOption('sales');
  await expect(fitness).toContainText('✗ 부적합');
  await fitness.getByLabel('예시 데이터').selectOption('numeric');
  await expect(fitness).toContainText('✓ 적합');
  await expectNoAxeViolations(page);
  // 저장된 값이 도착한 뒤에도 더한 파라미터는 한 줄입니다(얹은 고침이 두 번 보이지 않음).
  await expect(form.getByRole('row', { name: /^C/ })).toHaveCount(1);

  // 5) 키보드로 옮기기(Ctrl+X·V)와 되돌리기, 마우스로 끌어 옮기기
  await method.focus();
  await page.keyboard.press('ControlOrMeta+x');
  await page.keyboard.press('End');
  await expect(tree.getByRole('treeitem', { name: /^전처리 / })).toBeFocused();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(tree.getByRole('treeitem', { name: /^분류 / })).not.toHaveAttribute('aria-expanded', 'true');
  await expect(tree.getByRole('treeitem', { name: /^전처리 / })).toHaveAttribute('aria-expanded', 'true');
  // 옵션 막대의 단추도 같은 명령입니다.
  await editor.getByRole('button', { name: '되돌리기' }).click();
  await expect(tree.getByRole('treeitem', { name: /^분류 / })).toHaveAttribute('aria-expanded', 'true');
  await tree.getByRole('treeitem', { name: /^전처리 / }).dragTo(tree.getByRole('treeitem', { name: /^분류 / }), { targetPosition: { x: 40, y: 3 } });
  await expect(tree.getByRole('treeitem').first()).toContainText('전처리');
  await tree.getByRole('treeitem', { name: /^전처리 / }).click();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(tree.getByRole('treeitem').first()).toContainText('분류');
  await expect(page.getByTestId('family-form')).toContainText('2개 가운데 2번째');

  // 6) 데이터베이스 편집기: 구조 속성은 잠기고, 공개 기준이 모자라면 공개로 바뀌지 않습니다.
  await method.click();
  await form.getByRole('button', { name: '제목·상태·본문 고치기' }).click();
  await expect(page).toHaveURL(/#\/db\?open=logistic-regression&edit=1/);
  const props = page.getByTestId('property-editor');
  await expect(props.locator('[data-key="role"]')).toContainText('model');
  const status = props.locator('[data-key="status"] select');
  await status.selectOption('published');
  await expect(page.getByText(/공개 기준에서 \d+가지가 빠져/)).toBeVisible();
  await expect(status).toHaveValue('draft');
  await props.getByRole('button', { name: '구조 속성은 로드맵 편집기에서 고치기' }).click();
  await expect(page.getByTestId('method-form')).toContainText('로지스틱 회귀');

  // 7) 편집 묶음 화면: 오류 없이 내보낼 수 있습니다.
  await page.goto('./#/bundle');
  await expect(page.getByText('content/kb/methods/classification/logistic-regression.mdx').first()).toBeVisible();
  await expect(page.getByText('content/kb/methods/classification/meta.json').first()).toBeVisible();
  expect(await watcher.problems()).toEqual([]);
});
