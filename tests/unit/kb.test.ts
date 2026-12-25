import { describe, expect, it } from 'vitest';
import { listProp, numberProp, readFrontMatter, stringProp } from '../../src/core/kb/front-matter.ts';
import { buildKbIndex, isKbPagePath } from '../../src/core/kb/kb-index.ts';
import { parseWikiTarget, plainHeading, scanMarkdown } from '../../src/core/kb/scan.ts';

describe('속성 블록', () => {
  it('YAML 속성과 본문 시작 줄을 읽고, 날짜는 글자로 둡니다', () => {
    const text = '---\nid: data-types\ntitle: 데이터 유형\norder: 3\ncreated: 2026-12-10\ntags:\n  - EDA\n  - 통계\nempty: []\n---\n\n## 명목형\n';
    const front = readFrontMatter(text);
    expect(front.error).toBeNull();
    expect(front.data).toMatchObject({ id: 'data-types', order: 3, created: '2026-12-10', tags: ['EDA', '통계'], empty: [] });
    expect(front.bodyLine).toBe(11);
    expect(front.body.split('\n')[1]).toBe('## 명목형');
    expect(stringProp(front.data, 'title')).toBe('데이터 유형');
    expect(numberProp(front.data, 'order')).toBe(3);
    expect(listProp(front.data, 'tags')).toEqual(['EDA', '통계']);
  });

  it('속성 블록이 없거나 닫히지 않았거나 YAML이 틀리면 까닭을 알려 줍니다', () => {
    expect(readFrontMatter('# 제목\n').data).toBeNull();
    expect(readFrontMatter('# 제목\n').bodyLine).toBe(1);
    expect(readFrontMatter('---\nid: a\n').error).toContain('닫는');
    const broken = readFrontMatter('---\nid: [a\n---\n본문');
    expect(broken.data).toBeNull();
    expect(broken.error).toContain('YAML');
    expect(readFrontMatter('---\n- a\n- b\n---\n').error).toContain('이름: 값');
    expect(readFrontMatter('﻿---\nid: bom\n---\n').data).toEqual({ id: 'bom' });
  });
});

describe('본문 훑기', () => {
  it('코드 블록과 수식 블록 안의 # 줄과 링크는 건너뜁니다', () => {
    const body = ['## 첫 제목', '', '```python', '# 주석', 'x = "[[not-a-link]]"', '```', '', '$$', '# 아님', '$$', '', '### 둘째 **굵게**', '[[data-types|유형]]와 `[[코드]]`, ![[missing-values#^definition]]'].join('\n');
    const result = scanMarkdown(body, 10);
    expect(result.headings).toEqual([
      { level: 2, text: '첫 제목', line: 10 },
      { level: 3, text: '둘째 굵게', line: 21 },
    ]);
    expect(result.links).toEqual([
      { target: 'data-types', anchor: null, alias: '유형', embed: false, line: 22 },
      { target: 'missing-values', anchor: '^definition', alias: null, embed: true, line: 22 },
    ]);
  });

  it('네 개 백틱 펜스 안의 세 개 백틱 줄은 블록을 닫지 않습니다', () => {
    const body = ['````markdown', '```', '## 안쪽', '```', '````', '## 바깥'].join('\n');
    expect(scanMarkdown(body).headings.map((heading) => heading.text)).toEqual(['바깥']);
  });

  it('MDX 주석 안의 링크와 제목은 세지 않고, 주석 앞뒤와 코드 안의 주석 모양은 그대로 봅니다', () => {
    const body = [
      '{/* 다른 페이지 링크는 [[id]], 블록으로 가려면 [[id#^블록]].',
      '## 주석 안 제목',
      '```',
      '![[{{id}}--설명.webp|그림]] */}',
      '## 바깥 제목',
      '[[앞]] {/* [[안]] */} [[뒤]]',
      '`{/*` [[코드-뒤]] `*/}`',
      '```mdx',
      '{/* 코드 블록 안은 주석이 아님',
      '```',
      '[[끝]]',
    ].join('\n');
    const result = scanMarkdown(body);
    expect(result.headings).toEqual([{ level: 2, text: '바깥 제목', line: 5 }]);
    expect(result.links.map((link) => [link.target, link.line])).toEqual([['앞', 6], ['뒤', 6], ['코드-뒤', 7], ['끝', 11]]);
  });

  it('이미지 삽입은 페이지 링크로 세지 않습니다', () => {
    const body = '![[data-types--levels.webp|네 유형의 관계|600]]\n![[data-types--old.BMP|그림]]\n![[data-types#summary]]\n[[data-types]]';
    expect(scanMarkdown(body).links.map((link) => [link.target, link.embed])).toEqual([['data-types', true], ['data-types', false]]);
  });

  it('위키링크의 대상, 앵커, 별칭과 표 안의 \\| 를 나눕니다', () => {
    expect(parseWikiTarget('id#제목|보일 글자')).toEqual({ target: 'id', anchor: '제목', alias: '보일 글자' });
    expect(parseWikiTarget('id\\|별칭')).toEqual({ target: 'id', anchor: null, alias: '별칭' });
    expect(parseWikiTarget('#요약')).toEqual({ target: '', anchor: '요약', alias: null });
    expect(plainHeading('[[a|별칭]]과 `코드` ##')).toBe('별칭과 코드');
  });
});

