// 변환 규칙 표본(데이터베이스 편집기 정책 13.2 "규칙 표본"): 규칙 번호마다 편집 원문과 기대 출력.
// 차단 규칙은 기대 오류, 근사 규칙은 기대 알림을 함께 확인합니다.
import { describe, expect, it } from 'vitest';
import { buildLinkIndex } from '../../src/core/convert/context.ts';
import { convertPage } from '../../src/core/convert/convert.ts';
import type { ConvertContext, PageKind } from '../../src/core/convert/types.ts';

const index = buildLinkIndex(
  [
    {
      path: 'content/kb/theory/statistics/data-types.mdx',
      id: 'data-types',
      title: '자료형과 척도',
      aliases: ['척도'],
      formerIds: [],
      body: '## 핵심 요약\n\n<Block id="summary">\n\n요약\n\n</Block>\n\n## 방법 비교\n\n<Block id="compare">\n\n표\n\n</Block>\n',
      isIndex: false,
    },
    {
      path: 'content/kb/theory/preprocessing/missing-values.mdx',
      id: 'missing-values',
      title: '결측치',
      aliases: [],
      formerIds: ['na-values'],
      body: '<Block id="summary">\n\n요약\n\n</Block>\n',
      isIndex: false,
    },
    { path: 'content/kb/steps/data-understanding/du-explore-data.mdx', id: 'du-explore-data', title: '데이터 탐색하기', aliases: [], formerIds: [], body: '## 목표\n', isIndex: false },
  ],
  ['content/kb/theory/statistics/_assets/data-types/data-types--scale.png'],
  new Map([['notebooks/pandas/pandas-fillna.ipynb', new Set(['fillna-median'])]]),
);

const TAGS = ['pandas', 'EDA', '결측치', '기술-통계', 'CRISP-DM', '데이터-결측치'];

function context(kind: PageKind = 'theory', extra: Partial<ConvertContext> = {}): ConvertContext {
  const path = kind === 'step' ? 'content/kb/steps/data-understanding/du-explore-data.mdx' : 'content/kb/theory/statistics/data-types.mdx';
  return {
    path,
    fileId: kind === 'step' ? 'du-explore-data' : 'data-types',
    kind,
    isNew: false,
    templateOrder: {},
    tags: TAGS,
    index,
    today: '2026-12-13',
    ...extra,
  };
}

const THEORY_FM = '---\nid: data-types\ntitle: 자료형과 척도\ntype: theory\ndescription: 설명\nstatus: draft\ndomain: statistics\ncreated: 2026-12-10\n---\n';
const STEP_FM =
  '---\nid: du-explore-data\ntitle: 데이터 탐색하기\ntype: step\ndescription: 설명\nstatus: draft\nphase: du\norder: 3\ncrisp_task: Explore Data\noutputs:\n  - 보고서\ncreated: 2026-12-10\n---\n';

/** 본문만 바꿔 넣고 본문 출력과 진단(규칙:등급)을 돌려줍니다. */
function body(source: string, kind: PageKind = 'theory', extra: Partial<ConvertContext> = {}) {
  const result = convertPage(`${kind === 'step' ? STEP_FM : THEORY_FM}\n${source}`, context(kind, extra));
  const output = result.output.replace(/^---\n[\s\S]*?\n---\n\n?/, '').replace(/\n$/, '');
  return { output, diags: result.diagnostics.map((d) => `${d.rule}:${d.level}`), result };
}

function expectOut(source: string, expected: string, kind: PageKind = 'theory') {
  const { output, diags } = body(source, kind);
  expect(diags.filter((d) => d.endsWith(':error'))).toEqual([]);
  expect(output).toBe(expected);
}

function expectDiag(source: string, diag: string, kind: PageKind = 'theory', extra: Partial<ConvertContext> = {}) {
  const { diags, output } = body(source, kind, extra);
  expect(diags, `${source} → ${output}`).toContain(diag);
  return output;
}

describe('4.1 문서 전체(B-0)', () => {
  it('B-0a CRLF·BOM은 LF로', () => expect(convertPage(`\uFEFF${THEORY_FM.replace(/\n/g, '\r\n')}\r\n가\r\n나\r\n`, context()).output).toBe(`${THEORY_FM}\n가\n나\n`));
  it('B-0b NFC, 폭 없는 공백 지우기, 줄바꿈 없는 공백', () => expectOut('가\u200B나\u00A0다 e\u0301', '가나 다 é'));
  it('B-0c 줄 끝 공백', () => expectOut('가 \n나', '가\n나'));
  it('B-0d 연달은 빈 줄', () => expectOut('가\n\n\n\n나', '가\n\n나'));
});

