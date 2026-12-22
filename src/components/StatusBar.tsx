import { EDITOR_VERSION } from '../app/build-info.ts';
import { formatBytes, formatDateTime, formatRelative, shortSha } from '../app/format.ts';
import { href } from '../app/router.ts';
import { useActiveSource, useAppState } from '../app/store.ts';
import { useSaveStatus } from '../app/use-save-status.ts';

/** 화면 맨 아래 상태 표시줄(로드맵 편집기 정책안 18.1 가운데 1단계 칸). */
export function StatusBar() {
  const state = useAppState();
  const active = useActiveSource();

  const save = useSaveStatus();

  const newer =
    active && state.latestMain && active.commit && state.latestMain.commit !== active.commit && state.latestMain.repo === `${active.repo.owner}/${active.repo.name}`;

  return (
    <footer className="sticky bottom-0 z-40 border-t border-slate-200 bg-slate-50 text-xs dark:border-slate-700 dark:bg-slate-900">
      <div className="mx-auto flex min-h-8 max-w-6xl flex-wrap items-center gap-x-5 gap-y-1 px-4 py-1">
        <a href={href('/archive')} className="hover:underline" data-testid="status-storage" title={save.detail}>
          <span aria-hidden="true">{save.icon} </span>
          저장: {save.label}
          {save.reminder.due && save.label !== '작업 보관 파일을 내보낼 때' ? <span> · ▲ 작업 보관 파일을 내보낼 때</span> : null}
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
