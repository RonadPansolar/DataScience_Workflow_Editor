import type { FileChange } from '../bundle/manifest.ts';
import { EMPTY_SHA256 } from './types.ts';

// 변환기를 끌어오지 않는 작은 도움 함수(편집 묶음 화면의 첫 짐을 가볍게 둡니다).

/** 반영 zip을 내보낸 뒤 "합쳐짐" 확인에 쓰는 출력 목록(지운 경로는 deleted) */
export function exportedFiles(files: readonly FileChange[]): { path: string; sha256: string; deleted?: boolean }[] {
  return files.flatMap((file) => {
    if (file.action === 'delete') return [{ path: file.path, sha256: EMPTY_SHA256, deleted: true }];
    if (file.action === 'rename') return [{ path: file.path, sha256: file.sha256 }, { path: file.from, sha256: EMPTY_SHA256, deleted: true }];
    return [{ path: file.path, sha256: file.sha256 }];
  });
}
