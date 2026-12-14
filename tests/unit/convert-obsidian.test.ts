import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { utf8 } from '../../src/core/bytes.ts';
import { buildConvertLibrary, contextFor } from '../../src/core/convert/context.ts';
import { convertPage } from '../../src/core/convert/convert.ts';
import { reversePage } from '../../src/core/convert/reverse.ts';
import { buildKbIndex } from '../../src/core/kb/kb-index.ts';

// Obsidian 표기 범위(데이터베이스 편집기 정책 13.2): Obsidian 도움말이 다루는 표기를 모은 표본(samples/obsidian-help-syntax.md)이
// 모두 정해진 규칙(4~9절)으로 처리되어 "알 수 없는 표기"(U-0)가 없어야 합니다.

const SAMPLE = readFileSync(new URL('../../samples/obsidian-help-syntax.md', import.meta.url), 'utf8');
const PATH = 'content/kb/theory/statistics/obsidian-syntax-sample.md';
const RULE = /^(P|B|I|L|C|T|A|X|U|R)-\d+[a-z]?$/;

function library() {
  const kb = buildKbIndex([
    { path: 'content/kb/theory/statistics/data-types.mdx', text: '---\nid: data-types\ntitle: 데이터 유형\ntype: theory\n---\n\n## 명목형\n\n<Block id="summary">\n\n요약\n\n</Block>\n' },
  ]);
  const files = new Map([['content/tags.json', utf8(JSON.stringify({ tags: [{ name: '통계' }, { name: 'nested-tag' }] }))]]);
  return buildConvertLibrary({
    kb,
    read: (path) => files.get(path),
    paths: ['content/kb/theory/statistics/data-types.mdx', 'content/kb/theory/statistics/_assets/obsidian-syntax-sample/obsidian-syntax-sample--figure.png'],
  });
}

describe('Obsidian 표기 범위(정책 13.2)', () => {
  const lib = library();
  const ctx = contextFor(lib, PATH, { isNew: true, today: '2026-12-14' });
  const result = convertPage(SAMPLE, ctx);

  it('모든 표기가 정해진 규칙으로 처리되고 알 수 없는 표기(U-0)가 없습니다', () => {
    expect(result.diagnostics.filter((item) => item.rule === 'U-0')).toEqual([]);
    expect(result.diagnostics.filter((item) => !RULE.test(item.rule)).map((item) => item.rule)).toEqual([]);
  });

  it('막히는 것은 사이트 규칙으로 정한 것(본문의 # 제목)뿐이고 나머지는 근사·정규화입니다', () => {
    expect(result.diagnostics.filter((item) => item.level === 'error').map((item) => `${item.rule}:${item.line}`)).toEqual(['B-2:24']);
    expect(new Set(result.diagnostics.filter((item) => item.level === 'notice').map((item) => item.rule))).toEqual(new Set(['B-4', 'B-16', 'C-3', 'C-7', 'T-6']));
  });

  it('출력을 역변환해 다시 바꾸면 같은 출력입니다(왕복)', () => {
    const again = convertPage(reversePage(result.output, { fileId: 'obsidian-syntax-sample', index: lib.index }).source, ctx);
    expect(again.output).toBe(result.output);
  });
});
