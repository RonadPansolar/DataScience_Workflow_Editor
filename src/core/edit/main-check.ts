import { fetchCommitSha, fetchTree, type GitHubRequestOptions } from '../source/github.ts';
import type { SourceBundle } from '../source/types.ts';

// 내보내기 직전의 최신 main 확인(로드맵 편집기 정책안 18.1 "3단계부터 내보내기 직전에는 저절로", 데이터베이스 편집기 정책 12.3).

export interface MainCheck {
  /** 지금 main이 가리키는 커밋 */
  readonly latest: string;
  /** 기준 커밋 뒤로 main이 움직였는가 */
  readonly moved: boolean;
  /** 기준 커밋 뒤에 main에서 바뀌거나 새로 생긴, 묶음의 파일 */
  readonly conflicts: readonly string[];
}

/** API 1번(main이 그대로면) 또는 2번(움직였으면 새 트리를 읽어 묶음의 파일만 대조). */
export async function checkMainForBundle(
  source: SourceBundle,
  files: readonly { readonly path: string; readonly action: 'add' | 'modify' | 'delete' | 'rename' }[],
  options: GitHubRequestOptions & { readonly ref?: string } = {},
): Promise<MainCheck> {
  const latest = await fetchCommitSha(source.repo, options.ref ?? source.ref ?? 'main', options);
  if (latest === source.commit) return { latest, moved: false, conflicts: [] };
  const tree = await fetchTree(source.repo, latest, options);
  const now = new Map(tree.filter((entry) => entry.type === 'blob').map((entry) => [entry.path, entry.sha]));
  const base = new Map(source.files.map((file) => [file.path, file.gitSha]));
  const conflicts = files
    .filter((file) => (file.action === 'add' ? now.has(file.path) : now.get(file.path) !== base.get(file.path)))
    .map((file) => file.path);
  return { latest, moved: true, conflicts };
}
