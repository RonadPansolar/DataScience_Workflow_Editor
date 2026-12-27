import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { FIXTURE_COMMIT, fixtureFiles, mockGitHub, type MockGitHubOptions } from '../helpers/fixture-library.ts';
import { buildGitHubZip } from '../helpers/zip-builder.ts';

/** 페이지가 열리기 전부터 CSP 위반과 스크립트 오류를 모읍니다. */
export async function watchPage(page: Page): Promise<{ problems: () => Promise<string[]> }> {
  const errors: string[] = [];
  // "ResizeObserver loop …"는 관찰 알림이 다음 차례로 미뤄졌다는 브라우저의 알림이고 오류가 아닙니다(사양상 무해).
  // 캔버스(React Flow)의 노드 크기 관찰에서 WebKit이 냅니다. 다른 페이지 오류는 모두 잡습니다.
  page.on('pageerror', (error) => {
    if (/^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/.test(error.message)) return;
    errors.push(`pageerror: ${error.message}`);
  });
  await page.addInitScript(() => {
    const store: string[] = [];
    Object.defineProperty(window, '__cspViolations', { value: store });
    document.addEventListener('securitypolicyviolation', (event) => {
      store.push(`CSP ${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return {
    problems: async () => [
      ...errors,
      ...(await page.evaluate(() => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [])),
    ],
  };
}

const GITHUB_URL = /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//;

/** GitHub API와 raw 주소의 요청을 시험용 라이브러리로 답합니다. 다시 부르면 앞의 답을 바꿉니다. */
export async function routeGitHub(page: Page, options: MockGitHubOptions & { files?: ReadonlyMap<string, Uint8Array> } = {}): Promise<{ calls: string[] }> {
  const { fetchFn, calls } = mockGitHub(options.files ?? fixtureFiles(), options);
  await page.unroute(GITHUB_URL);
  await page.route(GITHUB_URL, async (route) => {
    const response = await fetchFn(route.request().url());
    const headers: Record<string, string> = {
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'X-RateLimit-Remaining, X-RateLimit-Reset',
    };
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
  });
  return { calls };
}

export function fixtureZip(commit: string | null = FIXTURE_COMMIT): { name: string; mimeType: string; buffer: Buffer } {
  return {
    name: 'DataScience_Workflow_Library-main.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(buildGitHubZip(fixtureFiles(), { commit })),
  };
}

export async function expectNoAxeViolations(page: Page): Promise<void> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  // 로드맵 캔버스의 노드(React Flow, data-id)는 누를 크기(WCAG 2.5.8)의 "같은 일을 하는 다른 컨트롤" 예외입니다.
  // 왼쪽 패널의 개요 나무가 모든 노드를 같은 크기 규칙의 단추로 고르게 합니다(정책안 15.5). 캔버스 밖으로 잘린 노드가 패널 단추와
  // 겹친다고 보는 경우도 같은 까닭으로 뺍니다. 다른 규칙은 노드에도 그대로 적용됩니다.
  const flowNode = (selector: string) => /data-id=|react-flow__node/.test(selector);
  const violations = result.violations
    .map((v) =>
      v.id !== 'target-size'
        ? v
        : {
            ...v,
            nodes: v.nodes.filter(
              (n) => !flowNode(n.target.join(' ')) && !n.any.every((check) => (check.relatedNodes ?? []).length > 0 && (check.relatedNodes ?? []).some((related) => flowNode(related.target.join(' ')))),
            ),
          },
    )
    .filter((v) => v.nodes.length > 0);
  const summary = violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`);
  expect(summary).toEqual([]);
}

export async function openRepoZip(page: Page, file = fixtureZip()): Promise<void> {
  await page.goto('./#/load');
  await page.getByTestId('repo-zip-drop').locator('input[type=file]').setInputFiles(file);
}

/**
 * CodeMirror 편집기의 글. 원문 모드에서는 줄마다 글이 그대로 보이므로 .cm-line을 모읍니다(짧은 시험 페이지는 모두 그려짐).
 * 실시간 미리보기에서는 숨긴 기호가 빠지니, 정확한 글이 필요하면 먼저 원문 모드로 바꿉니다.
 */
export async function editorText(page: Page): Promise<string> {
  return page.getByTestId('page-editor-text').evaluate((element) => [...element.querySelectorAll('.cm-line')].map((line) => line.textContent ?? '').join('\n'));
}

/** 편집기의 글을 통째로 바꿉니다(모두 고르기 + 글 넣기). */
export async function setEditorText(page: Page, text: string): Promise<void> {
  const content = page.getByTestId('page-editor-text');
  await content.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
}

/** 원문 모드로 바꾸고 글이 그려질 때까지 기다립니다. */
export async function sourceMode(page: Page): Promise<void> {
  await page.getByTestId('mode-source').click();
  await expect(page.getByTestId('mode-source')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('page-editor-text').locator('.cm-line').first()).toBeVisible();
}

/** 접는 칸(Fold)을 폅니다. 이미 펴져 있으면 그대로 둡니다. */
export async function openFold(scope: Page | Locator, id: string): Promise<Locator> {
  const fold = scope.locator(`details[data-fold="${id}"]`);
  if (!(await fold.evaluate((element) => (element as HTMLDetailsElement).open))) await fold.locator(':scope > summary').click();
  await expect(fold).toHaveAttribute('open', '');
  return fold;
}

/**
 * 누를 수 있는 것은 누를 수 있게 보여야 합니다(화면 규칙 1, 관리자 제보 2026-12-26 "슬롯 더하기가 단추인 줄 몰랐다").
 * 보이는 것마다 커서가 손 모양이고(끄는 것은 grab·resize), 못 누르는 것은 not-allowed이며, 표 안에서 무엇을 바꾸는 단추는 테두리가 있습니다.
 */
export async function expectClearControls(page: Page, where: string): Promise<void> {
  const wrong = await page.evaluate(() => {
    const out: string[] = [];
    const selector = 'button, a[href], summary, select, [role="button"], [role="tab"], [role="treeitem"], [role="menuitem"], [role="option"], input[type="checkbox"], input[type="radio"]';
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      const box = element.getBoundingClientRect();
      if (box.width < 2 || box.height < 2 || element.closest('.sr-only')) continue;
      const style = getComputedStyle(element);
      const name = `${element.tagName.toLowerCase()} "${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30)}"`;
      const off = element.matches(':disabled, [aria-disabled="true"]');
      if (off ? style.cursor !== 'not-allowed' : !/pointer|grab|resize|crosshair/.test(style.cursor)) out.push(`${name}: 커서 ${style.cursor}`);
      // 지금 쓸 수 없는 단추는 흐리게(읽기 전용 폼의 칸은 값을 읽어야 하므로 보지 않음): 투명도를 낮추거나 둘레의 글과 다른 색으로 그립니다.
      if (off && element.matches('button, [role="button"], [role="menuitem"]')) {
        let opacity = 1;
        for (let up: HTMLElement | null = element; up; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
        if (opacity === 1 && element.parentElement && style.color === getComputedStyle(element.parentElement).color) out.push(`${name}: 쓸 수 없는데 흐리지 않음`);
      }
      // 밑줄만 있는 단추는 다른 자리로 가는 것에만 씁니다. 표 안의 아이콘 달린 단추는 무엇을 바꾸는 일이므로 테두리가 있어야 합니다.
      if (element.matches('table button') && element.querySelector('svg') && style.borderTopStyle === 'none') out.push(`${name}: 테두리 없음`);
    }
    return out;
  });
  expect(wrong, `${where}: 누를 수 있는 것으로 보이지 않음`).toEqual([]);
}

/** 두 편집기는 창을 꽉 채우고 칸 안에서만 스크롤합니다. 문서 전체가 창보다 커지면 화면 틀 밖으로 밀려날 수 있습니다. */
export async function expectNoPageScroll(page: Page, where: string): Promise<void> {
  const over = await page.evaluate(() => {
    const root = document.scrollingElement!;
    return { down: root.scrollHeight - root.clientHeight, right: root.scrollWidth - root.clientWidth };
  });
  expect(over, `${where}: 창 전체에 스크롤이 생김`).toEqual({ down: 0, right: 0 });
}