describe('4.2 속성(P)', () => {
  const fm = (yaml: string, kind: PageKind = 'theory', extra: Partial<ConvertContext> = {}) => convertPage(`---\n${yaml}\n---\n\n본문\n`, context(kind, extra));
  it('P-1 JSON 속성 블록은 YAML로', () => {
    const r = fm('{"id": "data-types", "title": "자료형과 척도", "type": "theory", "description": "설명", "status": "draft", "domain": "statistics", "created": "2026-12-10"}');
    expect(r.output).toBe(`${THEORY_FM}\n본문\n`);
  });
  it('P-2 템플릿 순서로', () => {
    const r = fm('created: 2026-12-10\nstatus: draft\ndomain: statistics\ntype: theory\ndescription: 설명\ntitle: 자료형과 척도\nid: data-types');
    expect(r.output).toBe(`${THEORY_FM}\n본문\n`);
    expect(r.normalized).toContain('P-2');
    expect(fm(THEORY_FM.slice(4, -5)).normalized).not.toContain('P-2');
  });
  it('P-3 따옴표가 필요한 값', () => {
    const r = fm("id: data-types\ntitle: 'true'\ntype: theory\ndescription: 'a: b #c'\nstatus: draft\ndomain: statistics\naliases:\n  - \"it's\"\n  - '2024'\ncreated: 2026-12-10");
    expect(r.output).toContain("title: 'true'\n");
    expect(r.output).toContain("description: 'a: b #c'\n");
    expect(r.output).toContain("aliases:\n  - 'it''s'\n  - '2024'\n");
  });
  it('P-4 YAML 주석은 지우고 알림', () => expect(fm(`${THEORY_FM.slice(4, -5)}\n# 메모`).diagnostics.map((d) => d.rule)).toContain('P-4'));
  it('P-5 관계 속성의 위키링크는 id만', () => {
    const r = fm(`${THEORY_FM.slice(4, -5)}\nprerequisites:\n  - "[[missing-values|결측치]]"`);
    expect(r.output).toContain('prerequisites:\n  - missing-values\n');
  });
  it('P-6 목록 속성에 쉼표로 이은 글자', () => expect(fm(`${THEORY_FM.slice(4, -5)}\ntags: pandas, EDA`).output).toContain('tags:\n  - pandas\n  - EDA\n'));
  it('P-7 숫자 속성의 따옴표', () => {
    const r = convertPage(STEP_FM.replace('order: 3', "order: '3'") + '\n본문\n', context('step'));
    expect(r.output).toContain('order: 3\n');
  });
  it('P-8 날짜의 시간은 지우고 알림', () => {
    const r = fm(THEORY_FM.slice(4, -5).replace('created: 2026-12-10', 'created: 2026-12-10T09:30'));
    expect(r.output).toContain('created: 2026-12-10\n');
    expect(r.diagnostics.map((d) => `${d.rule}:${d.level}`)).toContain('P-8:notice');
  });
  it('P-9 옛 이름 tag, alias', () => {
    const r = fm(`${THEORY_FM.slice(4, -5)}\ntag: pandas\nalias: 척도표`);
    expect(r.output).toContain('tags:\n  - pandas\n');
    expect(r.output).toContain('aliases:\n  - 척도표\n');
  });
  it('P-10 Obsidian 전용 속성은 지우고 알림', () => {
    const r = fm(`${THEORY_FM.slice(4, -5)}\ncssclasses:\n  - wide`);
    expect(r.output).not.toContain('cssclasses');
    expect(r.diagnostics.map((d) => `${d.rule}:${d.level}`)).toContain('P-10:notice');
  });
  it('P-11 명세에 없는 속성은 차단', () => expect(fm(`${THEORY_FM.slice(4, -5)}\nauthor: 나`).diagnostics.map((d) => `${d.rule}:${d.level}`)).toContain('P-11:error'));
  it('P-12 빈 선택 속성은 지우고, 빈 필수 속성은 차단', () => {
    expect(fm(`${THEORY_FM.slice(4, -5)}\nlevel:`).output).not.toContain('level');
    expect(fm(THEORY_FM.slice(4, -5).replace('description: 설명', 'description:')).diagnostics.map((d) => `${d.rule}:${d.level}`)).toContain('P-12:error');
  });
  it('P-13 id가 파일 이름과 다르면 차단', () => expect(fm(THEORY_FM.slice(4, -5).replace('id: data-types', 'id: other')).diagnostics.map((d) => `${d.rule}:${d.level}`)).toContain('P-13:error'));
  it('P-14 여러 줄 문자열은 차단', () => expect(fm(THEORY_FM.slice(4, -5).replace('description: 설명', 'description: |\n  첫 줄\n  둘째 줄')).diagnostics.map((d) => `${d.rule}:${d.level}`)).toContain('P-14:error'));
  it('P-15 새 페이지는 created를 오늘로', () => {
    const r = fm(THEORY_FM.slice(4, -5).replace('\ncreated: 2026-12-10', ''), 'theory', { isNew: true });
    expect(r.output).toContain('created: 2026-12-13\n');
  });
});

