import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { decodeUtf8 } from '../../src/core/bytes.ts';
import { readChangeBundle } from '../../src/core/bundle/read.ts';
import { FIXTURE_SOURCE_COUNT, fixtureFiles } from '../helpers/fixture-library.ts';
import { pngBytes } from '../helpers/png.ts';
import { editorText, expectNoAxeViolations, openRepoZip, routeGitHub, setEditorText, sourceMode, watchPage } from './helpers.ts';

// 4단계(데이터베이스 편집기 1차)의 넘어가는 기준을 브라우저에서(구축 계획 7절, 데이터베이스 편집기 정책 13.2):
// 이미지가 든 새 이론 페이지 한 쪽을 편집기로 만들어 반영 zip으로 내보내고, id 바꾸기·미리보기 격리·탭 잠금·3-way 합치기를 봅니다.

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const NEW_PAGE = 'content/kb/theory/preprocessing/feature-scaling.mdx';
const NEW_IMAGE = 'content/kb/theory/preprocessing/_assets/feature-scaling/feature-scaling--scale-chart.png';

async function start(page: Page, bundleName: string, summary: string): Promise<void> {
  await routeGitHub(page);
  await openRepoZip(page);
  await expect(page.getByTestId('load-result')).toContainText(`파일 ${FIXTURE_SOURCE_COUNT}개를 열었습니다`);
  await page.goto('./#/bundle');
  const create = page.getByTestId('bundle-create');
  await create.getByLabel('편집 묶음 이름').fill(bundleName);
  await create.getByLabel('영문 요약').fill(summary);
  await create.getByRole('button', { name: '편집 묶음 만들기' }).click();
  await expect(page.getByTestId('bundle-detail')).toContainText('편집 중');
}

async function download(page: Page, testId: string) {
  const downloading = page.waitForEvent('download');
  await page.getByTestId(testId).click();
  const file = await downloading;
  return readChangeBundle(new Uint8Array(await readFile((await file.path())!)), pkg.version);
}

