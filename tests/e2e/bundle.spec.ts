import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import { utf8 } from '../../src/core/bytes.ts';
import { writeChangeBundle } from '../../src/core/bundle/write.ts';
import { writeZip } from '../../src/core/zip/write.ts';
import { sampleBundleInput } from '../helpers/bundle-fixture.ts';
import { expectNoAxeViolations, watchPage } from './helpers.ts';

// 편집 묶음 화면의 반영 zip 확인(데이터베이스 편집기 정책 12.9 다시 가져오기의 검사, 12.11)
test('반영 zip을 열어 요약·파일·검사·차이를 보고, 변조된 zip은 거부한다', async ({ page }) => {
  const watcher = await watchPage(page);
  const { bytes, fileName } = await writeChangeBundle(sampleBundleInput());
  await page.goto('./#/bundle');
  await expect(page.getByRole('heading', { level: 1, name: '편집 묶음' })).toBeVisible();
  await expect(page.getByRole('link', { name: '편집 묶음', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 2, name: '반영 zip 확인과 다시 가져오기' })).toBeVisible();
  const input = page.getByTestId('bundle-drop').locator('input[type=file]');
  await input.setInputFiles({ name: fileName, mimeType: 'application/zip', buffer: Buffer.from(bytes) });

  const summary = page.getByTestId('bundle-summary');
  await expect(summary).toContainText('데이터 탐색 다듬기');
  await expect(summary).toContainText('적용할 수 있음');
  await expect(summary).toContainText('content/2026-12-13-explore-data');
  await expect(summary).toContainText('들어 있는 파일 3개의 SHA-256');
  await expect(page.getByTestId('bundle-files').locator('tbody tr')).toHaveCount(4);
  await expect(page.getByTestId('bundle-checks')).toContainText('L-16');
  await expect(page.getByRole('region', { name: '커밋 메시지 내용' })).toContainText('content: explore data');
  await page.getByText('diff.patch 보기').click();
  await expect(page.getByRole('region', { name: 'diff.patch 내용' })).toContainText('+분포와 이상치를 봅니다.');
  await expectNoAxeViolations(page);
  // 기준 커밋을 불러오지 않았으면 다시 가져오기는 그 커밋을 먼저 불러오라고 알립니다.
  await page.getByTestId('bundle-restore').click();
  await expect(page.getByText(/기준 커밋\([0-9a-f]{7}\)을 먼저 불러와야/)).toBeVisible();

  const files = unzipSync(bytes);
  files['content/kb/theory/missing-values.md'] = utf8('바뀐 내용');
  const tampered = writeZip(Object.entries(files).map(([path, data]) => ({ path, data })));
  await input.setInputFiles({ name: 'tampered.zip', mimeType: 'application/zip', buffer: Buffer.from(tampered) });
  await expect(page.getByTestId('bundle-error')).toContainText('SHA-256');
  await expect(summary).toHaveCount(0);
  await expectNoAxeViolations(page);

  const review = await writeChangeBundle(
    sampleBundleInput({ applicable: false, checks: { errors: 1, warnings: 0, notices: 0, items: [{ level: 'error', rule: 'P-1', path: null, line: null, message: '제목이 없습니다.' }] } }),
  );
  await input.setInputFiles({ name: review.fileName, mimeType: 'application/zip', buffer: Buffer.from(review.bytes) });
  await expect(summary).toContainText('검토용 zip(적용할 수 없음)');
  await expect(page.getByTestId('bundle-checks')).toContainText('제목이 없습니다.');
  expect(await watcher.problems()).toEqual([]);
});
