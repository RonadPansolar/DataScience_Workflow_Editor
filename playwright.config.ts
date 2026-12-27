import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

// GitHub Pages와 같은 하위 주소로 빌드 결과(dist)를 띄워 시험합니다.
// localhost는 모든 브라우저가 안전한 맥락(Web Crypto, 서비스 워커)으로 봅니다.
export const BASE_PATH = '/DataScience_Workflow_Editor/';
const PORT = 4173;

// 로컬에서 설치된 Chrome으로 돌릴 때: PW_CHROME_CHANNEL=chrome E2E_BROWSERS=chromium pnpm test:e2e
const chromeChannel = process.env.PW_CHROME_CHANNEL;
const browsers = new Set(
  (process.env.E2E_BROWSERS ?? 'chromium,firefox,webkit')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean),
);

type Project = NonNullable<PlaywrightTestConfig['projects']>[number];
const projects: Project[] = [];
const chromeUse = { ...devices['Desktop Chrome'], ...(chromeChannel ? { channel: chromeChannel } : {}) };

if (browsers.has('chromium')) {
  // 네트워크 흉내가 서비스 워커에 가리지 않도록, 오프라인 시험 밖에서는 서비스 워커를 막습니다.
  projects.push({ name: 'chromium', use: { ...chromeUse, serviceWorkers: 'block' }, testIgnore: /offline\.spec\.ts/ });
  projects.push({ name: 'chromium-offline', use: { ...chromeUse, serviceWorkers: 'allow' }, testMatch: /offline\.spec\.ts/ });
}
if (browsers.has('firefox')) {
  // 시험용 Firefox는 커서를 0.5초 멈추면 페이지가 아니라 브라우저 자체의 툴팁을 띄우며, 페이지에 "커서가 창을 떠남"을 알릴 때가 있습니다.
  // 그러면 편집기의 툴팁(같은 0.5초)이 뜨기 직전에 닫힙니다. 실제 Firefox에서는 생기지 않아 시험에서만 브라우저 툴팁을 끕니다.
  const firefoxUserPrefs = { 'browser.chrome.toolbar_tips': false, 'ui.tooltip.delay_ms': 600_000 };
  projects.push({ name: 'firefox', use: { ...devices['Desktop Firefox'], serviceWorkers: 'block', launchOptions: { firefoxUserPrefs } }, testIgnore: /offline\.spec\.ts/ });
}
if (browsers.has('webkit')) {
  projects.push({ name: 'webkit', use: { ...devices['Desktop Safari'], serviceWorkers: 'block' }, testIgnore: /offline\.spec\.ts/ });
}

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${PORT}${BASE_PATH}`,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node tests/e2e/static-server.ts --port ${PORT} --base ${BASE_PATH}`,
    url: `http://localhost:${PORT}${BASE_PATH}`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
  projects,
});
