// 본문에서 제목(개요)과 위키링크(연결)를 찾는 가벼운 훑기입니다.
// 변환기(4단계)가 아니라 화면의 개요·연결 패널을 위한 것이라, 코드 블록과 수식 블록만 건너뜁니다.

export interface ScannedHeading {
  readonly level: number;
  readonly text: string;
  /** 페이지 파일 안의 줄 번호(1부터) */
  readonly line: number;
}

export interface ScannedLink {
  readonly target: string;
  /** `#제목` 또는 `#^블록`의 # 뒤 글자 */
  readonly anchor: string | null;
  readonly alias: string | null;
  readonly embed: boolean;
  readonly line: number;
}

export interface ScanResult {
  readonly headings: readonly ScannedHeading[];
  readonly links: readonly ScannedLink[];
  /** 공백으로 나눈 낱말 수(어절) */
  readonly words: number;
  /** 줄바꿈을 뺀 글자 수 */
  readonly characters: number;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** 제목 글자에서 서식 기호를 걷어 냅니다. */
export function plainHeading(text: string): string {
  return text
    .replace(/!?\[\[([^\]|]+?)(?:\\?\|([^\]]+))?\]\]/g, (_all, target: string, alias?: string) => alias ?? target)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|==)(.+?)\1/g, '$2')
    .replace(/\s+#+\s*$/, '')
    .trim();
}

export function parseWikiTarget(inner: string): { target: string; anchor: string | null; alias: string | null } {
  const parts = inner.replace(/\\\|/g, '|').split('|');
  const head = parts[0]!.trim();
  const alias = parts.length > 1 ? parts.slice(1).join('|').trim() || null : null;
  const hash = head.indexOf('#');
  if (hash < 0) return { target: head, anchor: null, alias };
  return { target: head.slice(0, hash).trim(), anchor: head.slice(hash + 1).trim() || null, alias };
}

export function scanMarkdown(body: string, firstLine = 1): ScanResult {
  const headings: ScannedHeading[] = [];
  const links: ScannedLink[] = [];
  let words = 0;
  let characters = 0;
  let fence: { char: string; length: number } | null = null;
  let inMath = false;
  const lines = body.split(/\r?\n/);
  lines.forEach((line, index) => {
    const lineNo = firstLine + index;
    characters += line.length;
    const trimmed = line.trim();
    if (trimmed !== '') words += trimmed.split(/\s+/).length;

    if (fence) {
      const close = FENCE.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length && line.slice(close[0].length).trim() === '') fence = null;
      return;
    }
    const open = FENCE.exec(line);
    if (open) {
      fence = { char: open[1]![0]!, length: open[1]!.length };
      return;
    }
    if (trimmed === '$$') {
      inMath = !inMath;
      return;
    }
    if (inMath) return;

    const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading) {
      const text = plainHeading(heading[2]!);
      if (text) headings.push({ level: heading[1]!.length, text, line: lineNo });
    }

    const withoutCode = line.replace(/(`+)[\s\S]*?\1/g, (span) => ' '.repeat(span.length));
    for (const match of withoutCode.matchAll(/(!?)\[\[([^\]\n]+?)\]\]/g)) {
      const parsed = parseWikiTarget(match[2]!);
      if (!parsed.target && !parsed.anchor) continue;
      links.push({ ...parsed, embed: match[1] === '!', line: lineNo });
    }
  });
  return { headings, links, words, characters };
}
