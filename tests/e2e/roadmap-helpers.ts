import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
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

export async function createBundle(page: Page) {
  await page.goto('./#/bundle');
  await page.getByLabel('편집 묶음 이름').first().fill('평가 판단 더하기');
  await page.getByLabel('영문 요약').first().fill('eval-decision');
  await page.getByRole('button', { name: '편집 묶음 만들기' }).first().click();
  await expect(page.getByText('평가 판단 더하기').first()).toBeVisible();
}