test('이미지가 든 새 이론 페이지를 편집기로 만들어 반영 zip으로 내보낸다(4단계 넘어가는 기준)', async ({ page, browserName }) => {
  const watcher = await watchPage(page);
  await start(page, '특성 스케일링 새 페이지', 'feature-scaling');

  // 새 페이지(정책 12.4): 템플릿을 역변환한 편집 원문으로 시작, 파일은 .mdx(B-0e)
  await page.goto('./#/db');
  await page.getByRole('navigation', { name: '리본' }).getByRole('button', { name: '새 페이지' }).click();
  const dialog = page.getByTestId('new-page-dialog');
  await expect(dialog).toBeVisible();
  await expectNoAxeViolations(page);
  await dialog.getByTestId('new-page-title').fill('특성 스케일링');
  await dialog.getByTestId('new-page-id').fill('data-types');
  await expect(dialog.getByTestId('dialog-reason')).toContainText('이미 있습니다');
  await dialog.getByTestId('new-page-id').fill('feature-scaling');
  await dialog.getByLabel('분야(폴더)').selectOption('preprocessing');
  await expect(dialog.getByTestId('new-page-path')).toHaveText(NEW_PAGE);
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByTestId('page-editor')).toBeVisible();
  await expect(page.getByTestId('db-mode')).toContainText('편집 · 실시간 미리보기');
  const properties = page.getByTestId('property-editor');
  await expect(properties.getByLabel(/^제목/)).toHaveValue('특성 스케일링');
  await expect(properties).toContainText('feature-scaling');

  // 속성 칸에서 설명을 고칩니다(YAML을 바로 고치지 않음).
  await properties.getByLabel(/^설명/).fill('값의 범위를 맞춰 거리 기반 모델이 한 변수에 끌려가지 않게 합니다');
  await properties.getByLabel(/^설명/).press('Enter');

  // 본문: 끝에 문단과 위키링크(자동완성으로 [[id]])
  const content = page.getByTestId('page-editor-text');
  await content.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('먼저 [[데이');
  await expect(page.getByRole('listbox', { name: '제안' }).getByRole('option').first()).toContainText('데이터 유형');
  // CodeMirror는 제안 목록이 뜬 뒤 75ms 동안 키를 받지 않습니다(실수로 고르지 않게, interactionDelay).
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.keyboard.type(' 페이지를 봅니다.');
  await expect(content).toContainText('먼저 [[data-types]] 페이지를 봅니다.');
  // 커서가 떠나면 실시간 미리보기가 대상 제목을 보입니다(정책 6.1).
  await page.keyboard.press('ControlOrMeta+Home');
  await expect(content.locator('.cm-wikilink').filter({ hasText: '데이터 유형' }).first()).toBeVisible();

  // 이미지 넣기(정책 7.3): 이름 <id>--<설명>.png, 대체 텍스트 필수, 메타데이터 지움
  await content.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.getByTestId('image-input').setInputFiles({ name: 'Scale Chart.png', mimeType: 'image/png', buffer: pngBytes(320, 200, { text: 'camera serial 1234' }) });
  const imageDialog = page.getByTestId('image-dialog');
  await expect(imageDialog).toBeVisible();
  await expect(imageDialog.getByTestId('image-desc')).toHaveValue('scale-chart');
  await expect(imageDialog.getByTestId('dialog-reason')).toContainText('대체 텍스트');
  await imageDialog.getByTestId('image-alt').fill('스케일링 뒤 두 변수의 범위가 같아진다');
  await expect(imageDialog).toContainText('메타데이터 1개');
  await imageDialog.getByRole('button', { name: '넣기' }).click();
  await expect(content).toContainText('![[feature-scaling--scale-chart.png|스케일링 뒤 두 변수의 범위가 같아진다]]');
  // 커서가 그 줄을 떠나면 실시간 미리보기가 그림을 보입니다.
  await page.keyboard.press('ControlOrMeta+Home');
  await expect(content.locator('img.cm-embed-image')).toBeVisible();
  await expect(page.getByTestId('draft-save-state')).toContainText('초안 저장됨');
  await expect(page.getByTestId('page-diagnostics')).toContainText('차단 0');

  // 빠른 미리보기(V-3): 격리된 틀에 제목·이미지·링크가 보임
  await page.getByTestId('toggle-split').click();
  const preview = page.frameLocator('[data-testid=editor-preview]');
  await expect(preview.locator('h1')).toHaveText('특성 스케일링');
  await expect(preview.locator('img.pv-img')).toHaveAttribute('alt', '스케일링 뒤 두 변수의 범위가 같아진다');
  await expect(preview.locator('a.pv-wiki')).toHaveText('데이터 유형');
  await expect(preview.locator('.pv-markers')).toContainText('/kb/theory/preprocessing/feature-scaling');
  await expectNoAxeViolations(page);

  // 탐색기에 새 페이지가 보입니다(겹친 색인, V-2).
  await expect(page.getByRole('complementary', { name: '왼쪽 사이드바' })).toContainText('특성 스케일링');

  // 편집 묶음 화면 → 반영 zip
  await page.goto('./#/bundle');
  await expect(page.getByTestId('bundle-pages')).toContainText(NEW_PAGE);
  await expect(page.getByTestId('bundle-pages')).toContainText(NEW_IMAGE);
  await expect(page.getByTestId('export-reason')).toHaveText('바뀐 파일 2개를 담습니다.');
  const bundle = await download(page, 'export-applicable');
  expect(bundle.manifest.applicable).toBe(true);
  expect(bundle.manifest.checks.errors).toBe(0);
  expect(bundle.manifest.files.map((file) => `${file.action} ${file.path}`).sort()).toEqual([`add ${NEW_IMAGE}`, `add ${NEW_PAGE}`]);
  const mdx = decodeUtf8(bundle.files.get(NEW_PAGE)!);
  expect(mdx).toMatch(/^---\nid: feature-scaling\ntitle: 특성 스케일링\ntype: theory\n/);
  expect(mdx).toContain('description: 값의 범위를 맞춰 거리 기반 모델이 한 변수에 끌려가지 않게 합니다');
  expect(mdx).toContain('domain: preprocessing');
  expect(mdx).toContain('![[feature-scaling--scale-chart.png|스케일링 뒤 두 변수의 범위가 같아진다]]');
  expect(mdx).toContain('먼저 [[data-types]] 페이지를 봅니다.');
  const image = bundle.files.get(NEW_IMAGE)!;
  expect(Buffer.from(image).subarray(1, 4).toString('latin1')).toBe('PNG');
  expect(Buffer.from(image).includes(Buffer.from('camera serial'))).toBe(false);
  expect(decodeUtf8(bundle.originals.get(NEW_PAGE)!)).toContain('![[feature-scaling--scale-chart.png|');
  expect(bundle.manifest.commit.split('\n')[0]).toBe('content: add feature-scaling');
  void browserName;
  expect(await watcher.problems()).toEqual([]);
});

