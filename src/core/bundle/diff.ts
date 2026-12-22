// 반영 zip의 _changes/diff.patch(정책 12.9: 기준 커밋과의 차이)를 만듭니다. 사람이 읽고 검토하는 글이고,
// 적용 도구는 이 글이 아니라 zip 안의 파일과 manifest의 해시로 적용합니다.

const CONTEXT = 3;
/** 이보다 큰 가운데 부분은 줄 단위 비교를 하지 않고 통째로 지우고 더한 것으로 적습니다(브라우저 메모리 보호). */
const MAX_MIDDLE_LINES = 4000;

type Op = { readonly type: ' ' | '-' | '+'; readonly line: string };

/** 마지막 줄에 줄바꿈이 없으면 그 줄 끝에 이 표시를 붙여 비교합니다(줄바꿈 유무도 차이로 봄). */
const NO_EOL = '\u0000';

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  else lines[lines.length - 1] += NO_EOL;
  return lines;
}

/** Myers 비교. 가운데 부분만 받습니다. */
function myers(a: readonly string[], b: readonly string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 2);
  v[offset + 1] = 0;
  // 단계 d마다 그 단계를 시작할 때의 v에서 [-d, d] 띠만 남깁니다(메모리 O(D²)).
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice(offset - d, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d--) {
    const band = trace[d]!;
    const at = (k: number) => band[k + d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ type: ' ', line: a[x - 1]! });
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) ops.push({ type: '+', line: b[y - 1]! });
      else ops.push({ type: '-', line: a[x - 1]! });
    }
    x = prevX;
    y = prevY;
  }
  return ops.reverse();
}

function diffOps(a: readonly string[], b: readonly string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);
  const middle =
    middleA.length + middleB.length > MAX_MIDDLE_LINES
      ? [...middleA.map((line): Op => ({ type: '-', line })), ...middleB.map((line): Op => ({ type: '+', line }))]
      : myers(middleA, middleB);
  return [
    ...a.slice(0, start).map((line): Op => ({ type: ' ', line })),
    ...middle,
    ...a.slice(endA).map((line): Op => ({ type: ' ', line })),
  ];
}

function hunks(ops: readonly Op[]): string[] {
  const out: string[] = [];
  const changed = ops.map((op, index) => (op.type === ' ' ? -1 : index)).filter((index) => index >= 0);
  if (changed.length === 0) return out;
  // 바뀐 줄 앞뒤 3줄씩을 붙이고, 겹치는 묶음은 하나로 합칩니다.
  const ranges: [number, number][] = [];
  for (const index of changed) {
    const from = Math.max(0, index - CONTEXT);
    const to = Math.min(ops.length - 1, index + CONTEXT);
    const last = ranges[ranges.length - 1];
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  }
  // 각 연산 앞까지의 옛·새 줄 수
  const oldBefore: number[] = [];
  const newBefore: number[] = [];
  let oldCount = 0;
  let newCount = 0;
  for (const op of ops) {
    oldBefore.push(oldCount);
    newBefore.push(newCount);
    if (op.type !== '+') oldCount++;
    if (op.type !== '-') newCount++;
  }
  for (const [from, to] of ranges) {
    const slice = ops.slice(from, to + 1);
    const oldLen = slice.filter((op) => op.type !== '+').length;
    const newLen = slice.filter((op) => op.type !== '-').length;
    const oldStart = oldLen === 0 ? oldBefore[from]! : oldBefore[from]! + 1;
    const newStart = newLen === 0 ? newBefore[from]! : newBefore[from]! + 1;
    out.push(`@@ -${oldStart},${oldLen} +${newStart},${newLen} @@`);
    for (const op of slice) {
      if (op.line.endsWith(NO_EOL)) out.push(`${op.type}${op.line.slice(0, -1)}`, '\\ No newline at end of file');
      else out.push(`${op.type}${op.line}`);
    }
  }
  return out;
}

export interface DiffFile {
  /** 바뀐 뒤의 경로. 지운 파일은 지운 경로 */
  readonly path: string;
  /** 이름을 바꿨으면 옛 경로 */
  readonly from?: string;
  /** null이면 기준 커밋에 없던 파일, undefined면 이진 파일 */
  readonly oldText: string | null | undefined;
  /** null이면 지운 파일, undefined면 이진 파일 */
  readonly newText: string | null | undefined;
}

/** 파일 하나의 git 모양 차이(diff --git …) */
export function fileDiff(file: DiffFile): string {
  const oldPath = file.from ?? file.path;
  const lines = [`diff --git a/${oldPath} b/${file.path}`];
  if (file.oldText === null) lines.push('new file mode 100644');
  if (file.newText === null) lines.push('deleted file mode 100644');
  if (file.from && file.from !== file.path) lines.push(`rename from ${file.from}`, `rename to ${file.path}`);
  if (file.oldText === undefined || file.newText === undefined) {
    lines.push(`Binary files ${file.oldText === null ? '/dev/null' : `a/${oldPath}`} and ${file.newText === null ? '/dev/null' : `b/${file.path}`} differ`);
    return `${lines.join('\n')}\n`;
  }
  const ops = diffOps(splitLines(file.oldText ?? ''), splitLines(file.newText ?? ''));
  const body = hunks(ops);
  if (body.length === 0) return `${lines.join('\n')}\n`;
  lines.push(file.oldText === null ? '--- /dev/null' : `--- a/${oldPath}`, file.newText === null ? '+++ /dev/null' : `+++ b/${file.path}`, ...body);
  return `${lines.join('\n')}\n`;
}

export function patchText(files: readonly DiffFile[]): string {
  return files.map(fileDiff).join('');
}