describe('4.3 블록(B)', () => {
  it('B-1 첫 # 제목이 title과 같으면 지움', () => expectOut('# 자료형과 척도\n\n본문', '본문'));
  it('B-2 그 밖의 # 제목은 차단', () => expectDiag('## 가\n\n# 다른 제목', 'B-2:error'));
  it('B-3 ##~#### 그대로', () => expectOut('## 가\n\n### 나\n\n#### 다', '## 가\n\n### 나\n\n#### 다'));
  it('B-4 #####는 ####로 근사', () => expect(expectDiag('##### 깊은 제목', 'B-4:notice')).toBe('#### 깊은 제목'));
  it('B-5 밑줄 제목', () => expectOut('부제\n---', '## 부제'));
  it('B-6 닫는 #은 지움', () => expectOut('## 제목 ##', '## 제목'));
  it('B-7 글자 없는 제목은 차단', () => expectDiag('##', 'B-7:error'));
  it('B-8 줄 하나 바꿈은 그대로', () => expectOut('가\n나', '가\n나'));
  it('B-9 하드 브레이크는 줄 끝 <br />', () => {
    expectOut('가<br>\n나', '가<br />\n나');
    expectOut('가  \n나', '가<br />\n나');
    expectOut('가\\\n나', '가<br />\n나');
  });
  it('B-10 문단 앞 공백', () => expectOut('   가', '가'));
  it('B-11 글머리 *, +는 -로', () => expectOut('* 가\n+ 나', '- 가\n- 나'));
  it('B-12 번호 1)은 1.로, 번호는 1씩', () => expectOut('3) 가\n7) 나', '3. 가\n4. 나'));
  it('B-13 하위 항목 들여쓰기', () => {
    expectOut('1. 가\n  - 나', '1. 가\n   - 나');
    expectOut('- 가\n\t- 나', '- 가\n  - 나');
  });
  it('B-14 느슨한 목록과 촘촘한 목록', () => {
    expectOut('- 가\n\n- 나', '- 가\n\n- 나');
    expectOut('- 가\n- 나', '- 가\n- 나');
  });
  it('B-15 할 일 [X]는 [x]로', () => expectOut('- [X] 가\n- [ ] 나', '- [x] 가\n- [ ] 나'));
  it('B-16 다른 할 일 상태는 완료로 근사', () => expect(expectDiag('- [?] 가', 'B-16:notice')).toBe('- [x] 가'));
  it('B-17 목록 뒤에 이어 쓴 글은 그 항목 아래로', () => expectOut('- 가\n나', '- 가\n  나'));
  it('B-18 인용의 빠뜨린 표시와 중첩', () => {
    expectOut('> 가\n나', '> 가\n> 나');
    expectOut('>> 다', '> > 다');
  });
  it('B-19 구분선은 ---', () => expectOut('가\n\n***\n\n나', '가\n\n---\n\n나'));
  it('B-20 표', () => expectOut('|a|b|\n|:-|-:|\n|1|2|', '| a | b |\n| :--- | ---: |\n| 1 | 2 |'));
  it('B-21 칸 안의 세로선과 <br>', () => expectOut('| a |\n| --- |\n| x \\| y<br>z |', '| a |\n| --- |\n| x \\| y<br />z |'));
  it('B-22 모자란 칸은 채움', () => expectOut('| a | b |\n| --- | --- |\n| 1 |', '| a | b |\n| --- | --- |\n| 1 | |'));
  it('B-23 펜스 길이', () => expectOut('````md\n```py\nx\n```\n````', '````md\n```py\nx\n```\n````'));
  it('B-24 ~~~ 펜스', () => expectOut('~~~py\nx\n~~~', '```py\nx\n```'));
  it('B-25 들여쓴 코드', () => expectOut('가\n\n    code', '가\n\n```\ncode\n```'));
  it('B-26 언어 이름은 소문자, 모르는 이름은 언어 없이', () => {
    expectOut('```Python\nx\n```', '```python\nx\n```');
    expect(expectDiag('```foolang\nx\n```', 'B-26:notice')).toBe('```\nx\n```');
  });
  it('B-27 math 코드 블록은 text', () => expect(expectDiag('```math\nx\n```', 'B-27:notice')).toBe('```text\nx\n```'));
  it('B-28 정보 글자는 tab="…"만', () => expect(expectDiag('```py title="a" tab="pandas"\nx\n```', 'B-28:notice')).toBe('```py tab="pandas"\nx\n```'));
  it('B-29 코드 탭은 그대로', () => expectOut('```py tab="a"\nx\n```\n\n```sql tab="b"\ny\n```', '```py tab="a"\nx\n```\n\n```sql tab="b"\ny\n```'));
  it('B-30 $$ 수식 블록', () => {
    expectOut('$$\nx^2\n$$', '$$\nx^2\n$$');
    expectOut('$$x^2$$', '$$\nx^2\n$$');
  });
  it('B-31 문장 안의 $$…$$은 알림', () => expectDiag('가 $$x$$ 나', 'B-31:notice'));
  it('B-32 KaTeX가 읽지 못하는 수식은 차단', () => {
    const checkMath = (tex: string) => (tex.includes('\\bad') ? '모르는 명령' : null);
    expectDiag('$$\n\\bad\n$$', 'B-32:error', 'theory', { checkMath });
    expectDiag('가 $\\bad$ 나', 'B-32:error', 'theory', { checkMath });
  });
  it('B-33 Mermaid는 그대로', () => expectOut('```mermaid\ngraph TD\nA-->B\n```', '```mermaid\ngraph TD\nA-->B\n```'));
  it('B-35 각주', () => expectOut('가[^1]\n\n[^1]: 설명\n  이어짐', '가[^1]\n\n[^1]: 설명\n    이어짐'));
  it('B-36 인라인 각주는 문서 끝 정의로', () => expectOut('가^[짧은 설명] 나', '가[^i1] 나\n\n[^i1]: 짧은 설명'));
  it('B-38 details는 명세 모양으로', () => expectOut('<details>\n<summary>더 보기</summary>\n\n내용\n\n</details>', '<details>\n<summary>더 보기</summary>\n\n내용\n\n</details>'));
  it('B-40 그 밖의 HTML 블록은 차단', () => expectDiag('<div>가</div>', 'B-40:error'));
});

