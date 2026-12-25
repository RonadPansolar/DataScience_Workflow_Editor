// 변환기와 역변환기가 함께 쓰는 형식(데이터베이스 편집기 정책 3~9절).
// 변환(C): 편집 원문(Obsidian 표기) → 출력(라이브러리 입력 형식, 명세 1.1). 역변환(R): 출력 → 편집 원문.

/** 변환기와 역변환기의 판(정책 13.1). 커밋 마지막 줄 `Converter: <판>`과 반영 zip의 manifest에 적힙니다. */
export const CONVERTER_VERSION = '1.2.0';

/** 정책 3.5의 등급 가운데 화면에 알리는 것. 차단 → error, 근사 → notice, 11절 경고 → warning */
export type DiagnosticLevel = 'error' | 'warning' | 'notice';

export interface Diagnostic {
  /** 규칙 번호(B-3, L-16 등) */
  readonly rule: string;
  readonly level: DiagnosticLevel;
  readonly message: string;
  /** 편집 원문(변환) 또는 저장소 파일(역변환)의 줄 번호(1부터). 모르면 null */
  readonly line: number | null;
  /** 빠른 고침 이름(정책 3.5 "빠른 고침") */
  readonly fixes?: readonly string[];
}

/** 페이지 유형(라이브러리 lib/kb-schema.ts의 KB_TYPES) */
export type PageKind = 'step' | 'theory' | 'code' | 'error' | 'term' | 'guide' | 'method' | 'family' | 'hub';

export interface LinkTarget {
  readonly id: string;
  readonly title: string;
  readonly aliases: readonly string[];
  /** 이 페이지의 `<Block id>` id */
  readonly blocks: ReadonlySet<string>;
  /** 이 페이지의 제목 글자와 슬러그 */
  readonly headings: readonly { readonly text: string; readonly slug: string }[];
  /** 사이트 주소(/kb/…) */
  readonly url: string;
  readonly path: string;
}

/** 링크 대상 찾기(정책 6.1)와 검사에 쓰는 지식 베이스 색인 */
export interface LinkIndex {
  /** 6.1의 1~5. viaFormer는 옛 id로 찾은 경우 */
  readonly resolve: (target: string) => { readonly page: LinkTarget; readonly viaFormer: boolean } | null;
  readonly page: (id: string) => LinkTarget | null;
  /** 제목·별칭이 같은 페이지(빠른 고침 "그 페이지로 잇기") */
  readonly byTitle: (text: string) => LinkTarget | null;
  /** 사이트 주소 → 페이지(L-8) */
  readonly byUrl: (url: string) => LinkTarget | null;
  /** 이미지 이름 → 저장소 경로(A-15). 이름은 지식 베이스 전체에서 하나뿐 */
  readonly assets: ReadonlyMap<string, string>;
  /** 노트북 경로 → 라벨(X-1). 저장소에 노트북이 없으면 빈 맵 */
  readonly notebooks: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface ConvertContext {
  /** 저장소 경로(content/kb/…/<id>.mdx) */
  readonly path: string;
  /** 파일 이름의 id */
  readonly fileId: string;
  readonly kind: PageKind;
  /** 새 페이지(.md, P-15의 created 채우기) */
  readonly isNew: boolean;
  /** 유형별 속성 순서(templates/<유형>.mdx, P-2) */
  readonly templateOrder: Readonly<Partial<Record<PageKind, readonly string[]>>>;
  /** content/tags.json에 등록된 태그 이름(T-1, T-4) */
  readonly tags: readonly string[];
  readonly index: LinkIndex;
  /** 오늘 날짜 YYYY-MM-DD(P-15). 결정성을 위해 밖에서 줍니다 */
  readonly today: string;
  /** 수식 검사(B-32). 읽지 못하면 까닭을, 읽으면 null. 없으면 검사하지 않음 */
  readonly checkMath?: (tex: string, display: boolean) => string | null;
  /**
   * Mermaid 검사(B-33). 사이트와 같은 판의 Mermaid가 읽지 못하면 까닭을, 읽거나 아직 모르면 null.
   * Mermaid는 비동기로 읽으므로 앱이 미리 검사해 둔 결과를 돌려줍니다(src/app/mermaid-check.ts).
   */
  readonly checkMermaid?: (code: string) => string | null;
}

export interface ConvertResult {
  readonly output: string;
  readonly diagnostics: readonly Diagnostic[];
  /** 차단(error)이 없으면 true */
  readonly ok: boolean;
  /** 출력에서 정규화된 자리의 규칙 번호(출력 보기, V-6) */
  readonly normalized: readonly string[];
  /** 소스 맵(V-5): 출력 줄(1부터)마다 편집 원문 줄의 기준점. out이 커지는 순서 */
  readonly map: readonly SourceAnchor[];
}

export interface SourceAnchor {
  /** 출력 줄(1부터) */
  readonly out: number;
  /** 편집 원문 줄(1부터) */
  readonly src: number;
}

/** 출력 줄 → 편집 원문 줄. 기준점 안에서는 줄 차이만큼 옮기되 다음 기준점을 넘지 않습니다. */
export function sourceLineOf(map: readonly SourceAnchor[], out: number): number {
  let at = 0;
  for (let i = 0; i < map.length; i++) if (map[i]!.out <= out) at = i;
  const anchor = map[at];
  if (!anchor) return out;
  const next = map[at + 1];
  const limit = next ? Math.max(anchor.src, next.src - 1) : Number.POSITIVE_INFINITY;
  return Math.min(anchor.src + Math.max(0, out - anchor.out), limit);
}

/** 편집 원문 줄 → 출력 줄(미리보기 따라 스크롤) */
export function outputLineOf(map: readonly SourceAnchor[], src: number): number {
  let at = 0;
  for (let i = 0; i < map.length; i++) if (map[i]!.src <= src) at = i;
  const anchor = map[at];
  if (!anchor) return src;
  const next = map[at + 1];
  const limit = next ? Math.max(anchor.out, next.out - 1) : Number.POSITIVE_INFINITY;
  return Math.min(anchor.out + Math.max(0, src - anchor.src), limit);
}

export interface ReverseResult {
  readonly source: string;
  readonly diagnostics: readonly Diagnostic[];
  /** 보존 블록(mdx-raw, R-17)을 만든 수 */
  readonly preserved: number;
}

export class Reporter {
  readonly items: Diagnostic[] = [];
  readonly normalized = new Set<string>();

  error(rule: string, message: string, line: number | null, fixes?: readonly string[]): void {
    this.items.push({ rule, level: 'error', message, line, ...(fixes ? { fixes } : {}) });
  }

  warn(rule: string, message: string, line: number | null): void {
    this.items.push({ rule, level: 'warning', message, line });
  }

  notice(rule: string, message: string, line: number | null): void {
    this.items.push({ rule, level: 'notice', message, line });
  }

  norm(rule: string): void {
    this.normalized.add(rule);
  }

  get hasErrors(): boolean {
    return this.items.some((item) => item.level === 'error');
  }

  sorted(): Diagnostic[] {
    const order = { error: 0, warning: 1, notice: 2 } as const;
    return [...this.items].sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || order[a.level] - order[b.level]);
  }
}
