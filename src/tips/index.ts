import raw from '../../data/tips.json';
import { parseTipsFile, type TipsFile } from './schema.ts';

let cached: TipsFile | null | undefined;

/** 빌드에 넣은 토막상식 묶음. 빌드할 때 이미 검사했지만, 화면에서도 스키마를 한 번 더 지납니다. */
export function getTips(): TipsFile | null {
  if (cached === undefined) {
    const result = parseTipsFile(raw);
    cached = result.success ? result.data : null;
  }
  return cached;
}
