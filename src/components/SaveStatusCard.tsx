import { formatBytes, formatDateTime, formatRelative } from '../app/format.ts';
import { ARCHIVE_REMIND_MS } from '../app/save-status.ts';
import { appStore, useAppState } from '../app/store.ts';
import { useNow, useSaveStatus } from '../app/use-save-status.ts';
import { MAX_SOURCES } from '../core/store/sources.ts';
import { Fold } from '../editors/shared/Fold.tsx';
import { Card, StatusChip } from './ui.tsx';

// 첫 화면의 "저장 상태와 작업 보관" 카드(계획 7절 2단계, 로드맵 편집기 정책안 18.3, 데이터베이스 편집기 정책 12.2).

const TONE = { ok: 'ok', warn: 'warn', error: 'error', pending: 'plain' } as const;
const REMIND_DAYS = ARCHIVE_REMIND_MS / 86_400_000;

export function SaveStatusCard() {
  const state = useAppState();
  const status = useSaveStatus();
  const now = useNow();
  const storage = state.storage;
  const exporting = state.task?.kind === 'archive-export';
  return (
    <Card
      title="저장 상태와 작업 보관"
      actions={
          <button
            type="button"
            className="btn btn-secondary"
            disabled={Boolean(state.task) || Boolean(state.dbError) || !state.ready}
            onClick={() => void appStore.exportArchive()}
          >
            {exporting ? '내보내는 중…' : '작업 보관 파일 내보내기'}
          </button>
      }
    >
      <p className="flex flex-wrap items-center gap-2" data-testid="save-status">
        <StatusChip tone={TONE[status.tone]}>{status.label}</StatusChip>
        <span className="text-sm">{status.detail}</span>
      </p>
      {status.reminder.due ? (
        <p className="mt-2" role="status" data-testid="archive-reminder">
          <StatusChip tone="warn">작업 보관 파일을 내보낼 때입니다</StatusChip>
        </p>
      ) : null}
      <Fold id="home-storage" title="저장소 자세히" className="fold mt-2" note={state.lastArchiveExportAt ? `작업 보관 파일 ${formatRelative(state.lastArchiveExportAt, now)} 내보냄` : '작업 보관 파일 내보낸 적 없음'}>
      <dl className="kv">
        <dt>저장 위치</dt>
        <dd>
          이 브라우저의 원문 보관소(IndexedDB <code>dsl-editor</code>). 어디에도 보내지 않습니다.
        </dd>
        <dt>영구 저장</dt>
        <dd className="flex flex-wrap items-center gap-2" data-testid="storage-persisted">
          {storage?.persisted === true ? <StatusChip tone="ok">켜짐</StatusChip> : null}
          {storage?.persisted === false ? (
            <>
              <StatusChip tone="warn">꺼짐: 저장 공간이 모자라면 브라우저가 지울 수 있음</StatusChip>
              <button type="button" className="btn btn-secondary" onClick={() => void appStore.requestPersistence()}>
                영구 저장 요청
              </button>
            </>
          ) : null}
          {storage && storage.persisted === null ? <StatusChip tone="plain">이 브라우저는 알려 주지 않음</StatusChip> : null}
          {!storage ? <span className="muted">확인 중…</span> : null}
        </dd>
        {storage?.usage !== null && storage?.usage !== undefined ? (
          <>
            <dt>사용량</dt>
            <dd>
              {formatBytes(storage.usage)}
              {storage.quota ? <span className="muted"> / 쓸 수 있는 양 {formatBytes(storage.quota)}</span> : null}
            </dd>
          </>
        ) : null}
        <dt>담긴 것</dt>
        <dd data-testid="store-contents">
          원본 묶음 {state.sources.length}개(최근 {MAX_SOURCES}개까지, 편집 묶음이 쓰는 기준은 더 남김) · 편집 묶음 {state.bundles.filter((bundle) => bundle.status !== 'merged').length}개 · 초안{' '}
          {state.drafts.length}개
        </dd>
        <dt>작업 보관 파일</dt>
        <dd data-testid="archive-last">
          {state.lastArchiveExportAt ? (
            <>
              마지막으로 {formatDateTime(state.lastArchiveExportAt)}({formatRelative(state.lastArchiveExportAt, now)})에 내보냄
            </>
          ) : (
            <span>아직 내보낸 적 없음</span>
          )}
        </dd>
        <dt>알림 규칙</dt>
        <dd className="text-sm">
          내보내지 않은 초안이 있고 마지막 작업 보관 파일이 {REMIND_DAYS}일보다 오래되면, 이 카드와 상태 표시줄의 저장 칸에 ▲를 붙여 내보내기를 권합니다.{' '}
          {status.reminder.due
            ? `내보내지 않은 초안이 ${status.reminder.unexported}개 있어 지금 권합니다.`
            : `지금은 내보내지 않은 초안이 ${status.reminder.unexported}개라 권할 것이 없습니다.`}
        </dd>
      </dl>
      </Fold>
    </Card>
  );
}
