import { commitUrl, formatBytes, formatDateTime, formatRelative, rootCounts, totalSize, viaLabel } from '../app/format.ts';
import type { SourceBundle } from '../core/source/types.ts';
import { CopyButton, DetailList, ExternalLink, StatusChip } from './ui.tsx';

export function VerificationChip({ bundle }: { bundle: SourceBundle }) {
  const v = bundle.verification;
  if (v.method === 'git-tree' && v.matched === v.total) {
    return <StatusChip tone="ok">GitHub 트리와 해시 {v.matched}/{v.total} 일치</StatusChip>;
  }
  if (!bundle.commit) return <StatusChip tone="warn">기준 커밋을 몰라 대조할 수 없음</StatusChip>;
  return <StatusChip tone="info">아직 GitHub 트리와 대조하지 않음</StatusChip>;
}

/** 원본 묶음의 요약: 저장소, 기준 커밋, 불러온 방법과 시각, 파일 수, 해시 대조, 지문. */
export function SourceSummary({ bundle }: { bundle: SourceBundle }) {
  const url = commitUrl(bundle);
  return (
    <div className="space-y-3">
      <dl className="kv">
        <dt>저장소</dt>
        <dd>
          <code>
            {bundle.repo.owner}/{bundle.repo.name}
          </code>
          {bundle.ref ? (
            <>
              {' '}
              · 브랜치 <code>{bundle.ref}</code>
            </>
          ) : null}
        </dd>
        <dt>기준 커밋</dt>
        <dd className="flex flex-wrap items-center gap-2">
          {bundle.commit ? (
            <>
              <code data-testid="source-commit" className="break-all">
                {bundle.commit}
              </code>
              {url ? <ExternalLink href={url}>GitHub에서 보기</ExternalLink> : null}
            </>
          ) : (
            <StatusChip tone="warn">모름</StatusChip>
          )}
        </dd>
        <dt>불러온 방법</dt>
        <dd>
          {viaLabel(bundle.via)}
          {bundle.zip ? (
            <span className="muted">
              {' '}
              (<code>{bundle.zip.fileName}</code>)
            </span>
          ) : null}
        </dd>
        <dt>불러온 시각</dt>
        <dd>
          {formatDateTime(bundle.loadedAt)} <span className="muted">({formatRelative(bundle.loadedAt)})</span>
        </dd>
        <dt>파일</dt>
        <dd>
          <span data-testid="source-file-count">{bundle.files.length}</span>개, {formatBytes(totalSize(bundle))}
          <span className="muted">
            {' '}
            ({rootCounts(bundle)
              .map((item) => `${item.root} ${item.count}개`)
              .join(', ')})
          </span>
        </dd>
        <dt>해시 대조</dt>
        <dd data-testid="source-verification">
          <VerificationChip bundle={bundle} />
          {bundle.verification.checkedAt ? (
            <span className="muted"> {formatDateTime(bundle.verification.checkedAt)}</span>
          ) : null}
        </dd>
        <dt>묶음 지문</dt>
        <dd className="flex flex-wrap items-center gap-2">
          <code data-testid="source-fingerprint" data-fingerprint={bundle.fingerprint} title={bundle.fingerprint}>
            {bundle.fingerprint.slice(0, 16)}…
          </code>
          <CopyButton text={bundle.fingerprint} label="지문 복사" />
        </dd>
      </dl>
      {bundle.warnings.length > 0 ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-50">
          <p>
            <span aria-hidden="true">▲ </span>확인할 점
          </p>
          <DetailList items={bundle.warnings} />
        </div>
      ) : null}
    </div>
  );
}
