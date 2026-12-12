import { EDITOR_VERSION } from '../app/build-info.ts';
import { formatBytes, formatDateTime, formatRelative, shortSha } from '../app/format.ts';
import { href } from '../app/router.ts';
import { useActiveSource, useAppState } from '../app/store.ts';

/** 화면 맨 아래 상태 표시줄(로드맵 편집기 정책안 18.1 가운데 1단계 칸). */
export function StatusBar() {
  const state = useAppState();
  const active = useActiveSource();

  let storageText = '저장소 확인 중';
  let storageIcon = '…';
  if (state.dbError) {
    storageText = '브라우저 저장소를 쓸 수 없음';
    storageIcon = '⊗';
  } else if (state.storage) {
    if (state.storage.persisted === true) {
      storageText = '영구 저장';
      storageIcon = '✓';
    } else if (state.storage.persisted === false) {
      storageText = '임시 저장소(브라우저가 지울 수 있음)';
      storageIcon = '▲';
    } else {
      storageText = '브라우저 저장소';
      storageIcon = '✓';
    }
  }

  const newer =
    active && state.latestMain && active.commit && state.latestMain.commit !== active.commit && state.latestMain.repo === `${active.repo.owner}/${active.repo.name}`;

  return (
    <footer className="sticky bottom-0 z-40 border-t border-slate-200 bg-slate-50 text-xs dark:border-slate-700 dark:bg-slate-900">
      <div className="mx-auto flex min-h-8 max-w-6xl flex-wrap items-center gap-x-5 gap-y-1 px-4 py-1">
        <a href={href('/archive')} className="hover:underline" data-testid="status-storage">
          <span aria-hidden="true">{storageIcon} </span>
          저장: {storageText}
          {state.storage?.usage !== null && state.storage?.usage !== undefined ? (
            <span className="hidden sm:inline"> · {formatBytes(state.storage.usage)} 사용</span>
          ) : null}
        </a>
        <a href={href('/source')} className="hover:underline" data-testid="status-base">
          기준:{' '}
          {active ? (
            <>
              <code>
                {active.ref ?? 'zip'}@{shortSha(active.commit)}
              </code>{' '}
              <span title={formatDateTime(active.loadedAt)}>· {formatRelative(active.loadedAt)} 불러옴</span>
              {newer ? <span> · ▲ 새 {state.latestMain?.ref} 있음</span> : null}
            </>
          ) : (
            '불러온 라이브러리 없음'
          )}
        </a>
        <span data-testid="status-online">
          <span aria-hidden="true">{state.online ? '● ' : '○ '}</span>
          인터넷: {state.online ? '연결됨' : '끊김'}
        </span>
        {state.task ? <span aria-hidden="true">… {state.task.label} 중</span> : null}
        <span className="ml-auto">
          편집기 <code>v{EDITOR_VERSION}</code>
        </span>
      </div>
    </footer>
  );
}
