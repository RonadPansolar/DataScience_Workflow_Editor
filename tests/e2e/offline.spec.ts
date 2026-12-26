import { expect, test } from '@playwright/test';
import { FIXTURE_COMMIT, FIXTURE_SOURCE_COUNT } from '../helpers/fixture-library.ts';
import { openRepoZip } from './helpers.ts';

// 1단계 넘어가는 기준 "인터넷을 끊어도 열림"(계획 7절)을 서비스 워커가 켜진 Chromium에서 확인합니다.
test('한 번 연 뒤에는 인터넷을 끊어도 편집기가 열리고, 불러온 라이브러리가 남아 있습니다', async ({ page, context }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1, name: '첫 화면' })).toBeVisible();
  // 서비스 워커가 빌드 파일을 모두 담을 때까지 기다립니다.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  await openRepoZip(page);
  await expect(page.getByTestId('load-result')).toContainText('열었습니다');
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1, name: '첫 화면' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: '첫 화면' })).toBeVisible();
  await expect(page.getByTestId('status-offline')).toContainText('끊김');
  await expect(page.getByTestId('status-base')).toContainText(`main@${FIXTURE_COMMIT.slice(0, 7)}`);

  await page.goto('./#/source');
  await expect(page.getByTestId('source-file-count')).toHaveText(String(FIXTURE_SOURCE_COUNT));
  await context.setOffline(false);
});
