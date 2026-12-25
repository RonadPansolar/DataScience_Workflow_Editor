// 본문에서 제목(개요)과 위키링크(연결)를 찾는 가벼운 훑기입니다.
// 변환기(4단계)가 아니라 화면의 개요·연결 패널을 위한 것이라, 코드 블록·수식 블록·MDX 주석만 건너뜁니다.

import { CONVERTIBLE_IMAGE_EXT, IMAGE_EXT } from '../convert/text.ts';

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

/**
 * MDX 주석 `{/* … *\/}`을 같은 길이의 빈칸으로 바꿉니다. 여러 줄에 걸칠 수 있어 주석 안인지(inside)를 이어받습니다.
 * 사이트는 주석을 그리지 않고 저장소 검사도 주석 안의 `[[id]]`를 링크로 보지 않습니다(템플릿의 안내 주석이 그 예).
 * 인라인 코드 안의 글자는 주석이 아닙니다.
 */
function maskComments(line: string, inside: boolean): { text: string; inside: boolean } {
  let text = '';
  let at = 0;
  while (at < line.length) {
    if (inside) {
      const end = line.indexOf('*/}', at);
      const stop = end < 0 ? line.length : end + 3;
      text += ' '.repeat(stop - at);
      at = stop;
      if (end >= 0) inside = false;
    } else if (line.startsWith('{/*', at)) {
      inside = true;
      text += '   ';
      at += 3;
    } else if (line[at] === '`') {
      const run = /^`+/.exec(line.slice(at))![0];
      const close = new RegExp(`(?<!\`)${run}(?!\`)`).exec(line.slice(at + run.length));
      const stop = close ? at + run.length + close.index + run.length : at + run.length;
      text += line.slice(at, stop);
      at = stop;
    } else {
      text += line[at];
      at += 1;
    }
  }
  return { text, inside };
}

export function scanMarkdown(body: string, firstLine = 1): ScanResult {
  const headings: ScannedHeading[] = [];
  const links: ScannedLink[] = [];
  let words = 0;
  let characters = 0;
  let fence: { char: string; length: number } | null = null;
  let inMath = false;
  let inComment = false;
  const lines = body.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const lineNo = firstLine + index;
    characters += raw.length;
    if (raw.trim() !== '') words += raw.trim().split(/\s+/).length;
    let line = raw;
    if (!fence && !inMath) {
      const masked = maskComments(raw, inComment);
      line = masked.text;
      inComment = masked.inside;
    }
    const trimmed = line.trim();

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
      // 이미지 삽입 ![[이름.webp|대체 텍스트]]는 페이지 링크가 아닙니다. 그림이 있는지는 이미지 검사(A 규칙)가 봅니다.
      if (match[1] === '!' && (IMAGE_EXT.test(parsed.target) || CONVERTIBLE_IMAGE_EXT.test(parsed.target))) continue;
      links.push({ ...parsed, embed: match[1] === '!', line: lineNo });
    }
  });
  return { headings, links, words, characters };
}
