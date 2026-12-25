import { expect, test, type Page } from '@playwright/test';
import { FIXTURE_SOURCE_COUNT } from '../helpers/fixture-library.ts';
import { pngBytes } from '../helpers/png.ts';
import { openRepoZip, routeGitHub, setEditorText, sourceMode } from './helpers.ts';

// 빠른 미리보기 나란히 보기의 따라 스크롤(데이터베이스 편집기 정책 V-5).
// 1.1.0~1.3.0에서는 틀이 편집 원문 길이만큼 늘어나 두 칸이 같은 바깥 스크롤을 두고 서로 끌어당겨,
// 중간쯤부터 스크롤이 위로 되돌아갔습니다(관리자 제보 2026-12-23).

const BODY = `## 핵심 요약

**분산**은 각 값이 평균에서 떨어진 거리를 제곱해 평균 낸 값이고, **표준편차**는 분산의 제곱근입니다. 분산은 단위가 제곱(예: 원²)이라 크기를 바로 읽기 어려워서, 실무에서는 원래 단위와 같은 표준편차로 퍼짐을 말합니다. 평균이 같아도 표준편차가 크면 값이 넓게 흩어져 있다는 뜻입니다. pandas에서는 \`var()\`와 \`std()\`로 구하며, 둘 다 기본으로 $n-1$로 나누는 표본 값입니다. ^summary

## 왜 필요한가

평균만 보면 데이터의 절반만 본 것입니다. 두 매장의 하루 평균 매출이 같아도 한 곳은 매일 비슷하고, 다른 곳은 날마다 크게 오르내릴 수 있습니다. 표준편차는 이 차이를 숫자 하나로 보여 줘서 재고나 인력처럼 변동에 대비해야 하는 결정을 돕습니다. 이상치를 찾을 때 쓰는 z-점수와 특성 스케일링의 표준화도 표준편차를 바탕으로 합니다. 평균·중앙값 같은 다른 요약값은 [[data-types]]에 정리되어 있습니다.

## 원리

$$
s^2 = \\frac{1}{n-1}\\sum_{i=1}^{n}(x_i-\\bar{x})^2,
\\qquad
s = \\sqrt{s^2}
$$

^formula

모집단 전체를 알 때는 $n$으로 나누고(모분산 $\\sigma^2$), 표본으로 모집단을 짐작할 때는 $n-1$로 나눕니다. pandas의 \`var()\`·\`std()\`는 기본이 $n-1$(\`ddof=1\`)이고, NumPy의 \`np.var()\`·\`np.std()\`는 기본이 $n$(\`ddof=0\`)입니다.

IMAGE_HERE

## 방법 비교

| 지표 | 단위 | 극단값 영향 | 언제 쓰나 |
| --- | --- | --- | --- |
| 분산 | 원래 단위의 제곱 | 크게 받음 | 수식과 모델 계산(분산 분석, 회귀) |
| 표준편차 | 원래 단위 | 크게 받음 | 퍼짐을 설명할 때, z-점수 |
| 사분위범위(IQR) | 원래 단위 | 거의 없음 | 치우친 분포, 이상치가 많을 때 |

^compare

## 주의점

- **분산의 단위는 제곱입니다.** 매출(원)의 분산은 원²라서 보고할 때는 표준편차를 씁니다.
- **극단값 하나로 크게 바뀝니다.** 이상치가 섞였다면 사분위범위를 함께 봅니다.
- **단위가 다른 열끼리는 표준편차를 바로 견주지 않습니다.** 표준편차를 평균으로 나눈 변동계수로 견줍니다.
- **pandas와 NumPy의 기본값이 다릅니다.** 같은 데이터인데 값이 조금 다르면 \`ddof\`를 확인합니다.
`;

const FRONT = [
  '---',
  'id: variance-and-standard-deviation',
  'title: 분산과 표준편차',
  'type: theory',
  'description: 값들이 평균에서 얼마나 흩어져 있는지를 분산과 표준편차로 나타냅니다',
  'status: draft',
  'level: beginner',
  'domain: preprocessing',
  'prerequisites: []',
  'sources: []',
  'tags: []',
  'aliases: []',
  'created: 2026-12-23',
  '---',
].join('\n');

async function positions(page: Page): Promise<{ outer: number; frame: number }> {
  const outer = await page.locator('.obs-view').first().evaluate((element) => Math.round(element.scrollTop));
  const frame = await page.frameLocator('[data-testid=editor-preview]').locator('body').evaluate(() => Math.round(window.scrollY));
  return { outer, frame };
}