describe('5. 인라인(I)', () => {
  it('I-1 강조 그대로', () => expectOut('**가** *나* ~~다~~ ***라***', '**가** *나* ~~다~~ ***라***'));
  it('I-2 밑줄 강조는 별표로', () => expectOut('__가__ _나_ snake_case_name', '**가** *나* snake_case_name'));
  it('I-3 사이트 파서가 읽지 못하는 강조는 태그로', () => {
    expectOut('**결측치(NaN)**는 빈 값', '<strong>결측치(NaN)</strong>는 빈 값');
    expectOut('값이 **"14,900"**처럼', '값이 <strong>"14,900"</strong>처럼');
    expectOut('**결측치**는 그대로', '**결측치**는 그대로');
  });
  it('I-4 필요 없는 이스케이프는 지움', () => expectOut('\\= \\% \\* \\_', '= % \\* \\_'));
  it('I-4 줄 앞의 \\#는 제목이 될 때만 남김', () => expectOut('\\# 제목 아님\n\n\\#글자 그대로', '\\# 제목 아님\n\n#글자 그대로'));
  it('I-5 형광펜', () => expectOut('==가==', "<mark style={{backgroundColor: 'rgba(234, 179, 8, 0.3)', color: 'inherit'}}>가</mark>"));
  it('I-6 색 이모지 형광펜', () => expectOut('==🔴가==', "<mark style={{backgroundColor: 'rgba(239, 68, 68, 0.3)', color: 'inherit'}}>가</mark>"));
  it('I-7 <mark> HTML', () => expectOut('<mark>가</mark>', "<mark style={{backgroundColor: 'rgba(234, 179, 8, 0.3)', color: 'inherit'}}>가</mark>"));
  it('I-8 글씨색', () => {
    expectOut('<span style="color: red">가</span>', "<span style={{color: 'red'}}>가</span>");
    expectOut('<font color="#00f">나</font>', "<span style={{color: '#00f'}}>나</span>");
  });
  it('I-9 받지 않는 색은 차단', () => expectDiag('<span style="color: var(--x)">가</span>', 'I-9:error'));
  it('I-10 인라인 주석', () => expectOut('가 %%메모%% 나', '가 {/* 메모 */} 나'));
  it('I-11 블록 주석', () => expectOut('%%\n메모\n%%', '{/*\n메모\n*/}'));
  it('I-12 HTML 주석', () => expectOut('가 <!-- 메모 --> 나', '가 {/* 메모 */} 나'));
  it('I-13 주석 안의 */', () => expectOut('%%a */ b%%', '{/* a *\\/ b */}'));
  it('I-14 제목 안의 주석은 다음 줄로', () => expect(expectDiag('## 제목 %%메모%%', 'I-14:notice')).toBe('## 제목\n{/* 메모 */}'));
  it('I-15 닫지 않은 주석은 차단', () => expectDiag('%%\n메모', 'I-15:error'));
  it('I-16 글자 {', () => expectOut('a {b}', 'a \\{b}'));
  it('I-17 글자 <', () => expectOut('a < b', 'a \\< b'));
  it('I-18 인라인 수식은 그대로', () => expectOut('$x^2$ 와 $n$', '$x^2$ 와 $n$'));
  it('I-19 수식이 아닌 $', () => expectOut('가격 $5 와 $ 표시', '가격 \\$5 와 \\$ 표시'));
  it('I-20 혼자 쓴 ~', () => expectOut('1~5점', '1\\~5점'));
  it('I-21 이모지 단축 코드', () => expectOut(':smile:', ':smile:'));
  it('I-22 문자 참조', () => expectOut('a&nbsp;b &lt;', 'a&nbsp;b &lt;'));
  it('I-23 바깥 링크', () => expectOut('[문서](https://pandas.pydata.org "제목")', '[문서](https://pandas.pydata.org "제목")'));
  it('I-24 꺾쇠 주소와 공백', () => expectOut('[문서](<https://x.org/a b>)', '[문서](https://x.org/a%20b)'));
  it('I-25 자동 링크', () => expectOut('<https://x.org> <a@b.co>', '[https://x.org](https://x.org) [a@b.co](mailto:a@b.co)'));
  it('I-26 그냥 쓴 주소', () => expectOut('https://x.org/a_b_c~d 참고', 'https://x.org/a_b_c~d 참고'));
  it('I-27 같은 뜻의 마크다운으로', () =>
    expectOut('<b>가</b> <i>나</i> <code>a<b</code> <a href="https://x.org">다</a> <s>라</s>', '**가** *나* `a<b` [다](https://x.org) ~~라~~'));
  it('I-28 허용 태그는 JSX로', () => expectOut('<u>가</u> <kbd>Ctrl</kbd> <abbr title="Exploratory">EDA</abbr>', '<u>가</u> <kbd>Ctrl</kbd> <abbr title="Exploratory">EDA</abbr>'));
  it('I-29 문장 안의 <br>', () => expectOut('가<br>나', '가<br />나'));
  it('I-30 class·id·style은 지우고 알림', () => expect(expectDiag('<u class="x">가</u>', 'I-30:notice')).toBe('<u>가</u>'));
  it('I-31 이벤트 속성과 스크립트는 차단', () => {
    expectDiag('<u onclick="x()">가</u>', 'I-31:error');
    expectDiag('가 <script>x</script>', 'I-31:error');
  });
  it('I-32 그 밖의 인라인 태그는 차단', () => expectDiag('<blink>가</blink>', 'I-32:error'));
});

