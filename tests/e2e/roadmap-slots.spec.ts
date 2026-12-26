import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { utf8 } from '../../src/core/bytes.ts';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { expectClearControls, expectNoAxeViolations, expectNoPageScroll, openFold, routeGitHub, watchPage } from './helpers.ts';
import { createBundle, extensionFiles, loadRoadmapLibrary, openProblems } from './roadmap-helpers.ts';

// 슬롯 탭, 커버리지 표, 어휘 표, 화면 전환 탭(정책안 7절, 9절, 14.5, 15.11).

const METHODS = new URL('../../samples/extension/content/kb/methods/', import.meta.url);
const methodFiles = (): [string, Uint8Array][] =>
  readdirSync(METHODS, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.mdx'))
    .map((name) => [`content/kb/methods/${name.replaceAll('\\', '/')}`, utf8(readFileSync(new URL(name, METHODS), 'utf8'))]);

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

test('작업에 슬롯을 더해 고치고, 커버리지와 어휘 표에서 보고 고치고, 되돌린다', async ({ page }) => {
  const watcher = await watchPage(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles()]);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const screens = editor.getByRole('group', { name: '화면', exact: true });
  const right = editor.getByRole('region', { name: '오른쪽 패널' });

  // 1) 커버리지에서 작업을 골라 권장안으로 슬롯을 만듭니다.
  await screens.getByRole('button', { name: '커버리지' }).click();
  const coverage = page.getByTestId('coverage');
  await expect(coverage.getByRole('button', { name: '만든 슬롯 0' })).toBeVisible();
  await expectClearControls(page, '커버리지');
  await coverage.getByRole('button', { name: /^슬롯 더하기.*mo-build-model/ }).click();
  const dialog = page.getByTestId('slot-new-dialog');
  await dialog.getByRole('button', { name: /^학습 알고리즘/ }).click();
  await expect(dialog.getByTestId('dialog-reason')).toContainText('받는 방법군');
  await dialog.getByLabel(/^지도학습/).check();
  await expectNoAxeViolations(page);
  await dialog.getByRole('button', { name: '슬롯 더하기', exact: true }).click();
  const row = coverage.locator('tr', { has: page.getByRole('button', { name: '학습 알고리즘' }) });
  await expect(row).toContainText('지도학습');
  await expectNoAxeViolations(page);

  // 2) 오른쪽 "슬롯" 탭: 이어서 누른 값도 잃지 않습니다.
  const panel = right.getByTestId('slot-panel');
  await expect(panel.getByRole('button', { name: /^학습 알고리즘/, expanded: true })).toBeVisible();
  await openFold(panel, 'slot-more');
  await panel.locator('[data-field="consumes"]').getByRole('checkbox').nth(1).check();
  await panel.locator('[data-field="consumes"]').getByRole('checkbox').nth(3).check();
  await panel.locator('[data-field="produces"]').getByRole('checkbox').nth(5).check();
  await panel.getByRole('textbox', { name: '설명' }).fill('비교할 모델을 고릅니다');
  await panel.getByRole('textbox', { name: '설명' }).blur();
  await expect(panel.locator('[data-field="consumes"]').getByRole('checkbox', { checked: true })).toHaveCount(4);
  await expect(panel.locator('[data-field="produces"]').getByRole('checkbox', { checked: true })).toHaveCount(3);
  await expectNoAxeViolations(page);

  // 3) 둘째 슬롯을 더하고 차례를 키보드로 바꿉니다.
  await panel.getByRole('button', { name: '슬롯 더하기' }).click();
  await dialog.getByTestId('slot-title').fill('기준 모델');
  await dialog.getByTestId('slot-id').fill('baseline');
  await dialog.getByTestId('slot-role').selectOption('model');
  await dialog.getByLabel(/^인코딩/).check();
  await dialog.getByRole('button', { name: '슬롯 더하기', exact: true }).click();
  const baseline = panel.getByRole('button', { name: /^기준 모델/, expanded: true });
  await baseline.focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(panel.locator('[data-slot]').first()).toHaveAttribute('data-slot', 'baseline');
  await expect(editor.getByTestId('roadmap-version-status')).toContainText('예정');

  await expect(coverage.locator('tr', { has: page.getByRole('button', { name: '기준 모델' }) })).toContainText('공개 방법 없음');

  // 4) 문제 목록에서 그 슬롯과 커버리지 표로 갑니다. 경고뿐이면 배지가 오류 색이 아닙니다.
  const badge = editor.getByRole('button', { name: /^문제 \d+ 목록 보기$/ });
  await expect(badge).toHaveAttribute('data-level', /warning|error/);
  await screens.getByRole('button', { name: '캔버스' }).click();
  await right.getByRole('tab', { name: '속성' }).click();
  const problems = await openProblems(page);
  await problems.getByRole('button', { name: /\[S-7\].*baseline/ }).click();
  await expect(panel.getByRole('button', { name: /^기준 모델/, expanded: true })).toBeVisible();
  await problems.getByRole('button', { name: '커버리지 표' }).click();
  await expect(coverage.getByRole('button', { name: '만든 슬롯 2' })).toBeVisible();
  // 표 화면은 표만으로 시작하고, 줄을 누르면 오른쪽 패널이 열립니다.
  await expect(right).toHaveCount(0);
  await coverage.getByRole('button', { name: '기준 모델' }).click();

  // 5) 지우고 되돌립니다.
  await panel.getByRole('button', { name: '기준 모델 지우기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /지우기/ }).last().click();
  await expect(coverage.getByRole('button', { name: '만든 슬롯 1' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(coverage.getByRole('button', { name: '만든 슬롯 2' })).toBeVisible();

  // 6) 어휘: 쓰는 곳에서 슬롯으로 가고, 더하고 거두고 폐기합니다.
  await screens.getByRole('button', { name: '어휘' }).click();
  const vocab = page.getByTestId('vocab');
  await vocab.getByRole('tab', { name: /^역할/ }).click();
  await vocab.locator('[data-term="model"]').getByRole('button', { name: / 보기/ }).click();
  await page.getByTestId('vocab-uses').getByRole('button', { name: '학습 알고리즘' }).click();
  await expect(panel.getByRole('button', { name: /^학습 알고리즘/, expanded: true })).toBeVisible();
  await vocab.getByRole('tab', { name: /^비즈니스 맥락/ }).click();
  await vocab.getByRole('button', { name: '비즈니스 맥락 더하기' }).click();
  const term = page.getByTestId('vocab-dialog');
  await term.getByTestId('vocab-key').fill('edge-device');
  await term.getByTestId('vocab-label').fill('작은 기기');
  await term.getByTestId('vocab-description').fill('메모리가 적은 기기에서 돌립니다');
  await term.getByRole('button', { name: '더하기', exact: true }).click();
  await expect(vocab.locator('[data-term="edge-device"]')).toContainText('새 값');
  await expectClearControls(page, '어휘');
  await expectNoAxeViolations(page);
  const first = vocab.locator('[data-term]').first();
  await first.getByRole('button', { name: /^폐기 ?: / }).click();
  await page.getByTestId('vocab-deprecate').getByRole('button', { name: '폐기하기' }).click();
  await expect(first).toContainText('폐기 풀기');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(first).not.toContainText('폐기 풀기');
  await vocab.locator('[data-term="edge-device"]').getByRole('button', { name: /더하기 거두기/ }).click();
  await expect(vocab.locator('[data-term="edge-device"]')).toHaveCount(0);

  // 7) 밝은 작업 공간에서도 대비가 맞습니다.
  await editor.getByRole('menuitem', { name: '보기' }).click();
  await page.getByRole('menuitemradio', { name: /밝은 작업 공간/ }).click();
  await expectNoAxeViolations(page);
  await screens.getByRole('button', { name: '커버리지' }).click();
  await expectNoAxeViolations(page);

  // 8) 반영 zip에 슬롯이 든 로드맵과 CHANGELOG가 담기고, main이 더 나아가 저절로 닫히지 않아도 합쳐진 것을 알립니다.
  // 내보내기 단추의 수는 편집 묶음 화면과 같습니다(저절로 더하는 CHANGELOG 포함).
  await expect(editor.getByRole('button', { name: /^내보내기/ })).toContainText('바뀐 파일 2');
  await page.goto('./#/bundle');
  await expect(page.getByTestId('roadmap-version')).toContainText('v2');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-applicable').click()]);
  const zip = await readChangeBundle(new Uint8Array(readFileSync((await download.path())!)), pkg.version);
  expect([...zip.files.keys()].sort()).toEqual(['content/roadmap/CHANGELOG.md', 'content/roadmap/crisp-dm.json']);
  const task = (JSON.parse(new TextDecoder().decode(zip.files.get('content/roadmap/crisp-dm.json'))) as { nodes: { id: string; slots?: { id: string }[] }[] }).nodes.find((node) => node.id === 'mo-build-model')!;
  expect(task.slots!.map((slot) => slot.id)).toEqual(['baseline', 'algorithm']);
  await routeGitHub(page, {
    pulls: [{ branch: zip.manifest.branch, number: 9, state: 'closed', merged_at: new Date(Date.now() + 60_000).toISOString(), html_url: 'https://github.com/RonadPansolar/DataScience_Workflow_Library/pull/9', title: '슬롯' }],
  });
  await page.getByRole('button', { name: '브랜치로 Pull Request 찾기' }).click();
  await expect(page.getByRole('heading', { name: 'Pull Request #9는 합쳐졌습니다' })).toBeVisible();
  await expectNoAxeViolations(page);
  await page.getByRole('button', { name: '합쳐짐으로 닫기' }).click();
  await expect(page.getByTestId('bundle-detail')).toContainText('합쳐짐');
  await expect(page.getByRole('heading', { name: '반영한 파일' })).toBeVisible();

  expect(await watcher.problems()).toEqual([]);
});

test('낮은 창에서도 표와 패널은 칸 안에서만 스크롤하고 창 전체는 움직이지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 560 });
  await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles()]);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const screens = editor.getByRole('group', { name: '화면', exact: true });
  await expectNoPageScroll(page, '캔버스');

  await screens.getByRole('button', { name: '커버리지' }).click();
  const last = page.getByTestId('coverage').getByRole('row').last();
  await expectNoPageScroll(page, '커버리지');
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, 3000);
  await expect(editor.getByRole('menuitem', { name: '파일' })).toBeInViewport();
  await expectNoPageScroll(page, '커버리지를 끝까지 내린 뒤');

  await screens.getByRole('button', { name: '어휘' }).click();
  for (const tab of await page.getByTestId('vocab').getByRole('tab').all()) {
    await tab.click();
    await expectNoPageScroll(page, `어휘 ${await tab.innerText()}`);
  }
  await editor.getByRole('button', { name: '왼쪽 패널', exact: true }).click();
  await editor.getByRole('tab', { name: '분류 체계' }).click();
  await editor.getByRole('treeitem', { name: /^로지스틱 회귀 / }).click();
  await expect(page.getByTestId('method-form')).toBeVisible();
  await expectNoPageScroll(page, '방법 속성 폼');

  await page.goto('./#/db?open=logistic-regression&edit=1');
  await expect(page.getByTestId('db-editor')).toBeVisible();
  await expectNoPageScroll(page, '데이터베이스 편집기');
});

test('방법을 받기 전의 옛 기준이면 화면 전환 탭 대신 할 일을 알려 준다', async ({ page }) => {
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  await editor.getByRole('tab', { name: '분류 체계' }).click();
  await expect(page.getByTestId('taxonomy-blocked')).toContainText('옛 기준');
  await expect(page.getByTestId('taxonomy-blocked').getByRole('link', { name: '편집 묶음 화면' })).toBeVisible();
  await expect(editor.getByRole('group', { name: '화면', exact: true })).toHaveCount(0);
});
