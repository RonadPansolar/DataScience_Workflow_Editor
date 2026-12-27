import { expect, test } from '@playwright/test';
import { createBundle, extensionFiles, loadRoadmapLibrary, methodFiles, slottedRoadmap } from './roadmap-helpers.ts';

// 임시: 시험용 Firefox에서 까닭 상자가 뜨지 않는 까닭을 좁힙니다. 원인을 찾으면 지웁니다.
const LONG = '고객 이탈 예측 기본 실험';
for (const [name, title, poll] of [
  ['짧은 제목, 기다리기', '고객', 'wait'],
  ['긴 제목, 기다리기', LONG, 'wait'],
  ['짧은 제목, 역할로 찾기', '고객', 'role'],
  ['긴 제목, 역할로 찾기', LONG, 'role'],
  ['긴 제목, 클래스로 찾기', LONG, 'css'],
] as const)
  for (let run = 0; run < 2; run += 1)
    test(`hover ${name} ${run}`, async ({ page, browserName }) => {
      test.skip(browserName !== 'firefox');
      await page.addInitScript(() => {
        const log: string[] = [];
        Object.assign(window, { hoverLog: log });
        const name = (node: EventTarget | null) => (node instanceof Element ? `${node.tagName}.${node.getAttribute('class') ?? ''}`.slice(0, 40) : String(node));
        for (const type of ['pointerover', 'pointerout', 'pointermove', 'scroll', 'keydown', 'click'])
          window.addEventListener(type, (event) => {
            const e = event as PointerEvent;
            log.push(`${Math.round(performance.now())} ${type} ${name(e.target)} -> ${name(e.relatedTarget ?? null)} @${e.clientX},${e.clientY} ${e.pointerType}`);
          }, true);
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await loadRoadmapLibrary(page, [...extensionFiles(), ...methodFiles(), slottedRoadmap()]);
      await createBundle(page);
      await page.goto('./#/roadmap');
      await page.getByRole('group', { name: '화면', exact: true }).getByRole('button', { name: '레시피' }).click();
      await page.getByTestId('recipes').getByRole('button', { name: '레시피 만들기' }).click();
      const dialog = page.getByTestId('recipe-dialog');
      await dialog.getByTestId('recipe-title').fill(title);
      await dialog.getByTestId('recipe-id').fill('recipe-churn-test');
      await dialog.getByRole('button', { name: '레시피 만들기' }).click();
      const composer = page.getByTestId('recipe-composer');
      const state = composer.getByTestId('recipe-state');
      const mark = (text: string) => page.evaluate((line) => (window as unknown as { hoverLog: string[] }).hoverLog.push(`${Math.round(performance.now())} ---- ${line}`), text);
      await expect(state).toHaveText(/고칠 것 1/);
      const out: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        await mark(`시도 ${i}`);
        await page.mouse.move(700, 850);
        await state.hover();
        if (poll === 'wait') await page.waitForTimeout(1800);
        else await expect(poll === 'role' ? composer.getByRole('tooltip') : composer.locator('.editor-tooltip-wide:not([hidden])')).toBeVisible({ timeout: 1800 }).catch(() => undefined);
        const seen = await page.evaluate(() => {
          const tip = document.querySelector<HTMLElement>('.editor-tooltip-wide');
          const label = document.querySelector('[data-testid="recipe-state"]');
          const box = label?.getBoundingClientRect();
          return `hidden=${tip?.hidden} hover=${label?.matches(':hover')} label=${box?.x},${box?.y},${box?.width}x${box?.height} style=${tip?.getAttribute('style')}`;
        });
        await mark(seen);
        out.push(seen);
      }
      const lines = await page.evaluate(() => (window as unknown as { hoverLog: string[] }).hoverLog);
      const from = lines.findIndex((line) => line.includes('시도 0'));
      console.log([`HL [${name} ${run}]`, ...lines.slice(from).map((line) => `HL ${line}`)].join('\n'));
      expect(out.length).toBe(4);
    });