describe('6. 링크·삽입·블록 id(L)', () => {
  it('L-1 위키링크 그대로', () => expectOut('[[data-types]] [[data-types|척도]] [[data-types#핵심 요약]]', '[[data-types]] [[data-types|척도]] [[data-types#핵심 요약]]'));
  it('L-2 찾은 대상은 id로, 옛 id는 경고, 없으면 차단', () => {
    expectOut('[[Data-Types]] [[theory/statistics/data-types.md]]', '[[data-types]] [[data-types]]');
    expect(expectDiag('[[na-values]]', 'L-2:warning')).toBe('[[missing-values]]');
    expectDiag('[[없는-페이지]]', 'L-2:error');
  });
  it('L-3 같은 페이지 제목 링크(지금 문서의 제목으로 확인)', () => {
    expectOut('## 핵심 요약\n\n[[#핵심 요약]]', '## 핵심 요약\n\n[[data-types#핵심 요약|핵심 요약]]');
    expectDiag('[[#없는 제목]]', 'L-6:error');
  });
  it('L-4 제목 경로는 마지막 제목', () => expectOut('[[data-types#상위#방법 비교]]', '[[data-types#방법 비교]]'));
  it('L-5 블록 링크 #^', () => expectOut('[[data-types#^summary]]', '[[data-types#summary]]'));
  it('L-6 앵커가 없으면 차단', () => expectDiag('[[data-types#없는 제목]]', 'L-6:error'));
  it('L-7 마크다운 내부 링크', () => expectOut('[결측치](missing-values.md) [요약](./missing-values.md#summary)', '[[missing-values|결측치]] [[missing-values#summary|요약]]'));
  it('L-8 지식 베이스 주소 링크', () => expectOut('[결측치](/kb/theory/preprocessing/missing-values)', '[[missing-values|결측치]]'));
  it('L-9 같은 페이지 앵커', () => expectOut('## 방법 비교\n\n[비교](#방법-비교)', '## 방법 비교\n\n[[data-types#방법-비교|비교]]'));
  it('L-10 지식 베이스 밖 사이트 주소', () => expectOut('[로드맵](/roadmap)', '[로드맵](/roadmap)'));
  it('L-11 obsidian:, file:, 보관함 밖 경로는 차단', () => {
    expectDiag('[열기](obsidian://open)', 'L-11:error');
    expectDiag('[문서](../notes/x.txt)', 'L-11:error');
  });
  it('L-12 별칭 안의 서식 문자', () => expectOut('[[data-types|a*b*]]', '[[data-types|a\\*b\\*]]'));
  it('L-13 표 칸 안 위키링크의 세로선', () => expectOut('| a |\n| --- |\n| [[data-types\\|척도]] |', '| a |\n| --- |\n| [[data-types\\|척도]] |'));
  it('L-14 블록 삽입', () => expectOut('![[data-types#^summary]]', '![[data-types#summary]]'));
  it('L-15 문단 중간의 삽입은 나눔', () => expect(expectDiag('가 ![[data-types#^summary]] 나', 'L-15:notice')).toBe('가\n\n![[data-types#summary]]\n\n나'));
  it('L-15 인라인 코드 안의 ![[…]]는 글자로 둠', () => expectOut('보기: `![[data-types#^summary]]`처럼 씁니다.', '보기: `![[data-types#^summary]]`처럼 씁니다.'));
  it('L-16 노트 전체 삽입은 차단', () => expectDiag('![[data-types]]', 'L-16:error'));
  it('L-17 제목 삽입은 차단', () => expectDiag('![[data-types#핵심 요약]]', 'L-17:error'));
  it('L-18 삽입의 별칭은 지우고 알림', () => expect(expectDiag('![[data-types#^summary|별칭]]', 'L-18:notice')).toBe('![[data-types#summary]]'));
  it('L-22 문단 끝 ^id', () => expectOut('문단입니다 ^my-block', '<Block id="my-block">\n\n문단입니다\n\n</Block>'));
  it('L-23 구조 블록 다음 줄의 ^id', () => expectOut('| a |\n| --- |\n| 1 |\n\n^tbl', '<Block id="tbl">\n\n| a |\n| --- |\n| 1 |\n\n</Block>'));
  it('L-24 여러 블록', () => expectOut('%% block multi %%\n\n가\n\n$$\nx\n$$\n\n%% /block %%', '<Block id="multi">\n\n가\n\n$$\nx\n$$\n\n</Block>'));
  it('L-25 목록 항목 끝 ^id는 차단', () => expectDiag('- 가 ^item', 'L-25:error'));
  it('L-26 제목 끝 ^id는 차단', () => expectDiag('## 제목 ^h', 'L-26:error'));
  it('L-27 대문자 id는 소문자로', () => expectOut('문단 ^MyBlock', '<Block id="myblock">\n\n문단\n\n</Block>'));
  it('L-28 같은 id는 차단', () => expectDiag('가 ^dup\n\n나 ^dup', 'L-28:error'));
  it('L-29 20줄 넘는 블록은 경고', () => expectDiag(`${Array.from({ length: 21 }, (_, i) => `줄 ${i}`).join('\n')} ^long`, 'L-29:warning'));
});

