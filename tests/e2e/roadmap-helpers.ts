import { readdirSync, readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import type { RoadmapSlot } from '@dsl/schema/extension';
import { utf8 } from '../../src/core/bytes.ts';
import { buildGitHubZip } from '../helpers/zip-builder.ts';
import { BASE_CHANGELOG, BASE_TEXT, fixtureTexts } from '../helpers/roadmap-fixture.ts';
import { routeGitHub } from './helpers.ts';

// 로드맵 편집기 브라우저 시험이 함께 쓰는 준비: 라이브러리 f1d89ff의 로드맵 표본을 불러오고 편집 묶음을 만듭니다.

export const COMMIT = 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee0a';

function roadmapFiles(): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  files.set('content/roadmap/crisp-dm.json', utf8(BASE_TEXT));
  files.set('content/roadmap/CHANGELOG.md', utf8(BASE_CHANGELOG));
  for (const page of fixtureTexts()) files.set(page.path, utf8(page.text));
  return files;
}

const EXTENSION = new URL('../../samples/extension/base/', import.meta.url);
const extensionText = (name: string) => utf8(readFileSync(new URL(name, EXTENSION), 'utf8'));

/** 확장을 받는 라이브러리(통제 어휘, 방법·방법군 템플릿, 지식 베이스 메뉴)의 파일 */
export function extensionFiles(): [string, Uint8Array][] {
  return [
    ['content/roadmap/vocab.json', extensionText('vocab.json')],
    ['templates/method.mdx', extensionText('templates/method.mdx')],
    ['templates/family.mdx', extensionText('templates/family.mdx')],
    ['content/kb/meta.json', utf8('{\n  "title": "지식 베이스",\n  "pages": [\n    "steps",\n    "theory",\n    "..."\n  ]\n}\n')],
  ];
}

const METHODS = new URL('../../samples/extension/content/kb/methods/', import.meta.url);
/** 견본 방법과 방법군 페이지 */
export const methodFiles = (): [string, Uint8Array][] =>
  readdirSync(METHODS, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.mdx'))
    .map((name) => [`content/kb/methods/${name.replaceAll('\\', '/')}`, utf8(readFileSync(new URL(name, METHODS), 'utf8'))]);

export async function loadRoadmapLibrary(page: Page, more: readonly (readonly [string, Uint8Array])[] = []) {
  const files = new Map([...roadmapFiles(), ...more]);
  await routeGitHub(page, { files, commit: COMMIT });
  await page.goto('./#/load');
  await page
    .getByTestId('repo-zip-drop')
    .locator('input[type=file]')
    .setInputFiles({ name: 'DataScience_Workflow_Library-main.zip', mimeType: 'application/zip', buffer: Buffer.from(buildGitHubZip(files, { commit: COMMIT })) });
  await expect(page.getByTestId('load-result')).toContainText('열었습니다');
}

/** 문제 목록(아래 패널)을 엽니다. 평소에는 접혀 있고 옵션 막대의 "문제 N"이 엽니다. */
export async function openProblems(page: Page): Promise<Locator> {
  const editor = page.getByTestId('roadmap-editor');
  const badge = editor.getByRole('button', { name: /^문제 \d+ 목록 보기$/ });
  if ((await badge.getAttribute('aria-expanded')) !== 'true') await badge.click();
  const bottom = editor.getByRole('region', { name: '아래 패널' });
  await expect(bottom).toBeVisible();
  return bottom;
}

/** 고칠 수 있는 캔버스가 열릴 때까지 기다립니다. */
export async function expectEditable(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="roadmap-canvas"] .react-flow__node').first()).toBeVisible();
  await expect(page.getByTestId('roadmap-canvas')).not.toContainText('읽기 전용');
}

export async function createBundle(page: Page) {
  await page.goto('./#/bundle');
  await page.getByLabel('편집 묶음 이름').first().fill('평가 판단 더하기');
  await page.getByLabel('영문 요약').first().fill('eval-decision');
  await page.getByRole('button', { name: '편집 묶음 만들기' }).first().click();
  await expect(page.getByText('평가 판단 더하기').first()).toBeVisible();
}


/** 방법 셋을 받는 학습 알고리즘 슬롯과, 함께 쓰는 전처리 슬롯이 든 로드맵(레시피 시험) */
export function slottedRoadmap(): [string, Uint8Array] {
  const slots = JSON.parse(readFileSync(new URL('../../samples/extension/slots.json', import.meta.url), 'utf8')) as Record<string, RoadmapSlot[]>;
  const roadmap = JSON.parse(BASE_TEXT) as { nodes: { id: string; slots?: RoadmapSlot[] }[] };
  for (const node of roadmap.nodes) if (slots[node.id]) node.slots = slots[node.id]!;
  return ['content/roadmap/crisp-dm.json', utf8(`${JSON.stringify(roadmap, null, 2)}\n`)];
}