async function openLongPage(page: Page): Promise<void> {
  await routeGitHub(page);
  await openRepoZip(page);
  await expect(page.getByTestId('load-result')).toContainText(`파일 ${FIXTURE_SOURCE_COUNT}개를 열었습니다`);
  await page.goto('./#/bundle');
  const create = page.getByTestId('bundle-create');
  await create.getByLabel('편집 묶음 이름').fill('분산과 표준편차 새 페이지');
  await create.getByLabel('영문 요약').fill('variance-page');
  await create.getByRole('button', { name: '편집 묶음 만들기' }).click();
  await page.goto('./#/db');
  await page.getByRole('navigation', { name: '리본' }).getByRole('button', { name: '새 페이지' }).click();
  const dialog = page.getByTestId('new-page-dialog');
  await dialog.getByTestId('new-page-title').fill('분산과 표준편차');
  await dialog.getByTestId('new-page-id').fill('variance-and-standard-deviation');
  await dialog.getByLabel('분야(폴더)').selectOption('preprocessing');
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByTestId('page-editor')).toBeVisible();
  await sourceMode(page);
  await setEditorText(page, `${FRONT}\n\n${BODY.replace('IMAGE_HERE', '')}`);
  await page.getByTestId('image-input').setInputFiles({ name: 'two stores.png', mimeType: 'image/png', buffer: pngBytes(1200, 672) });
  const imageDialog = page.getByTestId('image-dialog');
  await imageDialog.getByTestId('image-alt').fill('평균이 같아도 표준편차가 크면 값이 넓게 퍼집니다');
  await imageDialog.getByRole('button', { name: '넣기' }).click();
  await expect(page.getByTestId('page-diagnostics')).toContainText('차단 0');
  await page.getByTestId('mode-live').click();
  await page.getByTestId('toggle-split').click();
  await expect(page.frameLocator('[data-testid=editor-preview]').locator('h1')).toHaveText('분산과 표준편차');
  await page.waitForTimeout(600);
}

test('나란히 보기에서 아래로 스크롤하면 어느 칸도 위로 되돌아가지 않는다(V-5)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', '휠 스크롤의 흉내가 브라우저마다 달라 Chromium에서만 봅니다');
  await page.setViewportSize({ width: 1280, height: 720 });
  await openLongPage(page);

  // 미리보기는 화면에 붙어 있고 틀 안에서 스크롤합니다.
  const preview = page.getByTestId('editor-preview');
  const frameBox = (await preview.boundingBox())!;
  const viewHeight = await page.locator('.obs-view').first().evaluate((element) => element.clientHeight);
  expect(frameBox.height).toBeLessThanOrEqual(viewHeight);

  // 1) 미리보기 위에서 휠: 틀만 내려가고, 바깥 화면(편집 칸)은 따라오되 되돌아가지 않습니다.
  await preview.hover({ position: { x: frameBox.width / 2, y: 150 } });
  let before = await positions(page);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(150);
    const now = await positions(page);
    expect(now.frame, `미리보기 ${i}번째`).toBeGreaterThanOrEqual(before.frame - 2);
    expect(now.outer, `편집 칸 ${i}번째`).toBeGreaterThanOrEqual(before.outer - 2);
    before = now;
  }
  expect(before.frame).toBeGreaterThan(300);

  // 2) 편집 칸 위에서 휠(맨 위부터): 바깥 화면이 내려가고 미리보기가 따라 내려가며, 어느 쪽도 되돌아가지 않습니다.
  await page.locator('.obs-view').first().evaluate((element) => element.scrollTo(0, 0));
  await page.waitForTimeout(500);
  const editorBox = (await page.getByTestId('page-editor-text').boundingBox())!;
  await page.mouse.move(editorBox.x + editorBox.width / 2, 400);
  await page.mouse.wheel(0, 1);
  before = await positions(page);
  for (let i = 0; i < 16; i++) {
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(150);
    const now = await positions(page);
    expect(now.outer, `편집 칸 ${i}번째`).toBeGreaterThanOrEqual(before.outer - 2);
    expect(now.frame, `미리보기 ${i}번째`).toBeGreaterThanOrEqual(before.frame - 2);
    before = now;
  }
  expect(before.outer).toBeGreaterThan(600);
  expect(before.frame).toBeGreaterThan(200);
});
