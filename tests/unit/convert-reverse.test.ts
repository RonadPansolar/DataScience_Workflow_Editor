// 역변환 대응표(R-1~R-17)와 왕복 보장(데이터베이스 편집기 정책 9.3의 1~3)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildLinkIndex } from '../../src/core/convert/context.ts';
import { convertPage } from '../../src/core/convert/convert.ts';
import { reversePage } from '../../src/core/convert/reverse.ts';
import type { ConvertContext } from '../../src/core/convert/types.ts';

const index = buildLinkIndex(
  [
    {
      path: 'content/kb/theory/statistics/data-types.mdx',
      id: 'data-types',
      title: '자료형과 척도',
      aliases: [],
      formerIds: [],
      body: '## 핵심 요약\n\n<Block id="summary">\n\n요약\n\n</Block>\n\n<Block id="compare">\n\n표\n\n</Block>\n',
      isIndex: false,
    },
    { path: 'content/kb/theory/preprocessing/missing-values.mdx', id: 'missing-values', title: '결측치', aliases: [], formerIds: [], body: '<Block id="summary">\n\n요약\n\n</Block>\n', isIndex: false },
  ],
  ['content/kb/theory/statistics/_assets/data-types/data-types--scale.png'],
  new Map([['notebooks/pandas/pandas-fillna.ipynb', new Set(['fillna-median'])]]),
);

const ctx: ConvertContext = {
  path: 'content/kb/theory/statistics/data-types.mdx',
  fileId: 'data-types',
  kind: 'theory',
  isNew: false,
  templateOrder: {},
  tags: ['pandas', 'EDA'],
  index,
  today: '2026-12-13',
};
const FM = '---\nid: data-types\ntitle: 자료형과 척도\ntype: theory\ndescription: 설명\nstatus: draft\ndomain: statistics\ncreated: 2026-12-10\n---\n';

const R = (mdxBody: string) => reversePage(`${FM}\n${mdxBody}\n`, { fileId: 'data-types', index }).source.slice(FM.length + 1, -1);
const C = (source: string) => convertPage(source, ctx);