test('id 바꾸기(F2)는 가리키는 페이지의 링크·관계와 이미지 폴더를 함께 고친다', async ({ page }) => {
  const watcher = await watchPage(page);
  await start(page, '데이터 유형 이름 바꾸기', 'rename-data-types');
  await page.goto('./#/db?open=data-types');
  await expect(page.locator('.obs-inline-title')).toHaveText('데이터 유형');
  const dialog = page.getByTestId('rename-dialog');
  // WebKit에서는 노트가 보인 직후의 F2가 단축키 처리기가 붙기 전에 가는 일이 있어, 창이 뜰 때까지 다시 누릅니다.
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press('F2');
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await expect(dialog).toContainText('페이지 1쪽');
  await expect(dialog).toContainText('이미지 폴더와 이름 접두어(1개)');
  await dialog.getByTestId('rename-id').fill('data-kinds');
  await dialog.getByRole('button', { name: '바꾸기' }).click();
  await expect(page.getByText('data-types → data-kinds로 바꿨습니다.')).toBeVisible();
  await expect(page.locator('.obs-inline-title')).toHaveText('데이터 유형');
  await expect(page.getByRole('navigation', { name: '열린 페이지' })).toContainText('데이터 유형');

  await page.goto('./#/bundle');
  const bundle = await download(page, 'export-applicable');
  const actions = bundle.manifest.files.map((file) => `${file.action} ${file.path}${file.action === 'rename' ? ` ← ${file.from}` : ''}`).sort();
  expect(actions).toEqual([
    'modify content/kb/steps/du/du-explore-data.mdx',
    'rename content/kb/theory/statistics/_assets/data-kinds/data-kinds--diagram.png ← content/kb/theory/statistics/_assets/data-types/data-types--diagram.png',
    'rename content/kb/theory/statistics/data-kinds.mdx ← content/kb/theory/statistics/data-types.mdx',
  ]);
  const renamed = decodeUtf8(bundle.files.get('content/kb/theory/statistics/data-kinds.mdx')!);
  expect(renamed).toMatch(/^---\nid: data-kinds\n/);
  expect(renamed).toContain('former_ids:\n  - data-types');
  const step = decodeUtf8(bundle.files.get('content/kb/steps/du/du-explore-data.mdx')!);
  expect(step).toContain('[[data-kinds]]를 먼저 읽습니다.');
  expect(step).toContain('theories:\n  - data-kinds');
  expect(bundle.manifest.checks.errors).toBe(0);
  expect(await watcher.problems()).toEqual([]);
});

test('미리보기 틀은 격리되어 있어 틀 안의 글이 편집기에 닿지 못한다(정책 V-10)', async ({ page }) => {
  const watcher = await watchPage(page);
  await start(page, '미리보기 격리 시험', 'preview-isolation');
  await page.goto('./#/db?open=data-types');
  const frameElement = page.getByTestId('read-preview');
  await expect(frameElement).toHaveAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
  const frame = page.frameLocator('[data-testid=read-preview]');
  await expect(frame.locator('h2').first()).toHaveText('명목형');
  // 틀에 스크립트와 이벤트 속성이 든 HTML을 그려 보게 합니다.
  await page.evaluate(() => {
    const target = document.querySelector<HTMLIFrameElement>('[data-testid=read-preview]')!;
    target.contentWindow!.postMessage(
      { type: 'render', html: '<p id="probe">시험</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onerror="window.top.__pwned = 1"><img src="x" onerror="window.top.__pwned = 2"><script>window.top.__pwned = 3</script>' },
      '*',
    );
  });
  await expect(frame.locator('#probe')).toHaveText('시험');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  // 틀 안에서는 편집기의 DOM과 저장소에 닿지 못합니다(불투명 출처).
  const probe = await frame.locator('#probe').evaluate(() => {
    let parentDom = 'reachable';
    try {
      void window.parent.document.title;
    } catch {
      parentDom = 'blocked';
    }
    let storage = 'reachable';
    try {
      void window.localStorage.length;
    } catch {
      storage = 'blocked';
    }
    return { parentDom, storage, origin: window.origin };
  });
  expect(probe).toEqual({ parentDom: 'blocked', storage: 'blocked', origin: 'null' });
  expect(await watcher.problems()).toEqual([]);
});

