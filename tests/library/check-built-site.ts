// 라이브러리 빌드 시험의 마지막 확인: 표본 새 페이지가 빌드한 사이트에 제대로 그려졌는지 봅니다.
// 빌드가 통과해도 .md로 읽힌 페이지는 <Block>이 조용히 사라지고 {/* */} 주석이 글자로 남을 수 있어(2026-12-23 4단계 확인에서 찾음),
// 표본의 블록 표시(^id, %% block id %%)가 모두 data-block으로 나왔는지와 MDX 문법이 글자로 새지 않았는지 확인합니다.
//
// 사용법: node tests/library/check-built-site.ts --site <라이브러리의 out 폴더>
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SAMPLES = new URL('../../samples/types/', import.meta.url);

/** 표본 편집 원문과 사이트 주소(build-samples.ts의 새 페이지와 같음) */
const NEW_PAGES = [
  { file: 'theory.md', url: 'kb/theory/statistics/variance-and-standard-deviation', image: true },
  { file: 'code.md', url: 'kb/code/pandas/pandas-value-counts', image: false },
  { file: 'error.md', url: 'kb/errors/pandas/pandas-valueerror-length-mismatch', image: false },
  { file: 'term.md', url: 'kb/glossary/term-variance', image: false },
  { file: 'guide.md', url: 'kb/guides/guide-customer-data-quality', image: false },
] as const;

/** 편집 원문의 블록 표시: 문단 끝 `^id`와 `%% block id %%` */
export function blockIds(source: string): string[] {
  const ids = new Set<string>();
  let fence = false;
  for (const line of source.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const marker = /^%%\s*block\s+([a-z0-9-]+)\s*%%\s*$/.exec(line.trim());
    if (marker) ids.add(marker[1]!);
    const tail = /(?:^|\s)\^([a-z0-9-]+)\s*$/.exec(line);
    if (tail) ids.add(tail[1]!);
  }
  return [...ids];
}

function main(argv: readonly string[]): number {
  const at = argv.indexOf('--site');
  const site = at >= 0 ? argv[at + 1] : undefined;
  if (!site) {
    console.error('사용법: node tests/library/check-built-site.ts --site <라이브러리의 out 폴더>');
    return 1;
  }
  const root = resolve(site);
  const problems: string[] = [];
  for (const page of NEW_PAGES) {
    const htmlPath = [join(root, page.url, 'index.html'), join(root, `${page.url}.html`)].find((path) => existsSync(path));
    if (!htmlPath) {
      problems.push(`${page.url}: 빌드한 페이지가 없습니다`);
      continue;
    }
    const html = readFileSync(htmlPath, 'utf8');
    const source = readFileSync(new URL(page.file, SAMPLES), 'utf8');
    for (const id of blockIds(source)) {
      if (!html.includes(`data-block="${id}"`)) problems.push(`${page.url}: 블록 "${id}"가 그려지지 않았습니다(<Block>이 사라짐)`);
    }
    if (/\{\/\*|&lt;Block|<Block/.test(html)) problems.push(`${page.url}: MDX 문법이 글자로 남았습니다({/* */} 또는 <Block>)`);
    if (page.image && !/<img[^>]+_assets|<img[^>]+variance-and-standard-deviation--/.test(html)) problems.push(`${page.url}: 그림이 없습니다`);
  }
  if (problems.length > 0) {
    console.error(`새 페이지 확인 실패 ${problems.length}건:`);
    for (const problem of problems) console.error(`- ${problem}`);
    return 1;
  }
  console.log(`새 페이지 ${NEW_PAGES.length}쪽: 블록 표시와 그림이 모두 그려졌고 MDX 문법이 글자로 남지 않았습니다.`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2));
