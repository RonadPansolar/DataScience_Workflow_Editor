import { zipSync, type Zippable } from 'fflate';
import { EditorError } from '../errors.ts';
import { collisionKey, zipPathProblem } from './paths.ts';

// 같은 파일 목록에서 늘 같은 zip이 나오도록, 모든 파일의 시각을 고정하고 경로 순서로 담습니다.
// zip의 시각은 지역 시각 칸에 적히므로, 지역 시각 기준 Date를 써야 시간대와 상관없이 같은 바이트가 됩니다.
const FIXED_MTIME = new Date(2026, 0, 1, 0, 0, 0);

export interface ZipInputFile {
  readonly path: string;
  readonly data: Uint8Array;
}

export function writeZip(files: readonly ZipInputFile[], options: { level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 } = {}): Uint8Array<ArrayBuffer> {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const zippable: Zippable = {};
  const seen = new Set<string>();
  for (const file of sorted) {
    const problem = zipPathProblem(file.path);
    if (problem || file.path.endsWith('/')) {
      throw new EditorError('zip.bad-path', `zip에 담을 수 없는 경로입니다: ${problem ?? '폴더 이름'}.`, { details: [file.path] });
    }
    const key = collisionKey(file.path);
    if (seen.has(key)) throw new EditorError('zip.duplicate', 'zip에 같은 경로를 두 번 담을 수 없습니다.', { details: [file.path] });
    seen.add(key);
    zippable[file.path] = [file.data, { level: options.level ?? 6, mtime: FIXED_MTIME }];
  }
  return zipSync(zippable);
}
