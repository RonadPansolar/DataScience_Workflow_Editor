// 글자 분류와 작은 도우미(정책 3.2 해석 기준, B-0, 슬러그).

/** CommonMark의 공백(줄바꿈 포함). 글 처음과 끝도 공백으로 봅니다(undefined). */
export function isWs(ch: string | undefined): boolean {
  return ch === undefined || /\s/u.test(ch);
}

/** CommonMark 0.31의 구두점: 유니코드 P(구두점)와 S(기호) */
export function isPunct(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{P}\p{S}]/u.test(ch);
}

/** 한글·한자·가나(정책 3.2의 CJK 친화 규칙) */
export function isCjk(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch);
}

/** CommonMark의 왼쪽 기대기(left-flanking) */
export function leftFlanking(prev: string | undefined, next: string | undefined): boolean {
  return !isWs(next) && (!isPunct(next) || isWs(prev) || isPunct(prev));
}

/** CommonMark의 오른쪽 기대기(right-flanking) */
export function rightFlanking(prev: string | undefined, next: string | undefined): boolean {
  return !isWs(prev) && (!isPunct(prev) || isWs(next) || isPunct(next));
}

/** 정책 3.2의 강조 경계: 한글·한자 옆이면 구두점 조건을 풉니다(편집 원문 읽기). */
export function leftFlankingCjk(prev: string | undefined, next: string | undefined): boolean {
  return !isWs(next) && (!isPunct(next) || isWs(prev) || isPunct(prev) || isCjk(prev));
}

export function rightFlankingCjk(prev: string | undefined, next: string | undefined): boolean {
  return !isWs(prev) && (!isPunct(prev) || isWs(next) || isPunct(next) || isCjk(next));
}

/**
 * B-0b: NFC로 맞추고, U+200B·U+FEFF는 지우고, U+00A0은 공백, U+2028·U+2029는 줄바꿈으로.
 * 이모지에 쓰이는 U+200D와 변이 선택자는 둡니다. 코드 밖의 글자에만 씁니다.
 */
export function normalizeText(text: string): string {
  return text.normalize('NFC').replace(/[\u200B\uFEFF]/g, '').replace(/\u00A0/g, ' ').replace(/[\u2028\u2029]/g, '\n');
}

/** B-0a: BOM과 CRLF·CR을 지우고 LF로 맞춥니다. */
export function normalizeNewlines(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

/**
 * github-slugger와 같은 방식의 제목 슬러그(Fumadocs와 라이브러리 lib/mdx-parse.ts가 씀).
 * 소문자로 바꾸고, 글자·숫자·결합 문자·연결 구두점·하이픈·공백 밖의 글자를 지우고, 공백을 하이픈으로.
 */
export function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
}

/** 같은 글자 제목이 여럿이면 `-1`, `-2`를 붙입니다(github-slugger). */
export class Slugger {
  private readonly seen = new Map<string, number>();

  slug(text: string): string {
    const base = slugOf(text);
    let result = base;
    let count = this.seen.get(base) ?? 0;
    while (this.seen.has(result)) {
      count += 1;
      result = `${base}-${count}`;
    }
    this.seen.set(base, count);
    this.seen.set(result, 0);
    return result;
  }
}

/** 제목 글자에서 링크·서식 기호를 걷어 냅니다(슬러그와 L-3, C-4에 씀). */
export function plainText(text: string): string {
  return text
    .replace(/!?\[\[([^\]|]+?)(?:\\?\|([^\]]+))?\]\]/g, (_all, target: string, alias?: string) => alias ?? target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    .replace(/(\*\*\*|\*\*|__|\*|_|~~|==)(.+?)\1/g, '$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!|~=$<>%])/g, '$1')
    .trim();
}

/** 백틱 코드 펜스 길이(B-23): 안쪽에서 가장 긴 백틱 연속보다 하나 길게, 최소 3 */
export function fenceFor(lines: readonly string[]): string {
  let longest = 0;
  for (const line of lines) for (const match of line.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return '`'.repeat(Math.max(3, longest + 1));
}

/** 인라인 코드 감싸기: 안의 가장 긴 백틱 연속보다 긴 펜스, 앞뒤가 백틱이면 공백을 둠 */
export function inlineCode(code: string): string {
  let longest = 0;
  for (const match of code.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  const fence = '`'.repeat(longest + 1);
  const pad = code.startsWith('`') || code.endsWith('`') || (code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') ? ' ' : '';
  return `${fence}${pad}${code}${pad}${fence}`;
}

/** JSX 속성 값: 큰따옴표나 백슬래시가 있으면 {'…'}(작은따옴표 JS 문자열), 없으면 "…" (C-5, I-28) */
export function jsxAttr(value: string): string {
  if (/["\\]/.test(value)) return `{'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'}`;
  return `"${value}"`;
}

/** 작은따옴표 JS 문자열(X-3의 items) */
export function jsString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

export const IMAGE_EXT = /\.(webp|png|jpe?g|gif|svg)$/i;
/** 이미지처럼 보이지만 사이트가 받지 않는 형식(A-8) */
export const CONVERTIBLE_IMAGE_EXT = /\.(avif|bmp|tiff?|heic|heif)$/i;
export const MEDIA_EXT = /\.(mp3|wav|m4a|ogg|3gp|flac|webm|mp4|mkv|mov|ogv)$/i;
export const PDF_EXT = /\.pdf$/i;
export const CANVAS_EXT = /\.(canvas|base)$/i;

/** 블록 id 모양(L-27) */
export const BLOCK_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
