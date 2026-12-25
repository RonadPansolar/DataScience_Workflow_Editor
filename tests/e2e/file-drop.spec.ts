import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { FIXTURE_SOURCE_COUNT } from '../helpers/fixture-library.ts';
import { expectNoAxeViolations, fixtureZip, watchPage } from './helpers.ts';
import { createBundle, loadRoadmapLibrary } from './roadmap-helpers.ts';

// 파일을 여는 칸(FileDrop): 라이브러리 사이트의 "파일 가져오기" 창과 같이 단추로 고르거나 끌어다 놓습니다(로드맵 편집기 정책안 24.5·24.6).

interface Dropped {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

/** 운영체제에서 파일을 끌어 온 것처럼 dragenter → dragover → (drop)을 보냅니다. */
async function drag(page: Page, target: Locator, files: readonly Dropped[], drop = true) {
  const data = await page.evaluateHandle(
    (items) => {
      const transfer = new DataTransfer();
      for (const item of items) transfer.items.add(new File([Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0))], item.name, { type: item.type }));
      return transfer;
    },
    files.map((file) => ({ name: file.name, type: file.type, base64: Buffer.from(file.bytes).toString('base64') })),
  );
  await target.dispatchEvent('dragenter', { dataTransfer: data });
  await target.dispatchEvent('dragover', { dataTransfer: data });
  if (drop) await target.dispatchEvent('drop', { dataTransfer: data });
}

const zip = (): Dropped => {
  const file = fixtureZip();
  return { name: file.name, type: 'application/zip', bytes: file.buffer };
};

test('첫 화면과 불러오기 화면에서 저장소 zip을 끌어다 놓아 엽니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await page.goto('./');
  const home = page.getByTestId('home-zip-drop');
  await expect(home.getByRole('button', { name: '저장소 zip 고르기' })).toBeVisible();
  await expect(home).toContainText('파일을 여기로 끌어 놓거나, 아래 단추로 고르세요.');
  await expectNoAxeViolations(page);

  // 칸 위에 있는 동안은 놓을 수 있다고 알리고, 여러 개는 받지 않습니다.
  await drag(page, home, [zip()], false);
  await expect(home).toContainText('여기에 놓으면 파일을 읽습니다.');
  await drag(page, home, [zip(), zip()]);
  await expect(home.getByRole('alert')).toHaveText('파일을 하나만 놓으세요(놓은 파일 2개).');
  await expect(page).toHaveURL(/\/(?:#\/)?$/);

  await drag(page, home, [zip()]);
  await expect(page).toHaveURL(/#\/load$/);
  await expect(page.getByTestId('load-result')).toContainText(`파일 ${FIXTURE_SOURCE_COUNT}개를 열었습니다`);
  await expect(page.getByTestId('repo-zip-drop').getByRole('button', { name: '저장소 zip 고르기' })).toBeVisible();
  expect(await watcher.problems()).toEqual([]);
});

test('칸 밖에 놓은 파일은 브라우저가 열지 않습니다', async ({ page }) => {
  // 화면이 뜨는 순간(제목이 문서에 들어온 바로 뒤)부터 막아야 하므로, 그때와 다 뜬 뒤에 한 번씩 놓아 봅니다.
  await page.addInitScript(() => {
    const state = window as unknown as { stray: Record<string, unknown>; dropStray: (key: string) => void };
    state.stray = {};
    state.dropStray = (key) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['x'], 'x.txt', { type: 'text/plain' }));
      const send = (type: string) => {
        const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
        document.querySelector('h1')!.dispatchEvent(event);
        return event.defaultPrevented;
      };
      state.stray[key] = { over: send('dragover'), drop: send('drop') };
    };
    const observer = new MutationObserver(() => {
      if (!document.querySelector('h1')) return;
      observer.disconnect();
      state.dropStray('first');
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto('./#/load');
  await expect(page.getByTestId('repo-zip-drop')).toBeVisible();
  const outcome = await page.evaluate(() => {
    const state = window as unknown as { stray: Record<string, unknown>; dropStray: (key: string) => void };
    state.dropStray('later');
    return state.stray;
  });
  expect(outcome).toEqual({ first: { over: true, drop: true }, later: { over: true, drop: true } });
});

test('작업자 편집 파일을 가져오기 창에 끌어다 놓으면 작업자가 고친 화살표 모양 그대로 제안으로 깔립니다', async ({ page }) => {
  const watcher = await watchPage(page);
  await loadRoadmapLibrary(page);
  await createBundle(page);
  await page.goto('./#/roadmap');
  const editor = page.getByTestId('roadmap-editor');
  const sample = JSON.parse(await readFile('samples/roadmap/worker-edit.dsl-roadmap-edit.json', 'utf8')) as { edges: { id: string }[] };
  sample.edges = sample.edges.map((edge) => (edge.id === 'my-3' ? { ...edge, fromSide: 'left', toSide: 'left', bends: [-40], labelAt: 30 } : edge));
  const file: Dropped = { name: 'shaped.dsl-roadmap-edit.json', type: 'application/json', bytes: Buffer.from(JSON.stringify(sample)) };

  await editor.getByRole('menuitem', { name: '파일' }).click();
  await page.getByRole('menuitem', { name: /작업자 편집 가져오기/ }).click();
  const dialog = page.getByTestId('worker-file-dialog');
  await drag(page, dialog.getByTestId('worker-drop'), [file]);
  await expect(dialog.getByRole('status')).toContainText('shaped.dsl-roadmap-edit.json');
  await expect(dialog.getByRole('button', { name: '다른 파일 고르기' })).toBeVisible();
  await dialog.getByRole('button', { name: '제안으로 보기' }).click();

  // 제안 연결선은 작업자가 본 길(왼쪽 → 왼쪽, 상자 왼쪽 40px 밖)로 그립니다.
  const line = editor.locator('.rm-proposal-lines g[data-proposal="my-3"]');
  await expect(line.locator('text')).toHaveText('아니오');
  const box = await line.locator('.rm-proposal-line').evaluate((element) => {
    const { x, width } = (element as SVGPathElement).getBBox();
    return { x, width };
  });
  expect(box.x).toBe(-40);

  // 받아들이면 정본 화살표도 같은 모양입니다.
  const panel = editor.getByRole('region', { name: '오른쪽 패널' });
  const items = panel.locator('.rm-worker-item');
  await items.filter({ hasText: 'my-dec-1' }).getByRole('button', { name: '받아들이기' }).click();
  await items.filter({ hasText: 'my-3' }).getByRole('button', { name: '받아들이기' }).click();
  const accepted = await page.locator('.react-flow__edge[data-id="b-1-no"] .react-flow__edge-path').evaluate((element) => (element as SVGPathElement).getBBox().x);
  expect(accepted).toBe(-40);
  expect(await watcher.problems()).toEqual([]);
});
