// 사이트의 Shiki가 아는 언어 이름(데이터베이스 편집기 정책 B-26)을 만듭니다.
// 라이브러리 package.json의 shiki 판과 같은 판을 devDependencies에 두고 이 스크립트로 목록을 씁니다.
//
//   node scripts/gen-shiki-languages.ts          → src/core/convert/shiki-languages.ts를 다시 씀
//   node scripts/gen-shiki-languages.ts --check  → 목록이 설치된 shiki와 다르면 실패(단위 시험도 같은 비교를 함)
import { readFileSync, writeFileSync } from 'node:fs';
import { bundledLanguagesInfo } from 'shiki';

const OUT = new URL('../src/core/convert/shiki-languages.ts', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('../node_modules/shiki/package.json', import.meta.url), 'utf8')) as { version: string };

/** Shiki가 언어 문법 없이 받는 이름(@shikijs/primitive의 isSpecialLang) */
const SPECIAL = ['plaintext', 'txt', 'text', 'plain', 'ansi'];

export function shikiNames(): string[] {
  const names = new Set<string>(SPECIAL);
  for (const lang of bundledLanguagesInfo) {
    names.add(lang.id);
    for (const alias of lang.aliases ?? []) names.add(alias);
  }
  return [...names].map((name) => name.toLowerCase()).sort();
}

export function render(version: string, names: readonly string[]): string {
  const lines: string[] = [];
  let line = '';
  for (const name of names) {
    const next = line ? `${line} ${name}` : name;
    if (next.length > 100) {
      lines.push(line);
      line = name;
    } else line = next;
  }
  if (line) lines.push(line);
  return [
    '// 이 파일은 scripts/gen-shiki-languages.ts가 만듭니다. 손으로 고치지 않습니다.',
    `// 사이트의 Shiki가 아는 언어 이름과 별칭(Shiki ${version}, 데이터베이스 편집기 정책 B-26).`,
    '',
    `export const SHIKI_VERSION = '${version}';`,
    '',
    'export const SHIKI_LANGUAGES: ReadonlySet<string> = new Set(',
    '  [',
    ...lines.map((text) => `    '${text}',`),
    "  ]",
    "    .join(' ')",
    "    .split(' '),",
    ');',
    '',
  ].join('\n');
}

const text = render(pkg.version, shikiNames());
if (process.argv.includes('--check')) {
  if (readFileSync(OUT, 'utf8') !== text) {
    console.error('src/core/convert/shiki-languages.ts가 설치된 shiki와 다릅니다. node scripts/gen-shiki-languages.ts로 다시 쓰세요.');
    process.exit(1);
  }
  console.log(`언어 목록이 설치된 Shiki(${pkg.version})와 같습니다.`);
} else {
  writeFileSync(OUT, text);
  console.log(`언어 이름 ${shikiNames().length}개를 썼습니다(Shiki ${pkg.version}).`);
}