describe('7. 콜아웃·태그·첨부(C, T, A)', () => {
  it('C-1 콜아웃', () => expectOut('> [!tip] 제목\n> 본문', '<Callout type="idea" title="제목">\n\n본문\n\n</Callout>'));
  it('C-2 종류 이름과 모르는 종류', () => {
    expectOut('> [!WARNING] 주의\n> 본문', '<Callout type="warn" title="주의">\n\n본문\n\n</Callout>');
    expect(expectDiag('> [!custom] 가\n> 나', 'C-2:notice')).toBe('<Callout type="info" title="가">\n\n나\n\n</Callout>');
  });
  it('C-3 제목 없는 콜아웃은 알림', () => expect(expectDiag('> [!note]\n> 본문', 'C-3:notice')).toBe('<Callout type="info">\n\n본문\n\n</Callout>'));
  it('C-4 제목의 서식은 글자만', () => expect(expectDiag('> [!note] **굵은** 제목\n> 본문', 'C-4:notice')).toContain('title="굵은 제목"'));
  it('C-5 제목의 큰따옴표', () => expect(body('> [!note] "따옴표"\n> 본문').output).toContain(`title={'"따옴표"'}`));
  it('C-6 본문 없는 콜아웃', () => expectOut('> [!note] 제목만', '<Callout type="info" title="제목만" />'));
  it('C-7 접는 콜아웃은 details로 근사', () => expect(expectDiag('> [!note]+ 펼침\n> 본문', 'C-7:notice')).toBe('<details open>\n<summary>펼침</summary>\n\n본문\n\n</details>'));
  it('C-8 제목 없는 접는 콜아웃은 차단', () => expectDiag('> [!note]-\n> 본문', 'C-8:error'));
  it('C-9 중첩 콜아웃', () =>
    expectOut('> [!note] 바깥\n> 가\n>\n> > [!tip] 안쪽\n> > 나', '<Callout type="info" title="바깥">\n\n가\n\n<Callout type="idea" title="안쪽">\n\n나\n\n</Callout>\n\n</Callout>'));
  it('C-10 모양 지정은 지우고 알림', () => expectDiag('> [!note|wide] 가\n> 나', 'C-10:notice'));
  it('T-1~T-3 속성 태그', () => {
    const r = convertPage(`${THEORY_FM.replace('\n---\n', '\ntags:\n  - crisp-dm\n  - 기술 통계\n  - 데이터/결측치\n---\n')}\n본문\n`, context());
    expect(r.output).toContain('tags:\n  - CRISP-DM\n  - 기술-통계\n  - 데이터-결측치\n');
    expect(r.diagnostics.map((d) => `${d.rule}:${d.level}`)).toContain('T-3:notice');
  });
  it('T-4 등록되지 않은 태그는 차단', () => expect(convertPage(`${THEORY_FM.replace('\n---\n', '\ntags:\n  - 없는태그\n---\n')}\n본문\n`, context()).diagnostics.map((d) => `${d.rule}:${d.level}`)).toContain('T-4:error'));
  it('T-5 태그만으로 된 문단은 tags로', () => {
    const r = convertPage(`${THEORY_FM}\n가\n\n#pandas #결측치\n`, context());
    expect(r.output).toBe(`${THEORY_FM.replace('\ncreated', '\ntags:\n  - pandas\n  - 결측치\ncreated')}\n가\n`);
  });
  it('T-6 문장 안의 태그는 글자로 두고 tags에 더함', () => {
    const r = convertPage(`${THEORY_FM}\n문장 #EDA 태그\n`, context());
    expect(r.output).toContain('tags:\n  - EDA\n');
    expect(r.output).toContain('문장 #EDA 태그\n');
  });
  it('T-7 태그가 아닌 #', () => {
    const r = convertPage(`${THEORY_FM}\n#1 위 \\#EDA C#\n`, context());
    expect(r.output).not.toContain('tags:');
    expect(r.output).toContain('#1 위 #EDA C#\n');
  });
  it('A-2 이미지 삽입', () => {
    expectOut('![[data-types--scale.png|척도 그림|300]]', '![[data-types--scale.png|척도 그림|300]]');
    expectDiag('![[없는-그림.png|설명]]', 'A-2:error');
  });
  it('A-3 마크다운 이미지', () => expectOut('![척도 그림](data-types--scale.png)', '![[data-types--scale.png|척도 그림]]'));
  it('A-4 1.0 방식의 _assets 경로', () => expectOut('![척도 그림](./_assets/data-types/data-types--scale.png)', '![[data-types--scale.png|척도 그림]]'));
  it('A-5 <img>', () => expectOut('<img src="data-types--scale.png" alt="척도 그림" width="300">', '![[data-types--scale.png|척도 그림|300]]'));
  it('A-6 대체 텍스트가 없으면 차단', () => expectDiag('![[data-types--scale.png|300]]', 'A-6:error'));
  it('A-7 폭과 높이는 폭만', () => expect(expectDiag('![[data-types--scale.png|척도|300x200]]', 'A-7:notice')).toBe('![[data-types--scale.png|척도|300]]'));
  it('A-8 받지 않는 형식은 차단(이미지 넣기에서 WebP로)', () => expectDiag('![[그림.avif|설명]]', 'A-8:error'));
  it('A-12 바깥 주소 이미지는 경고', () => expect(expectDiag('![그림](https://x.org/a.png)', 'A-12:warning')).toBe('![그림](https://x.org/a.png)'));
  it('A-13 이미지가 아닌 첨부는 차단', () => expectDiag('![[자료.zip]]', 'A-13:error'));
});

