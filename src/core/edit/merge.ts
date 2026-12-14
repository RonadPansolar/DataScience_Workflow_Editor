// 3-way 합치기(데이터베이스 편집기 정책 12.3). 줄 단위 diff3입니다.
// 기준(base) = 초안을 시작할 때의 편집 원문, 저쪽(theirs) = 새 main 파일의 편집 원문, 내 것(mine) = 초안.
// 겹치지 않게 바뀌었으면 저절로 합치고, 같은 곳을 서로 다르게 고쳤으면 충돌 표시를 넣습니다.
// 충돌 표시가 남은 초안은 내보낼 수 없습니다(conflictMarkers, 정책 12.3 오류).

export const MARK_MINE = '<<<<<<< 내 초안';
export const MARK_BASE = '||||||| 초안을 시작할 때';
export const MARK_SPLIT = '=======';
export const MARK_THEIRS = '>>>>>>> 새 main';

export interface MergeResult {
  readonly text: string;
  /** 충돌 덩어리 수. 0이면 저절로 합쳐짐 */
  readonly conflicts: number;
}

/** 가운데 부분이 이보다 크면 LCS를 구하지 않고 통째로 다르다고 봅니다(브라우저가 멈추지 않게). */
const MAX_CELLS = 4_000_000;

/** a와 b의 최장 공통 부분열. 짝이 된 (a 줄, b 줄) 번호를 a 순서로 돌려줍니다. */
function lcsPairs(a: readonly string[], b: readonly string[]): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);
  const n = endA - start;
  const m = endB - start;
  if (n > 0 && m > 0 && n * m <= MAX_CELLS) {
    // 뒤에서부터 채우는 LCS 표(Uint32Array 한 장)
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        pairs.push([start + i, start + j]);
        i++;
        j++;
      } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++;
      else j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) pairs.push([endA + k, endB + k]);
  return pairs;
}

function split(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  // 끝 줄바꿈은 줄로 세지 않습니다(합친 뒤 다시 붙임).
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function same(x: readonly string[], y: readonly string[]): boolean {
  return x.length === y.length && x.every((line, index) => line === y[index]);
}

/**
 * diff3 합치기(Khanna·Kunal·Pierce, "A Formal Investigation of Diff3"의 차례).
 * 세 글이 모두 같은 줄로 맞는 "안정 덩어리"와 그 사이의 "불안정 덩어리"를 번갈아 찾습니다.
 */
export function merge3(base: string, mine: string, theirs: string): MergeResult {
  if (mine === theirs) return { text: mine, conflicts: 0 };
  if (base === mine) return { text: theirs, conflicts: 0 };
  if (base === theirs) return { text: mine, conflicts: 0 };
  const o = split(base);
  const a = split(mine);
  const b = split(theirs);
  const ma = new Map<number, number>();
  const mb = new Map<number, number>();
  for (const [i, j] of lcsPairs(o, a)) ma.set(i, j);
  for (const [i, j] of lcsPairs(o, b)) mb.set(i, j);
  const out: string[] = [];
  let conflicts = 0;
  let lo = 0;
  let la = 0;
  let lb = 0;
  const emitUnstable = (ao: number, aa: number, ab: number) => {
    const partA = a.slice(la, aa);
    const partO = o.slice(lo, ao);
    const partB = b.slice(lb, ab);
    if (same(partA, partO)) out.push(...partB);
    else if (same(partB, partO)) out.push(...partA);
    else if (same(partA, partB)) out.push(...partA);
    else {
      conflicts++;
      out.push(MARK_MINE, ...partA, MARK_BASE, ...partO, MARK_SPLIT, ...partB, MARK_THEIRS);
    }
  };
  for (;;) {
    // 다음 줄이 셋 모두에서 짝이면 안정 덩어리를 늘립니다.
    let i = 0;
    while (lo + i < o.length && ma.get(lo + i) === la + i && mb.get(lo + i) === lb + i) i++;
    if (i > 0) {
      out.push(...o.slice(lo, lo + i));
      lo += i;
      la += i;
      lb += i;
      continue;
    }
    // 셋 모두에 짝이 있는 다음 기준 줄을 찾습니다.
    let next = -1;
    for (let k = lo; k < o.length; k++) {
      const ja = ma.get(k);
      const jb = mb.get(k);
      if (ja !== undefined && jb !== undefined && ja >= la && jb >= lb) {
        next = k;
        break;
      }
    }
    if (next < 0) {
      if (lo < o.length || la < a.length || lb < b.length) emitUnstable(o.length, a.length, b.length);
      break;
    }
    emitUnstable(next, ma.get(next)!, mb.get(next)!);
    lo = next;
    la = ma.get(next)!;
    lb = mb.get(next)!;
  }
  const endsWithNewline = mine.endsWith('\n') || theirs.endsWith('\n');
  const text = out.join('\n');
  return { text: text && endsWithNewline ? `${text}\n` : text, conflicts };
}

/** 충돌 표시가 남은 줄(1부터). 남아 있으면 내보내기를 막습니다(정책 12.3). */
export function conflictMarkers(source: string): number[] {
  const lines: number[] = [];
  source.split('\n').forEach((line, index) => {
    if (line.startsWith('<<<<<<< ') || line.startsWith('>>>>>>> ') || line.startsWith('||||||| ') || line === MARK_SPLIT) lines.push(index + 1);
  });
  // ======= 한 줄만 있으면 Setext 제목 밑줄일 수 있어 충돌로 보지 않습니다.
  const hasOpen = lines.some((line) => source.split('\n')[line - 1]!.startsWith('<<<<<<< '));
  return hasOpen ? lines : [];
}