function roundTrip(mdxBody: string, expectedSource: string) {
  expect(R(mdxBody)).toBe(expectedSource);
  const back = C(`${FM}\n${expectedSource}\n`);
  expect(back.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
  expect(back.output).toBe(`${FM}\n${mdxBody}\n`);
}

describe('9.1 대응표(R)', () => {
  it('R-1 Callout', () => {
    roundTrip('<Callout type="idea" title="팁">\n\n본문\n\n</Callout>', '> [!tip] 팁\n> 본문');
    roundTrip('<Callout type="error" title="위험">\n\n본문\n\n</Callout>', '> [!danger] 위험\n> 본문');
    expect(R('<Callout title="준비">\n  들여 쓴 본문\n</Callout>')).toBe('> [!info] 준비\n> 들여 쓴 본문');
  });
  it('R-2 details', () => roundTrip('<details open>\n<summary>더 보기</summary>\n\n내용\n\n</details>', '> [!note]+ 더 보기\n> 내용'));
  it('R-3 Tabs', () =>
    roundTrip(
      "<Tabs items={['pandas', 'SQL']}>\n\n<Tab value=\"pandas\">\n\n```python\nx\n```\n\n</Tab>\n\n<Tab value=\"SQL\">\n\n```sql\ny\n```\n\n</Tab>\n\n</Tabs>",
      '> [!tab] pandas\n> ```python\n> x\n> ```\n\n> [!tab] SQL\n> ```sql\n> y\n> ```',
    ));
  it('R-4 Steps', () => roundTrip('<Steps>\n\n<Step>\n\n### 불러오기\n\n본문\n\n</Step>\n\n</Steps>', '> [!step] 불러오기\n> 본문'));
  it('R-5 Block: 문단 하나, 구조 블록 하나, 여러 블록', () => {
    roundTrip('<Block id="summary">\n\n요약 문단\n\n</Block>', '요약 문단 ^summary');
    roundTrip('<Block id="compare">\n\n| a |\n| --- |\n| 1 |\n\n</Block>', '| a |\n| --- |\n| 1 |\n\n^compare');
    roundTrip('<Block id="formula">\n\n설명:\n\n$$\nx\n$$\n\n</Block>', '%% block formula %%\n\n설명:\n\n$$\nx\n$$\n\n%% /block %%');
  });
  it('R-6 블록 앵커는 #^, 제목 앵커는 그대로', () => {
    roundTrip('![[missing-values#summary]]', '![[missing-values#^summary]]');
    roundTrip('[[data-types#summary|요약]] [[data-types#핵심 요약]]', '[[data-types#^summary|요약]] [[data-types#핵심 요약]]');
  });
  it('R-7 NotebookCell, Prerequisites, CollectionView, Cards', () => {
    roundTrip('<NotebookCell src="notebooks/pandas/pandas-fillna.ipynb#fillna-median" hideCode />', '```notebook\nsrc: notebooks/pandas/pandas-fillna.ipynb#fillna-median\nhideCode: true\n```');
    roundTrip('<CollectionView collection="code" layout="gallery" groupBy="library" />', '```collection\ncollection: code\nlayout: gallery\ngroupBy: library\n```');
    roundTrip(
      '<CollectionView\n  collection="step"\n  layout="table"\n  filter={{ phase: "du" }}\n  columns={["title", "crisp_task", "status"]}\n  includeDrafts\n/>',
      '```collection\ncollection: step\nlayout: table\nfilter:\n  phase: du\ncolumns: [title, crisp_task, status]\nincludeDrafts: true\n```',
    );
    roundTrip(
      '<Cards>\n  <Card title="결측치" href="/kb/theory/preprocessing/missing-values">빈 값</Card>\n  <Card title="단계" href="/kb/steps">할 일</Card>\n</Cards>',
      '```cards\n- title: 결측치\n  page: missing-values\n  text: 빈 값\n- title: 단계\n  href: /kb/steps\n  text: 할 일\n```',
    );
  });
  it('R-8 mark는 형광펜, 색표 밖의 색은 HTML', () => {
    roundTrip("<mark style={{backgroundColor: 'rgba(234, 179, 8, 0.3)', color: 'inherit'}}>노랑</mark>", '==노랑==');
    roundTrip("<mark style={{backgroundColor: 'rgba(59, 130, 246, 0.3)', color: 'inherit'}}>파랑</mark>", '==🔵파랑==');
    roundTrip("<mark style={{backgroundColor: '#ff0', color: 'inherit'}}>기타</mark>", '<mark style="background-color: #ff0">기타</mark>');
  });
  it('R-9 글씨색', () => roundTrip("<span style={{color: 'red'}}>빨강</span>", '<span style="color: red">빨강</span>'));
  it('R-10 strong, em, del', () => roundTrip('<strong>결측치(NaN)</strong>는', '**결측치(NaN)**는'));
  it('R-11 주석', () => {
    roundTrip('가 {/* 메모 */} 나', '가 %% 메모 %% 나');
    roundTrip('{/*\n여러 줄\n*\\/ 포함\n*/}', '%%\n여러 줄\n*/ 포함\n%%');
  });
  it('R-12 <br />', () => roundTrip('가<br />\n나', '가<br>\n나'));
  it('R-13 이스케이프', () => roundTrip('a \\{b\\} 1\\~5 \\< c \\$5', 'a {b\\} 1~5 < c \\$5'));
  it('R-14 각주는 그대로', () => roundTrip('가[^i1]\n\n[^i1]: 설명', '가[^i1]\n\n[^i1]: 설명'));
  it('R-15 _assets 이미지와 내부 링크', () => {
    expect(R('![척도](./_assets/data-types/data-types--scale.png)')).toBe('![[data-types--scale.png|척도]]');
    expect(R('[결측치](/kb/theory/preprocessing/missing-values)')).toBe('[[missing-values|결측치]]');
  });
  it('R-16 속성은 그대로', () => expect(reversePage(`${FM}\n본문\n`, { fileId: 'data-types', index }).source).toBe(`${FM}\n본문\n`));
  it('R-17 알 수 없는 JSX는 보존 블록', () => {
    const result = reversePage(`${FM}\n<Accordion title="x">\n  내용\n</Accordion>\n`, { fileId: 'data-types', index });
    expect(result.source).toBe(`${FM}\n\`\`\`mdx-raw\n<Accordion title="x">\n  내용\n</Accordion>\n\`\`\`\n`);
    expect(result.preserved).toBe(1);
    expect(C(result.source).output).toBe(`${FM}\n<Accordion title="x">\n  내용\n</Accordion>\n`);
  });
});

const SAMPLES = [
  '## 제목\n\n**굵게**와 *기울임*, ~~취소~~, `코드`, $x^2$\n\n- 가\n  - 나\n- [ ] 할 일\n\n1. 하나\n2. 둘',
  '> [!warning] 주의\n> **굵게** 본문\n>\n> - 목록\n\n| a | b |\n| --- | :---: |\n| [[data-types\\|척도]] | x \\| y |',
  '==형광펜== <u>밑줄</u> <kbd>K</kbd> %%메모%% a {b} 1~5 < c $ 5',
  '문단 ^blk\n\n%% block two %%\n\n가\n\n나\n\n%% /block %%\n\n![[data-types#^summary]]',
  '> [!tab] a\n> 가\n\n> [!tab] b\n> 나\n\n> [!step] 단계\n> 본문\n\n```collection\ncollection: all\nlayout: board\n```',
  '__굵게__ _기울임_ **결측치(NaN)**는 <b>b</b> <span style="color: red">r</span> ==🟢초록==',
  '각주^[인라인] 와 [^1]\n\n[^1]: 정의\n\n```notebook\nnotebooks/pandas/pandas-fillna.ipynb#fillna-median\n```',
];

describe('9.3 왕복 보장', () => {
  for (const [n, sample] of SAMPLES.entries()) {
    it(`표본 ${n + 1}: 고정점 C(R(C(s))) = C(s), 정규 출력 보존 C(R(y)) = y`, () => {
      const first = C(`${FM}\n${sample}\n`);
      expect(first.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
      const reversed = reversePage(first.output, { fileId: 'data-types', index });
      const second = C(reversed.source);
      expect(second.output).toBe(first.output);
      // 결정성: 같은 입력이면 같은 출력
      expect(C(`${FM}\n${sample}\n`).output).toBe(first.output);
    });
  }

  it('표본 문서(samples/all-syntax.md)의 출력이 기대 출력과 같다', () => {
    const source = readFileSync(new URL('../../samples/all-syntax.md', import.meta.url), 'utf8');
    const expected = readFileSync(new URL('../../samples/all-syntax.expected.md', import.meta.url), 'utf8');
    const result = convertPage(source, ctx);
    expect(result.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
    expect(result.output).toBe(expected);
    const again = convertPage(reversePage(result.output, { fileId: 'data-types', index }).source, ctx);
    expect(again.output).toBe(result.output);
  });
});
