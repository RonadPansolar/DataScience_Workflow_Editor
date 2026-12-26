import { Fold } from '../editors/shared/Fold.tsx';
import { useState, type FormEvent } from 'react';
import { href } from '../app/router.ts';
import { appStore, useAppState } from '../app/store.ts';
import { FileDrop } from '../components/FileDrop.tsx';
import { ProgressPanel } from '../components/ProgressPanel.tsx';
import { Card, DetailList, ScreenHeader, StatusChip } from '../components/ui.tsx';
import { DEFAULT_SOURCE_TARGET, sourceTargetSchema, type SourceTarget } from '../core/source/types.ts';

function TargetForm({ target, disabled }: { target: SourceTarget; disabled: boolean }) {
  const [draft, setDraft] = useState<SourceTarget>(target);
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = sourceTargetSchema.safeParse({ owner: draft.owner.trim(), name: draft.name.trim(), ref: draft.ref.trim() });
    if (!parsed.success) {
      setError('저장소 소유자, 이름, 브랜치를 영문·숫자·하이픈으로 바르게 적으세요.');
      return;
    }
    setError(null);
    void appStore.setTarget(parsed.data);
  }

  return (
    <Fold id="load-target" title="다른 저장소나 브랜치에서 불러오기" className="fold mt-3">
      <form className="mt-3 grid gap-3 sm:grid-cols-3" onSubmit={submit}>
        <label className="grid gap-1 text-sm">
          소유자
          <input className="input" value={draft.owner} onChange={(e) => setDraft({ ...draft, owner: e.target.value })} disabled={disabled} />
        </label>
        <label className="grid gap-1 text-sm">
          저장소 이름
          <input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} disabled={disabled} />
        </label>
        <label className="grid gap-1 text-sm">
          브랜치
          <input className="input" value={draft.ref} onChange={(e) => setDraft({ ...draft, ref: e.target.value })} disabled={disabled} />
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-3">
          <button type="submit" className="btn btn-secondary" disabled={disabled}>
            이 저장소로 정하기
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={disabled}
            onClick={() => {
              setDraft({ ...DEFAULT_SOURCE_TARGET });
              setError(null);
              void appStore.setTarget({ ...DEFAULT_SOURCE_TARGET });
            }}
          >
            기본값(라이브러리 main)으로
          </button>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-red-800 sm:col-span-3 dark:text-red-200">
            {error}
          </p>
        ) : null}
      </form>
    </Fold>
  );
}

export function LoadScreen() {
  const state = useAppState();
  const { target, task, lastLoad } = state;
  const loading = task?.kind === 'github' || task?.kind === 'zip';
  const busy = Boolean(task) || Boolean(state.dbError);
  const lastBundle = lastLoad?.bundleId ? state.sources.find((source) => source.id === lastLoad.bundleId) : undefined;
  const sameCommit =
    lastBundle && lastBundle.commit
      ? state.sources.filter((source) => source.id !== lastBundle.id && source.commit === lastBundle.commit)
      : [];

  return (
    <>
      <ScreenHeader
        title="라이브러리 불러오기"
        description="라이브러리 파일을 이 브라우저로 가져옵니다. 고치기 전에 최신 main을 불러오세요."
      />
      <div className="grid gap-4">
        {!state.online ? (
          <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-50">
            <span aria-hidden="true">▲ </span>인터넷에 연결되어 있지 않습니다. GitHub에서는 불러올 수 없고, 저장소 zip은 그대로 열 수 있습니다.
          </p>
        ) : null}

        {loading && task ? <ProgressPanel task={task} onCancel={() => appStore.cancelTask()} /> : null}

        {lastLoad && !loading ? (
          <section
            aria-labelledby="last-load-title"
            data-testid="load-result"
            className={`card ${lastLoad.ok ? 'border-emerald-300 dark:border-emerald-700' : 'border-red-400 dark:border-red-700'}`}
          >
            <h2 id="last-load-title" className="text-lg font-semibold">
              최근 결과: {lastLoad.via === 'github' ? 'GitHub' : '저장소 zip'}{' '}
              {lastLoad.ok ? <StatusChip tone="ok">불러옴</StatusChip> : <StatusChip tone="error">불러오지 못함</StatusChip>}
            </h2>
            <p className="mt-2 text-sm">{lastLoad.title}</p>
            <DetailList items={lastLoad.details} />
            {lastBundle ? (
              <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                <a className="btn btn-secondary" href={href('/db')}>
                  데이터베이스 편집기 열기
                </a>
                <a className="btn btn-secondary" href={href('/roadmap')}>
                  로드맵 편집기 열기
                </a>
                <a className="btn-link" href={href(`/source/${lastBundle.id}`)}>
                  원본 묶음 보기
                </a>
                {sameCommit.map((other) => (
                  <span key={other.id} data-testid="same-commit-compare">
                    같은 커밋을 {other.via === 'github' ? 'GitHub에서' : 'zip으로'} 불러온 묶음과{' '}
                    {other.fingerprint === lastBundle.fingerprint ? (
                      <StatusChip tone="ok">지문이 같습니다</StatusChip>
                    ) : (
                      <StatusChip tone="error">지문이 다릅니다</StatusChip>
                    )}
                  </span>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        <Card title="GitHub에서 불러오기">
          <p className="text-sm">
            <code>
              {target.owner}/{target.name}
            </code>
            의 <code>{target.ref}</code> 브랜치에서 파일을 받고, 하나씩 해시를 대조합니다. 로그인은 필요 없습니다.
          </p>
          <div className="mt-4">
            <button type="button" className="btn btn-primary" disabled={busy || !state.online} onClick={() => void appStore.loadFromGitHub()}>
              GitHub에서 불러오기
            </button>
          </div>
          <TargetForm key={`${target.owner}/${target.name}@${target.ref}`} target={target} disabled={busy} />
        </Card>

        <Card title="저장소 zip 열기">
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm">
            <li>
              GitHub의 라이브러리 저장소 화면에서 초록색 <strong>Code</strong> 단추를 누릅니다.
            </li>
            <li>
              <strong>Download ZIP</strong>으로 받은 파일을 풀지 말고 그대로 아래에 끌어 놓거나 고릅니다.
            </li>
            <li>zip에 GitHub가 적어 둔 커밋이 기준 커밋이 됩니다. 인터넷이 없어도 열 수 있습니다.</li>
          </ol>
          <FileDrop
            testId="repo-zip-drop"
            label="저장소 zip 고르기"
            hint="파일은 이 브라우저 안에서만 읽습니다. 500개·200MB를 넘거나 안전하지 않은 경로가 있는 zip은 받지 않습니다."
            accept=".zip,application/zip"
            disabled={busy}
            onFile={(file) => void appStore.loadFromZip(file)}
          />
        </Card>
      </div>
    </>
  );
}
