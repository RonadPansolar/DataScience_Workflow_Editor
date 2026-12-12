import { formatBytes, formatDateTime, formatRelative } from '../app/format.ts';
import { href, navigate } from '../app/router.ts';
import { appStore, useActiveSource, useAppState } from '../app/store.ts';
import { SourceSummary } from '../components/SourceSummary.tsx';
import { Card, FilePickerButton, ScreenHeader, StatusChip } from '../components/ui.tsx';

function EmptyState() {
  const state = useAppState();
  const busy = Boolean(state.task) || Boolean(state.dbError);
  return (
    <Card title="시작하기">
      <p data-testid="empty-state">아직 불러온 라이브러리가 없습니다.</p>
      <p className="muted mt-1 text-sm">
        GitHub에서 라이브러리 main을 불러오거나, GitHub에서 내려받은 저장소 zip을 여세요. 다른 브라우저에서 내보낸 작업 보관 파일을 가져와도 됩니다.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => {
            navigate('/load');
            void appStore.loadFromGitHub();
          }}
        >
          GitHub에서 불러오기
        </button>
        <FilePickerButton
          label="저장소 zip 열기"
          accept=".zip,application/zip"
          disabled={busy}
          onFile={(file) => {
            navigate('/load');
            void appStore.loadFromZip(file);
          }}
        />
        <a className="btn btn-secondary" href={href('/archive')}>
          작업 보관 파일 가져오기
        </a>
      </div>
    </Card>
  );
}

function StorageCard() {
  const state = useAppState();
  const storage = state.storage;
  return (
    <Card title="이 브라우저의 저장 상태">
      {state.dbError ? (
        <p>
          <StatusChip tone="error">쓸 수 없음</StatusChip> {state.dbError}
        </p>
      ) : (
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
          <dt>작업 보관 파일</dt>
          <dd>
            {state.lastArchiveExportAt ? (
              <>
                마지막으로 {formatDateTime(state.lastArchiveExportAt)}({formatRelative(state.lastArchiveExportAt)})에 내보냄
              </>
            ) : (
              <span>아직 내보낸 적 없음</span>
            )}{' '}
            · <a className="btn-link" href={href('/archive')}>작업 보관으로</a>
          </dd>
        </dl>
      )}
    </Card>
  );
}

export function HomeScreen() {
  const state = useAppState();
  const active = useActiveSource();
  return (
    <>
      <ScreenHeader
        title="첫 화면"
        description="DataScience 작업 프로세스 라이브러리를 브라우저에서 불러와 고치고, 반영 zip으로 내보내는 편집기입니다. 서버와 로그인이 없고, 작업은 이 브라우저에만 저장됩니다."
      />
      <div className="grid gap-4">
        {!state.ready ? <p className="muted">원문 보관소를 여는 중…</p> : null}
        {state.ready && !active ? <EmptyState /> : null}
        {active ? (
          <Card
            title="불러온 라이브러리"
            actions={
              <>
                <a className="btn btn-secondary" href={href('/source')}>
                  파일 목록 보기
                </a>
                <button type="button" className="btn btn-secondary" disabled={Boolean(state.task)} onClick={() => void appStore.checkLatestMain()}>
                  최신 {state.target.ref} 확인
                </button>
                <a className="btn btn-secondary" href={href('/load')}>
                  다시 불러오기
                </a>
              </>
            }
          >
            <SourceSummary bundle={active} />
          </Card>
        ) : null}
        <StorageCard />
        <Card title="이 판에서 할 수 있는 일">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>GitHub에서 라이브러리 main을 불러오고, 받은 파일의 해시가 저장소와 같은지 확인합니다.</li>
            <li>GitHub에서 내려받은 저장소 zip을 열고, 같은 커밋을 GitHub에서 불러온 묶음과 지문을 견줍니다.</li>
            <li>작업 보관 파일로 이 브라우저의 작업을 내보내고 다른 브라우저에서 가져옵니다.</li>
            <li>한 번 연 뒤에는 인터넷을 끊어도 편집기가 열리고, 불러온 라이브러리가 남아 있습니다.</li>
          </ul>
          <p className="muted mt-3 text-sm">
            로드맵 개요, 데이터베이스 구조 요약, 오늘의 토막상식(2단계), 편집 묶음과 반영 zip(3단계), 데이터베이스 편집기(4단계), 로드맵 편집기(5단계)는 다음 판에서 더해집니다.
          </p>
        </Card>
      </div>
    </>
  );
}