describe('8. 확장 표기와 지원하지 않는 기능(X, U)', () => {
  it('X-1 노트북 셀', () => {
    expectOut('```notebook\nsrc: notebooks/pandas/pandas-fillna.ipynb#fillna-median\nhideCode: true\n```', '<NotebookCell src="notebooks/pandas/pandas-fillna.ipynb#fillna-median" hideCode />');
    expectOut('```notebook\nnotebooks/pandas/pandas-fillna.ipynb#fillna-median\n```', '<NotebookCell src="notebooks/pandas/pandas-fillna.ipynb#fillna-median" />');
    expectDiag('```notebook\nsrc: notebooks/pandas/pandas-fillna.ipynb#없는-라벨\n```', 'X-1:error');
    expectDiag('```notebook\nsrc: notebooks/pandas/pandas-fillna.ipynb#fillna-median\ncolor: red\n```', 'X-1:error');
  });
  it('X-2 선행 조건', () => {
    expectOut('```prerequisites\n```', '<Prerequisites />', 'step');
    expectDiag('```prerequisites\n```', 'X-2:error', 'theory');
  });
  it('X-3 탭', () =>
    expectOut(
      '> [!tab] pandas\n> ```python\n> df.fillna(0)\n> ```\n\n> [!tab] SQL\n> ```sql\n> SELECT 1;\n> ```',
      "<Tabs items={['pandas', 'SQL']}>\n\n<Tab value=\"pandas\">\n\n```python\ndf.fillna(0)\n```\n\n</Tab>\n\n<Tab value=\"SQL\">\n\n```sql\nSELECT 1;\n```\n\n</Tab>\n\n</Tabs>",
    ));
  it('X-3 탭 이름이 겹치면 차단', () => expectDiag('> [!tab] a\n> 가\n\n> [!tab] a\n> 나', 'X-3:error'));
  it('X-4 단계 표시', () => expectOut('> [!step] 데이터 불러오기\n> 본문', '<Steps>\n\n<Step>\n\n### 데이터 불러오기\n\n본문\n\n</Step>\n\n</Steps>'));
  it('X-5 버튼은 링크 문단으로', () => expect(expectDiag('> [!button] [시작하기](/roadmap)', 'X-5:notice')).toBe('[시작하기](/roadmap)'));
  it('X-6 목록 뷰', () => {
    expectOut('```collection\ncollection: all\nlayout: board\n```', '<CollectionView collection="all" layout="board" />');
    expectOut(
      '```collection\ncollection: step\nlayout: table\nfilter:\n  phase: du\ncolumns: [title, crisp_task, outputs, status]\nincludeDrafts: true\n```',
      '<CollectionView\n  collection="step"\n  layout="table"\n  filter={{ phase: "du" }}\n  columns={["title", "crisp_task", "outputs", "status"]}\n  includeDrafts\n/>',
    );
    expectDiag('```collection\ncollection: nope\n```', 'X-6:error');
  });
  it('X-7 카드 묶음', () =>
    expectOut(
      '```cards\n- title: 작업 단계\n  href: /kb/steps\n  text: 무엇을 하나?\n- title: 결측치\n  page: missing-values\n```',
      '<Cards>\n  <Card title="작업 단계" href="/kb/steps">무엇을 하나?</Card>\n  <Card title="결측치" href="/kb/theory/preprocessing/missing-values"></Card>\n</Cards>',
    ));
  it('U-2~U-7 지원하지 않는 기능은 차단', () => {
    expectDiag('![[소리.mp3]]', 'U-2:error');
    expectDiag('![[문서.pdf#page=3]]', 'U-3:error');
    expectDiag('![[그림판.canvas]]', 'U-4:error');
    expectDiag('<iframe src="https://x.org"></iframe>', 'U-5:error');
    expectDiag('```query\ntag:#pandas\n```', 'U-6:error');
    expectDiag('```dataview\nTABLE x\n```', 'U-7:error');
  });
});
