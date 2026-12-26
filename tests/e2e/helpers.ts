import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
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

/** 두 편집기는 창을 꽉 채우고 칸 안에서만 스크롤합니다. 문서 전체가 창보다 커지면 화면 틀 밖으로 밀려날 수 있습니다. */
export async function expectNoPageScroll(page: Page, where: string): Promise<void> {
  const over = await page.evaluate(() => {
    const root = document.scrollingElement!;
    return { down: root.scrollHeight - root.clientHeight, right: root.scrollWidth - root.clientWidth };
  });
  expect(over, `${where}: 창 전체에 스크롤이 생김`).toEqual({ down: 0, right: 0 });
}