test('WebP로 저장하지 못하는 브라우저는 같은 축소를 거쳐 PNG·JPEG로 저장하고 알린다(정책 A-8·A-9, 2026-12-20 결정)', async ({ page }) => {
  // Safari처럼 캔버스가 WebP를 만들지 못하는 브라우저를 흉내 냅니다(WebP를 달라 해도 PNG를 줌).
  await page.addInitScript(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      toBlob.call(this, callback, type === 'image/webp' ? 'image/png' : type, quality);
    };
    if (typeof OffscreenCanvas !== 'undefined') {
      const convert = OffscreenCanvas.prototype.convertToBlob;
      OffscreenCanvas.prototype.convertToBlob = function (options) {
        return convert.call(this, options?.type === 'image/webp' ? { ...options, type: 'image/png' } : options);
      };
    }
  });
  const watcher = await watchPage(page);
  await start(page, 'WebP 없는 브라우저 시험', 'no-webp');
  await page.goto('./#/db?open=data-types&edit=1');
  const content = page.getByTestId('page-editor-text');
  await expect(content).toBeVisible();
  await content.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.getByTestId('image-input').setInputFiles({ name: 'Wide Chart.png', mimeType: 'image/png', buffer: pngBytes(2000, 4) });
  const imageDialog = page.getByTestId('image-dialog');
  await expect(imageDialog).toContainText('WebP로 저장하지 못해');
  await expect(imageDialog).toContainText('폭 2000px → 1600px');
  await imageDialog.getByTestId('image-alt').fill('넓은 도표');
  await imageDialog.getByRole('button', { name: '넣기' }).click();
  await expect(content).toContainText(/!\[\[data-types--wide-chart\.(png|jpg)\|넓은 도표\]\]/);
  expect(await watcher.problems()).toEqual([]);
});

test('같은 페이지는 한 탭에서만 고치고, 다른 탭은 "여기서 편집"으로 넘겨받는다(정책 12.3)', async ({ page, context }) => {
  const watcher = await watchPage(page);
  await start(page, '탭 잠금 시험', 'tab-lock');
  await page.goto('./#/db?open=data-types&edit=1');
  await expect(page.getByTestId('page-editor')).toBeVisible();
  const other = await context.newPage();
  await routeGitHub(other);
  await other.goto('./#/db?open=data-types&edit=1');
  await expect(other.getByTestId('edit-gate')).toContainText('다른 탭에서 고치고 있습니다');
  await other.getByTestId('take-over').click();
  await expect(other.getByTestId('page-editor')).toBeVisible();
  await expect(page.getByTestId('edit-gate')).toContainText('다른 탭에서 고치고 있습니다');
  expect(await watcher.problems()).toEqual([]);
});

test('기준을 옮길 때 main의 바뀐 곳과 초안을 3-way로 합친다(정책 12.3)', async ({ page }) => {
  const watcher = await watchPage(page);
  await start(page, '합치기 시험', 'merge-test');
  await page.goto('./#/db?open=data-types&edit=1');
  await sourceMode(page);
  await expect.poll(() => editorText(page)).toContain('범주에 **이름**만 붙인 변수입니다.');
  const before = await editorText(page);
  await setEditorText(page, `${before.replace(/\n*$/, '')}\n\n내가 더한 문단입니다.\n`);
  await expect(page.getByTestId('draft-save-state')).toContainText('초안 저장됨');

  // 그사이 main에서 같은 페이지의 위쪽(설명)이 바뀜
  const files = fixtureFiles();
  const path = 'content/kb/theory/statistics/data-types.mdx';
  files.set(path, Buffer.from(decodeUtf8(files.get(path)!).replace('변수를 측정 수준으로 나눕니다.', '변수를 네 가지 측정 수준으로 나눕니다.')));
  await routeGitHub(page, { files, commit: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee03' });
  await page.goto('./#/load');
  await page.getByRole('button', { name: 'GitHub에서 불러오기' }).click();
  await expect(page.getByTestId('load-result')).toContainText('모두 GitHub 트리의 해시와 같습니다');
  await page.goto('./#/bundle');
  await expect(page.getByTestId('bundle-rebase')).toContainText('3-way로 합칩니다');
  await page.getByRole('button', { name: '새 기준으로 옮기기' }).click();
  await page.getByRole('button', { name: '합치며 옮기기' }).click();
  await expect(page.getByText(/main에서 바뀐 파일 1개를 저절로 합쳤습니다/)).toBeVisible();
  const bundle = await download(page, 'export-applicable');
  const merged = decodeUtf8(bundle.files.get(path)!);
  expect(merged).toContain('변수를 네 가지 측정 수준으로 나눕니다.');
  expect(merged).toContain('내가 더한 문단입니다.');
  expect(bundle.manifest.base.commit).toBe('c0ffee00c0ffee00c0ffee00c0ffee00c0ffee03');
  expect(await watcher.problems()).toEqual([]);
});
