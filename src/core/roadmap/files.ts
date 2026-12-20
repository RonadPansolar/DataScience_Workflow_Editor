// 로드맵 묶음이 함께 고치는 글 파일(로드맵 편집기 정책안 21.2의 8·10).
// 작업 단계 페이지는 속성 블록의 order: 줄만 바꾸고 나머지 바이트는 그대로 둡니다.
// CHANGELOG.md는 판 표의 맨 아래에 한 줄을 더합니다.

export const CHANGELOG_PATH = 'content/roadmap/CHANGELOG.md';

/** 맨 앞 속성 블록(--- … ---)의 order: 줄을 바꾼 글. 속성 블록이나 order 줄이 없으면 null */
export function setOrderLine(text: string, order: number): string | null {
  const front = /^---(\r?\n)([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!front) return null;
  const start = 3 + front[1]!.length;
  const block = front[2]!;
  const line = /^order:[ \t]*[^\r\n]*$/m.exec(block);
  if (!line) return null;
  const at = start + line.index;
  return `${text.slice(0, at)}order: ${order}${text.slice(at + line[0].length)}`;
}

/** 표 칸에 넣을 글: | 는 \|로, 줄바꿈은 공백으로 */
export function tableCell(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

/**
 * CHANGELOG 판 표(첫 번째 표, 머리에 "버전")의 맨 아래에 `| 판 | 날짜 | 바뀐 점 |`을 더합니다.
 * 같은 판의 줄이 이미 있으면 그 줄을 바꿉니다(같은 묶음을 다시 내보낼 때). 판 표가 없으면 null
 */
export function appendChangelogRow(text: string, version: number, date: string, line: string): string | null {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const header = lines.findIndex((item) => /^\|.*버전.*\|/.test(item));
  if (header < 0 || !/^\|\s*-+/.test(lines[header + 1] ?? '')) return null;
  let last = header + 1;
  while (last + 1 < lines.length && lines[last + 1]!.startsWith('|')) last++;
  const row = `| ${version} | ${date} | ${tableCell(line)} |`;
  const same = lines.findIndex((item, i) => i > header + 1 && i <= last && new RegExp(`^\\|\\s*${version}\\s*\\|`).test(item));
  if (same >= 0) lines[same] = row;
  else lines.splice(last + 1, 0, row);
  return lines.join(eol);
}

/** CHANGELOG 판 표에서 그 판의 바뀐 점(없으면 null) */
export function changelogEntry(text: string, version: number): string | null {
  const match = new RegExp(`^\\|\\s*${version}\\s*\\|[^|]*\\|\\s*(.*?)\\s*\\|\\s*$`, 'm').exec(text);
  return match ? match[1]!.replace(/\\\|/g, '|') : null;
}
