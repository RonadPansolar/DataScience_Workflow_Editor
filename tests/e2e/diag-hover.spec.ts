import { test, type Page } from '@playwright/test';
import { createBundle, extensionFiles, loadRoadmapLibrary, methodFiles, slottedRoadmap } from './roadmap-helpers.ts';

// 임시: 시험용 Firefox에서 커서가 떠난 것처럼 되는 까닭을 찾으려고 이벤트를 적습니다. 원인을 찾으면 지웁니다.
async function record(page: Page) {
  await page.evaluate(() => {
    const log: string[] = [];
    Object.assign(window, { hoverLog: log });
    const t0 = performance.now();
    const at = () => String(Math.round(performance.now() - t0));
    const name = (node: EventTarget | null) => (node instanceof Element ? `${node.tagName}.${node.getAttribute('class') ?? ''}`.slice(0, 44) : String(node));
    for (const type of ['pointerover', 'pointerout', 'mousemove', 'scroll', 'resize', 'blur', 'focus', 'visibilitychange'])
      window.addEventListener(type, (event) => {
        const e = event as PointerEvent;
        log.push(`${at()} ${type} ${name(e.target)} -> ${name(e.relatedTarget ?? null)} @${e.clientX},${e.clientY} trusted=${e.isTrusted} buttons=${e.buttons}`);
      }, true);
    let last: Element | null = null;
    let text = '';
    new MutationObserver(() => {
      const el = document.querySelector('[data-testid="recipe-state"]');
      const tip = document.querySelector('.editor-tooltip-wide');
      const box = el?.getBoundingClientRect();
      const now = `${el?.textContent} tip=${tip ? !(tip as HTMLElement).hidden : '-'} x=${box?.x} y=${box?.y}`;
      if (el !== last || now !== text) log.push(`${at()} ${el === last ? 'same' : 'NEW'} ${now}`);
      last = el;
      text = now;
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
}
for (let run = 0; run < 6; run += 1)
  test(`hover ${run}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'firefox');
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles(), slottedRoadmap()]);
    await createBundle(page);
    await page.goto('./#/roadmap');
    await page.getByRole('group', { name: '화면', exact: true }).getByRole('button', { name: '레시피' }).click();
    await page.getByTestId('recipes').getByRole('button', { name: '레시피 만들기' }).click();
    const dialog = page.getByTestId('recipe-dialog');
    await dialog.getByTestId('recipe-title').fill('고객');
    await dialog.getByTestId('recipe-id').fill('recipe-x');
    await record(page);
    await dialog.getByRole('button', { name: '레시피 만들기' }).click();
    for (let i = 0; i < 3; i += 1) {
      await page.mouse.move(700, 850);
      await page.getByTestId('recipe-state').hover();
      await page.waitForTimeout(3000);
      await page.evaluate(() => (window as unknown as { hoverLog: string[] }).hoverLog.push('---- 3초 뒤'));
    }
    const lines = await page.evaluate(() => (window as unknown as { hoverLog: string[] }).hoverLog);
    console.log(`HOVERLOG ${run}\n${lines.map((line) => `HL${run} ${line}`).join('\n')}`);
  });
