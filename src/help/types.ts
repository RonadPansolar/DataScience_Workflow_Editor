/** 빌드할 때 `help/<편집기>/*.md`에서 만든 도움말 글 하나(vite/help-plugin.ts). */
export interface HelpDoc {
  /** 편집기 이름: help 아래 폴더 이름(예: db-editor) */
  readonly editor: string;
  /** 글 id(예: math). 화면 안 링크 `#help-<id>`가 이 글을 엽니다 */
  readonly id: string;
  readonly title: string;
  readonly order: number;
  readonly summary: string;
  /** 빌드할 때 만든 HTML. 수식은 KaTeX의 MathML 출력이라 스타일 속성이 없습니다 */
  readonly html: string;
  readonly headings: readonly HelpHeading[];
  readonly sources: readonly HelpSource[];
}

export interface HelpHeading {
  readonly id: string;
  readonly text: string;
  readonly level: number;
}

export interface HelpSource {
  readonly title: string;
  readonly url?: string;
}
