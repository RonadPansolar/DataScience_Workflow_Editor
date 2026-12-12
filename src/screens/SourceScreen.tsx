import { useDeferredValue, useEffect, useState } from 'react';
import { formatBytes, formatDateTime, formatRelative, shortSha, viaLabel } from '../app/format.ts';
import { href, navigate } from '../app/router.ts';
import { appStore, useAppState } from '../app/store.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { FileViewer } from '../components/FileViewer.tsx';
import { SourceSummary } from '../components/SourceSummary.tsx';
import { Card, ScreenHeader, StatusChip } from '../components/ui.tsx';
import type { SourceBundle, SourceFile } from '../core/source/types.ts';

function MissingContents({ bundle }: { bundle: SourceBundle }) {
  const [missing, setMissing] = useState<string[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void appStore.missingContents(bundle).then((paths) => {
      if (!cancelled) setMissing(paths);
    });
    return () => {
      cancelled = true;
    };
  }, [bundle]);
  if (!missing || missing.length === 0) return null;
  return (
    <p role="alert" className="rounded-md border border-red-400 bg-red-50 p-3 text-sm text-red-950 dark:border-red-700 dark:bg-red-950 dark:text-red-50">
      <span aria-hidden="true">⊗ </span>이 묶음의 파일 내용 {missing.length}개가 이 브라우저에 없습니다. 라이브러리를 다시 불러오세요.
    </p>
  );
}

function FileTable({ bundle, onOpen }: { bundle: SourceBundle; onOpen: (file: SourceFile) => void }) {
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query.trim().toLowerCase());
  const files = deferred ? bundle.files.filter((file) => file.path.toLowerCase().includes(deferred)) : bundle.files;
  return (
    <Card title={`파일 목록 (${bundle.files.length}개)`}>
      <label className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        경로로 거르기
        <input
          className="input w-full max-w-sm"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="예: content/kb/theory"
        />
      </label>
      <p className="muted mb-2 text-sm" aria-live="polite">
        {files.length}개 보임
      </p>
      <div className="overflow-x-auto">
        <table className="data-table" data-testid="source-files">
          <thead>
            <tr>
              <th scope="col">경로</th>
              <th scope="col">크기</th>
              <th scope="col">SHA-256</th>
              <th scope="col">Git blob SHA</th>
              <th scope="col">
                <span className="sr-only">보기</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {files.map((file) => (
              <tr key={file.path}>
                <td className="break-all">
                  <code>{file.path}</code>
                </td>
                <td className="whitespace-nowrap">{formatBytes(file.size)}</td>
                <td>
                  <code title={file.sha256}>{file.sha256.slice(0, 12)}</code>
                </td>
                <td>
                  <code title={file.gitSha}>{file.gitSha.slice(0, 12)}</code>
                </td>
                <td>
                  <button
                    type="button"
                    className="btn btn-secondary min-h-7 px-2 py-0.5 text-xs"
                    aria-label={`보기: ${file.path}`}
                    onClick={() => onOpen(file)}
                  >
                    보기
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function SourceScreen({ id }: { id: string | null }) {
  const state = useAppState();
  const bundle = state.sources.find((source) => source.id === (id ?? state.activeId)) ?? null;
  const [viewing, setViewing] = useState<SourceFile | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!state.ready) return <p className="muted">원문 보관소를 여는 중…</p>;

  if (!bundle) {
    return (
      <>
        <ScreenHeader title="원본 묶음" />
        <Card title={id ? '그 원본 묶음이 없습니다' : '불러온 라이브러리가 없습니다'}>
          <p className="text-sm">
            {id ? '지웠거나 다른 브라우저의 묶음입니다. ' : '아직 불러온 라이브러리가 없습니다. '}
            <a className="btn-link" href={href('/load')}>
              불러오기로 가기
            </a>
          </p>
        </Card>
      </>
    );
  }

  const isActive = bundle.id === state.activeId;
  const busy = Boolean(state.task);
  const verified = bundle.verification.method === 'git-tree' && bundle.verification.matched === bundle.verification.total;
  const sameCommit = bundle.commit ? state.sources.filter((source) => source.id !== bundle.id && source.commit === bundle.commit) : [];

  return (
    <>
      <ScreenHeader
        title="원본 묶음"
        description="편집기가 불러온 라이브러리 파일과 그 기준 커밋입니다. 편집과 반영은 이 묶음을 기준으로 합니다(정책 12.9)."
      />
      <div className="grid gap-4">
        <MissingContents bundle={bundle} />
        <Card
          title={isActive ? '기준으로 쓰는 묶음' : '이 묶음은 기준이 아닙니다'}
          actions={
            <>
              {!isActive ? (
                <button type="button" className="btn btn-primary" onClick={() => void appStore.setActive(bundle.id)}>
                  이 묶음을 기준으로
                </button>
              ) : null}
              {bundle.commit && !verified ? (
                <button type="button" className="btn btn-secondary" disabled={busy || !state.online} onClick={() => void appStore.verifySource(bundle.id)}>
                  GitHub 트리와 대조
                </button>
              ) : null}
              <button type="button" className="btn btn-secondary" disabled={busy || !state.online} onClick={() => void appStore.checkLatestMain()}>
                최신 {state.target.ref} 확인
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
                지우기
              </button>
            </>
          }
        >
          <SourceSummary bundle={bundle} />
        </Card>

        {sameCommit.length > 0 ? (
          <Card title="같은 커밋의 다른 묶음">
            <ul className="space-y-2 text-sm">
              {sameCommit.map((other) => (
                <li key={other.id} className="flex flex-wrap items-center gap-2" data-testid="same-commit-compare">
                  <a className="btn-link" href={href(`/source/${other.id}`)}>
                    {viaLabel(other.via)} · {formatDateTime(other.loadedAt)}
                  </a>
                  {other.fingerprint === bundle.fingerprint ? (
                    <StatusChip tone="ok">지문이 같습니다(같은 파일과 해시)</StatusChip>
                  ) : (
                    <StatusChip tone="error">지문이 다릅니다</StatusChip>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <FileTable bundle={bundle} onOpen={setViewing} />

        <Card title="불러온 기록">
          <p className="muted mb-2 text-sm">최근 묶음 다섯 개를 남기고, 더 오래된 묶음은 새로 불러올 때 지웁니다.</p>
          <ul className="space-y-1 text-sm">
            {state.sources.map((source) => (
              <li key={source.id} className="flex flex-wrap items-center gap-2">
                <a
                  className="btn-link"
                  href={href(`/source/${source.id}`)}
                  aria-current={source.id === bundle.id ? 'page' : undefined}
                >
                  {source.ref ?? 'zip'}@{shortSha(source.commit)} · {viaLabel(source.via)} · {formatRelative(source.loadedAt)}
                </a>
                {source.id === state.activeId ? <StatusChip tone="plain">기준</StatusChip> : null}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <FileViewer file={viewing} onClose={() => setViewing(null)} />
      <ConfirmDialog
        open={confirmDelete}
        title="원본 묶음 지우기"
        confirmLabel="지우기"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          void appStore.removeSource(bundle.id).then(() => navigate('/source'));
        }}
      >
        <p>
          <code>
            {bundle.ref ?? 'zip'}@{shortSha(bundle.commit)}
          </code>{' '}
          묶음과, 다른 묶음이 쓰지 않는 파일 내용을 이 브라우저에서 지웁니다. 저장소(GitHub)는 바뀌지 않으며, 다시 불러오면 됩니다.
        </p>
      </ConfirmDialog>
    </>
  );
}
