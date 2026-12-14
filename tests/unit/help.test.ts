import { describe, expect, it } from 'vitest';
import { HelpMathError, loadHelpDocs, renderHelpMarkdown, slugify } from '../../vite/help-plugin.ts';

describe('도움말 글', () => {
  const { docs } = loadHelpDocs(process.cwd());

  it('데이터베이스 편집기 도움말은 글·표·코드·수식·편집 화면 다섯 편이 순서대로 있습니다', () => {
    const db = docs.filter((doc) => doc.editor === 'db-editor');
    expect(db.map((doc) => [doc.id, doc.title])).toEqual([
      ['writing', '글 작성'],
      ['tables', '표 작성'],
      ['code', '코드 작성'],
      ['math', '수식 작성'],
      ['editing', '편집 화면 쓰기'],
    ]);
    for (const doc of db) {
      expect(doc.sources.length).toBeGreaterThan(0);
      expect(doc.headings.filter((heading) => heading.level === 2).length).toBeGreaterThan(3);
    }
  });

  it('HTML에는 스크립트와 style 속성이 없어 CSP를 지킵니다', () => {
    for (const doc of docs) {
      expect(doc.html).not.toMatch(/<script/i);
      expect(doc.html).not.toMatch(/<[a-z][^>]*\sstyle=/i);
      expect(doc.html).not.toMatch(/\son[a-z]+=/i);
    }
  });

  it('제목 id는 글 안에서 겹치지 않습니다', () => {
    for (const doc of docs) {
      const ids = doc.headings.map((heading) => heading.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('수식 예시는 사이트와 같은 판의 KaTeX가 모두 읽습니다(읽지 못하면 위에서 이미 멈춤)', () => {
    const math = docs.find((doc) => doc.id === 'math')!;
    expect(math.html).toContain('<math');
    expect(math.html.match(/<math/g)!.length).toBeGreaterThan(80);
  });
});

describe('도움말 Markdown 그리기', () => {
  it('인라인 수식은 정책 3.2의 규칙을 따릅니다', () => {
    const { html } = renderHelpMarkdown('$x^2$는 수식, $ x $는 글자, 요금 \\$5와 \\$10, $a$1도 글자', 't');
    expect(html.match(/<math/g)).toHaveLength(1);
    expect(html).toContain('$ x $');
    expect(html).toContain('$5와 $10');
    expect(html).toContain('$a$1');
  });

  it('example은 입력과 결과, bad는 쓰지 않는 표기만 보입니다', () => {
    const { html } = renderHelpMarkdown('```example\n**굵게** ==형광== [[id|별칭]] %%숨김%%\n```\n\n```bad\n<div>x</div>\n```\n', 't');
    expect(html).toContain('help-example-label">입력');
    expect(html).toContain('<strong>굵게</strong>');
    expect(html).toContain('<mark class="hl hl-yellow">형광</mark>');
    expect(html).toContain('>별칭</span>');
    expect(html).not.toContain('숨김</');
    expect(html).toContain('쓰지 않는 표기');
    expect(html).toContain('&lt;div&gt;x&lt;/div&gt;');
  });

  it('콜아웃은 사이트의 다섯 종류로 이어지고, 접는 콜아웃은 details가 됩니다', () => {
    const { html } = renderHelpMarkdown('> [!warning] 주의\n> 본문\n\n> [!faq]- 질문\n> 답\n', 't');
    expect(html).toContain('callout callout-warn');
    expect(html).toContain('<details class="callout callout-info"><summary class="callout-title">질문</summary>');
  });

  it('제목은 두 단계 낮춰 그리고 목차용 id를 붙입니다', () => {
    const { html, headings } = renderHelpMarkdown('## 표 작성\n\n### 칸 안의 세로선\n', 'help-tables');
    expect(headings).toEqual([
      { id: 'help-tables-표-작성', text: '표 작성', level: 2 },
      { id: 'help-tables-칸-안의-세로선', text: '칸 안의 세로선', level: 3 },
    ]);
    expect(html).toContain('<h4 id="help-tables-표-작성">');
    expect(slugify('A·B / C')).toBe('ab-c');
  });

  it('KaTeX가 읽지 못하는 수식과 https가 아닌 링크는 빌드를 멈춥니다', () => {
    expect(() => renderHelpMarkdown('$\\require{cancel}$', 't')).toThrow(HelpMathError);
    expect(() => renderHelpMarkdown('[링크](http://example.com)', 't')).toThrow(/https/);
    expect(() => renderHelpMarkdown('[글](#help-math)', 't')).not.toThrow();
  });
});