describe('페이지 색인', () => {
  const files = [
    { path: 'content/kb/steps/index.mdx', text: '---\nid: steps\ntitle: 작업 단계\n---\n' },
    { path: 'content/kb/steps/du/index.mdx', text: '---\nid: phase-du\ntitle: 데이터 이해\norder: 2\n---\n' },
    { path: 'content/kb/steps/bu/index.mdx', text: '---\nid: phase-bu\ntitle: 비즈니스 이해\norder: 1\n---\n' },
    { path: 'content/kb/steps/du/du-explore-data.mdx', text: '---\nid: du-explore-data\ntitle: 데이터 탐색하기\norder: 3\n---\n\n[[Data-Types]]와 [[old-id]], [[theory/statistics/data-types.mdx|유형]]\n' },
    { path: 'content/kb/steps/du/du-collect.mdx', text: '---\nid: du-collect\ntitle: 데이터 모으기\norder: 1\n---\n' },
    { path: 'content/kb/theory/data-types.mdx', text: '---\nid: data-types\ntitle: 데이터 유형\nformer_ids:\n  - old-id\n---\n\n## 명목형\n' },
    { path: 'content/kb/theory/_assets/data-types/note.md', text: '그림 설명' },
    { path: 'content/tags.json', text: '{}' },
    { path: 'templates/theory.mdx', text: '---\nid: data-types\ntitle: 템플릿\n---\n' },
  ];
  const kb = buildKbIndex(files);

  it('content/kb와 templates 아래 .md·.mdx만 페이지로 보고 _ 폴더는 뺍니다', () => {
    expect(isKbPagePath('content/kb/theory/_assets/x/a.md')).toBe(false);
    expect(isKbPagePath('content/tags.json')).toBe(false);
    expect(kb.pages.map((page) => page.path)).not.toContain('content/kb/theory/_assets/data-types/note.md');
    expect(kb.pages).toHaveLength(7);
  });

  it('폴더 제목은 그 폴더의 개요 페이지 제목이고, 순서는 order를 따릅니다', () => {
    const root = kb.roots[0]!;
    expect(root.title).toBe('지식 베이스');
    const steps = root.folders.find((folder) => folder.name === 'steps')!;
    expect(steps.title).toBe('작업 단계');
    expect(steps.folders.map((folder) => folder.title)).toEqual(['비즈니스 이해', '데이터 이해']);
    const du = steps.folders[1]!;
    expect(du.pages.map((page) => page.title)).toEqual(['데이터 이해', '데이터 모으기', '데이터 탐색하기']);
    expect(kb.roots[1]!.title).toBe('템플릿');
  });

  it('링크 대상은 id, 대소문자, 경로, 옛 id 순서로 찾고 지식 베이스가 템플릿보다 앞섭니다', () => {
    expect(kb.byId.get('data-types')!.path).toBe('content/kb/theory/data-types.mdx');
    expect(kb.resolve('Data-Types')?.id).toBe('data-types');
    expect(kb.resolve('theory/statistics/data-types.mdx')?.id).toBe('data-types');
    expect(kb.resolve('old-id')?.id).toBe('data-types');
    expect(kb.resolve('없는-페이지')).toBeNull();
    const backlinks = kb.backlinks.get('data-types') ?? [];
    expect(backlinks.map((backlink) => backlink.from.id)).toEqual(['du-explore-data', 'du-explore-data', 'du-explore-data']);
  });
});
