import { sha256OfText } from '../hash.ts';

export function compareByPath(a: { path: string }, b: { path: string }): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/**
 * 원본 묶음의 지문: "경로<TAB>SHA-256" 줄을 경로 순서로 이은 글의 SHA-256입니다.
 * GitHub에서 불러온 묶음과 저장소 zip으로 연 묶음이 같은 파일이면 지문이 같습니다.
 */
export async function computeFingerprint(files: readonly { path: string; sha256: string }[]): Promise<string> {
  const lines = [...files]
    .sort(compareByPath)
    .map((file) => `${file.path}\t${file.sha256}\n`)
    .join('');
  return sha256OfText(lines);
}
