import { useState } from 'react';
import { EDITOR_VERSION } from '../app/build-info.ts';
import { deleteUnusedImage, exportEditBundle, findPullRequest, importCheckReport, mergedAfterExport, rebaseWithMerge, saveChangelogLines, useBundlePlan, usePullRequestStatus, type EditPlan } from '../app/edit-actions.ts';
import { ProgressPanel } from '../components/ProgressPanel.tsx';
import { formatDateTime, shortSha } from '../app/format.ts';
import { href } from '../app/router.ts';
import { appStore, useActiveSource, useAppState, type AppState } from '../app/store.ts';
import { BundleCreateForm } from '../components/BundleCreateForm.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { FormDialog } from '../components/FormDialog.tsx';
import { FileDrop } from '../components/FileDrop.tsx';
import { MoreMenu } from '../components/MoreMenu.tsx';
import { Fold } from '../editors/shared/Fold.tsx';
import { Card, CopyButton, DetailList, ExternalLink, FoldCard, ScreenHeader, StatusChip, type Tone } from '../components/ui.tsx';
import type { FileChange } from '../core/bundle/manifest.ts';
import { readChangeBundle, type ReadChangeBundle } from '../core/bundle/read.ts';
import { fileIdOf } from '../core/convert/context.ts';
import type { BundlePlan } from '../core/edit/export.ts';
import { rebaseConflicts } from '../core/edit/store.ts';
import type { EditBundle } from '../core/edit/types.ts';
import { describeError } from '../core/errors.ts';
import type { PullRequestInfo } from '../core/source/github.ts';
import { formatRepo } from '../core/source/types.ts';
import { tidyInput } from '../editors/shared/tidy-input.ts';

// 편집 묶음 화면(데이터베이스 편집기 정책 12.1, 12.9~12.11).
// 묶음 목록과 만들기, 바뀐 페이지와 내보내기 전 검사, 반영 zip·검토용 zip 내보내기, 기준 옮기기(12.3),
// Pull Request 찾기와 저장소 검사 보고서 넣기, 반영 zip 확인과 편집 묶음으로 다시 가져오기.

const ACTION_LABEL: Record<FileChange['action'], string> = { add: '추가', modify: '수정', delete: '삭제', rename: '이름 바꿈' };
const LEVEL: Record<'error' | 'warning' | 'notice', { tone: 'error' | 'warn' | 'info'; label: string }> = {
  error: { tone: 'error', label: '오류' },
  warning: { tone: 'warn', label: '경고' },
  notice: { tone: 'info', label: '알림' },
};
const STATUS: Record<EditBundle['status'], { tone: Tone; label: string }> = {
  editing: { tone: 'info', label: '편집 중' },
  exported: { tone: 'warn', label: '내보냄 · 합치기 기다림' },
  merged: { tone: 'ok', label: '합쳐짐' },
};
const PR_STATE: Record<PullRequestInfo['state'], string> = { open: '열림', closed: '닫힘(합치지 않음)', merged: '합쳐짐' };
const MAX_DIFF_LINES = 2000;

type Result = { readonly fileName: string } & ({ readonly ok: true; readonly bundle: ReadChangeBundle } | { readonly ok: false; readonly title: string; readonly details: readonly string[] });

function TextBlock({ label, text }: { label: string; text: string }) {
  return (
    <pre tabIndex={0} role="region" aria-label={label} className="bundle-pre">
      {text}
    </pre>
  );
}

// ---------- 편집 묶음 ----------

function BundleList({ state, selectedId, onSelect }: { state: AppState; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <ul className="grid gap-2" data-testid="bundle-list">
      {state.bundles.map((bundle) => {
        const drafts = state.drafts.filter((draft) => draft.bundleId === bundle.id).length;
        return (
          <li key={bundle.id}>
            <button type="button" className="row-button" aria-pressed={bundle.id === selectedId} onClick={() => onSelect(bundle.id)}>
              <span className="font-medium">{bundle.name}</span>
              <StatusChip tone={STATUS[bundle.status].tone}>{STATUS[bundle.status].label}</StatusChip>
              {bundle.id === state.activeBundleId ? <StatusChip tone="plain">지금 묶음</StatusChip> : null}
              <span className="muted text-sm">
                초안 {drafts}개 · {formatDateTime(bundle.updatedAt)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** 표의 상태 글자(정책 12.1 "정규화만 있는 변경 표시", 12.4 페이지 작업, 7.3 이미지) */
function rowState(page: BundlePlan['pages'][number]): string {
  if (page.conflict) return '기준과 충돌';
  if (page.unchanged) return '저장소와 같음(담지 않음)';
  if (page.kind === 'asset') return page.action === 'add' ? '새 이미지' : page.action === 'delete' ? '이미지 지우기' : page.action === 'rename' ? '이미지 옮기기' : '이미지 바꿈';
  if (page.kind === 'delete') return '지우기';
  if (page.action === 'rename') return 'id 바꾸기·옮기기';
  if (page.kind === 'text') return page.action === 'add' ? '새 파일' : '파일 수정';
  if (page.normalizedOnly) return '정규화만';
  return page.action === 'add' ? '새 페이지' : '수정';
}

function PageTable({ bundle, plan, editable }: { bundle: EditBundle; plan: EditPlan; editable: boolean }) {
  const [discard, setDiscard] = useState<BundlePlan['pages'][number] | null>(null);
  if (plan.pages.length === 0) {
    return (
      <p className="muted text-sm">
        이 묶음에는 아직 고친 페이지가 없습니다.{' '}
        <a className="btn-link" href={href('/db')}>
          데이터베이스 편집기
        </a>
        에서 페이지를 열고 편집(Mod+E)하세요.
      </p>
    );
  }
  return (
    <>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="바뀐 페이지 표">
        <table className="data-table" data-testid="bundle-pages">
          <caption className="sr-only">편집 묶음 "{bundle.name}"의 바뀐 페이지</caption>
          <thead>
            <tr>
              <th scope="col">페이지</th>
              <th scope="col">상태</th>
              <th scope="col">검사</th>
              <th scope="col">할 일</th>
            </tr>
          </thead>
          <tbody>
            {plan.pages.map((page) => {
              const count = { error: 0, warning: 0, notice: 0 };
              for (const item of page.diagnostics) count[item.level]++;
              // 로드맵·레시피·어휘·방법의 규칙도 그 파일의 줄에 셉니다. 알림은 검사 결과에서만 보입니다.
              for (const issue of plan.roadmap?.issues ?? []) if (issue.file === page.path && issue.level !== 'notice') count[issue.level]++;
              const openable = page.kind === 'page' && /\.mdx?$/.test(page.path);
              return (
                <tr key={page.path}>
                  <td className="break-all">
                    <code>{page.path}</code>
                    {page.from ? (
                      <span className="muted block text-xs">
                        ← <code>{page.from}</code>
                      </span>
                    ) : null}
                  </td>
                  <td>{rowState(page)}</td>
                  <td>
                    {count.error + count.warning + count.notice === 0 ? (
                      <span className="muted">문제 없음</span>
                    ) : (
                      [count.error ? `차단 ${count.error}` : '', count.warning ? `경고 ${count.warning}` : '', count.notice ? `알림 ${count.notice}` : ''].filter(Boolean).join(' · ')
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    {openable ? (
                      <a className="btn-link mr-3" href={href(`/db?open=${encodeURIComponent(fileIdOf(page.path))}${editable ? '&edit=1' : ''}`)}>
                        {editable ? '편집기에서 고치기' : '편집기에서 보기'}
                      </a>
                    ) : null}
                    {editable ? (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDiscard(page)}>
                        {page.kind === 'asset' ? '이미지 초안 버리기' : '초안 버리기'}
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {plan.checks.items.length > 0 ? (
        <details className="mt-3" open={plan.checks.errors > 0}>
          <summary className="cursor-pointer text-sm font-medium">
            검사 결과 보기(차단 {plan.checks.errors} · 경고 {plan.checks.warnings} · 알림 {plan.checks.notices})
          </summary>
          <ul className="mt-2 space-y-1 text-sm" data-testid="bundle-plan-checks">
            {plan.checks.items.map((item, index) => (
              <li key={index} className="flex flex-wrap items-baseline gap-2">
                <StatusChip tone={LEVEL[item.level].tone}>{item.level === 'error' ? '차단' : LEVEL[item.level].label}</StatusChip>
                {item.rule ? <code>{item.rule}</code> : null}
                <code className="break-all">
                  {item.path}
                  {item.line ? `:${item.line}` : ''}
                </code>
                <span>{item.message}</span>
                {item.rule === 'A-16' && item.path && editable ? (
                  <button type="button" className="btn btn-secondary btn-sm" data-testid="delete-unused-image" onClick={() => void deleteUnusedImage(bundle, item.path!)}>
                    같은 묶음에서 지우기
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <ConfirmDialog
        open={discard !== null}
        title={discard?.kind === 'asset' ? '이 이미지 초안을 버릴까요?' : '이 초안을 버릴까요?'}
        confirmLabel="초안 버리기"
        onConfirm={() => {
          const target = discard;
          setDiscard(null);
          if (!target) return;
          // 옮기기는 옛 경로의 지우기와 짝이라 함께 버립니다.
          const paths = [target.path, ...(target.from ? [target.from] : [])];
          void (async () => {
            for (const path of paths) {
              if (target.kind === 'asset') await appStore.discardAsset(bundle.id, path);
              else await appStore.discardDraft(bundle.id, path);
            }
            appStore.toast('info', `초안을 버렸습니다: ${paths.join(', ')}`);
          })();
        }}
        onCancel={() => setDiscard(null)}
      >
        <p>
          <code>{discard?.path}</code>
          {discard?.from ? (
            <>
              와 옛 경로 <code>{discard.from}</code>의 지우기
            </>
          ) : null}
          를 이 묶음에서 뺍니다. 되돌릴 수 없습니다.{discard?.action === 'rename' ? ' 다른 페이지의 링크를 함께 고친 초안은 따로 버리세요.' : ''}
        </p>
      </ConfirmDialog>
    </>
  );
}

function RebaseCard({ bundle, state }: { bundle: EditBundle; state: AppState }) {
  const [confirm, setConfirm] = useState(false);
  const base = state.sources.find((source) => source.id === bundle.sourceId) ?? null;
  const newer = state.sources.find(
    (source) => formatRepo(source.repo) === bundle.repo && source.id !== bundle.sourceId && source.commit !== bundle.baseCommit && (!base || source.loadedAt > base.loadedAt),
  );
  if (!newer || bundle.status === 'merged') return null;
  const drafts = state.drafts.filter((draft) => draft.bundleId === bundle.id);
  const assets = state.assets.filter((asset) => asset.bundleId === bundle.id);
  const conflicts = rebaseConflicts(drafts, newer, assets);
  return (
    <Card title="기준 옮기기">
      <p className="text-sm" data-testid="bundle-rebase">
        이 묶음은 <code>{shortSha(bundle.baseCommit)}</code>를 기준으로 합니다. 더 새로 불러온 기준 <code>{shortSha(newer.commit)}</code>({formatDateTime(newer.loadedAt)})이 있습니다.{' '}
        {conflicts.length === 0
          ? '이 묶음의 파일은 그사이 바뀌지 않아 그대로 옮길 수 있습니다.'
          : `그사이 이 묶음의 파일 ${conflicts.length}개가 main에서 바뀌었습니다. 옮길 때 3-way로 합칩니다: 겹치지 않으면 저절로 합치고, 겹치는 곳에는 충돌 표시를 넣습니다.`}
      </p>
      <DetailList items={conflicts} />
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary" onClick={() => (conflicts.length ? setConfirm(true) : void appStore.rebaseEditBundle(bundle.id, newer.id))}>
          새 기준으로 옮기기
        </button>
      </div>
      <ConfirmDialog
        open={confirm}
        title="바뀐 파일을 합치며 기준을 옮길까요?"
        confirmLabel="합치며 옮기기"
        tone="primary"
        onConfirm={() => {
          setConfirm(false);
          void rebaseWithMerge(bundle.id, newer.id);
        }}
        onCancel={() => setConfirm(false)}
      >
        <p>
          main에서 바뀐 파일 {conflicts.length}개를 내 초안과 합칩니다. 기준은 초안을 시작할 때의 글, 상대는 새 main의 글입니다. 같은 곳을 서로 다르게 고쳤으면 그 자리에 충돌 표시(<code>&lt;&lt;&lt;&lt;&lt;&lt;&lt; 내 초안</code> … <code>&gt;&gt;&gt;&gt;&gt;&gt;&gt; 새 main</code>)를 넣고, 편집에서 남길 글을 골라 표시를 지울 때까지 반영 zip을 만들 수 없습니다.
        </p>
      </ConfirmDialog>
    </Card>
  );
}

function ExportCard({ bundle, state, plan }: { bundle: EditBundle; state: AppState; plan: EditPlan | null }) {
  const base = state.sources.find((source) => source.id === bundle.sourceId) ?? null;
  const busy = state.task !== null;
  const common =
    !base
        ? '이 묶음의 기준 원본 묶음이 이 브라우저에 없습니다. 기준 커밋을 다시 불러오세요.'
        : !plan
          ? '내보내기 전 검사를 하는 중입니다.'
          : plan.files.length === 0
            ? '바뀐 파일이 없습니다. 페이지를 고친 뒤 내보내세요.'
            : busy
              ? `${state.task!.label} 중입니다.`
              : null;
  const applicableReason =
    common ?? (plan && plan.checks.errors > 0 ? `차단 ${plan.checks.errors}개를 고쳐야 반영 zip을 만들 수 있습니다. 검토용 zip은 받을 수 있습니다.` : !base?.commit ? '기준 커밋을 모르는 묶음(커밋 없는 zip)이라 반영 zip을 만들 수 없습니다.' : null);
  return (
    <Card title="내보내기">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={applicableReason ? true : undefined}
          aria-describedby="export-reason"
          data-testid="export-applicable"
          onClick={() => (applicableReason ? appStore.toast('info', `반영 zip 내려받기: ${applicableReason}`) : void exportEditBundle(bundle.id, true))}
        >
          반영 zip 내려받기
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          aria-disabled={common ? true : undefined}
          data-testid="export-review"
          onClick={() => (common ? appStore.toast('info', `검토용 zip 내려받기: ${common}`) : void exportEditBundle(bundle.id, false))}
        >
          검토용 zip 내려받기
        </button>
      </div>
      <p id="export-reason" className="muted mt-2 text-sm" data-testid="export-reason">
        {applicableReason ?? `바뀐 파일 ${plan?.files.length ?? 0}개를 담습니다.`}
      </p>
      <p className="muted mt-1 text-xs">반영 zip 하나가 Pull Request 하나가 됩니다. 검토용 zip은 차단이 있어도 받지만 적용할 수 없습니다.</p>
      {state.task?.kind === 'bundle-export' ? (
        <div className="mt-3" data-testid="export-progress">
          <ProgressPanel task={state.task} onCancel={() => appStore.cancelTask()} />
        </div>
      ) : null}
      {plan?.roadmap ? <RoadmapExportSection bundle={bundle} plan={plan} editable={!busy} /> : null}
      {bundle.status === 'exported' ? (
        <div className="mt-3 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-700" data-testid="export-next">
          <p className="font-medium">다음 할 일</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li>
              새 Claude 세션에 반영 zip을 올리고 프로젝트 문서 <code>plan/새-세션-시작-프롬프트.md</code>의 "반영 zip 적용 프롬프트"를 붙여 넣습니다. 또는 zip 안 README대로 GitHub 웹에서 올립니다.
            </li>
            <li>Pull Request의 검사가 끝나면 아래에서 Pull Request를 찾고, 검사 보고서(check-report)를 넣습니다.</li>
            <li>관리자가 합친 뒤 최신 main을 다시 불러오면 이 묶음이 "합쳐짐"이 됩니다.</li>
          </ol>
        </div>
      ) : null}
    </Card>
  );
}

/** CHANGELOG에 적힐 한 줄(11.2). 자동 초안을 다듬어 저장합니다. */
function ChangelogLine({ label, testId, value, suggested, editable, onSave }: { label: string; testId: string; value: string; suggested: string; editable: boolean; onSave: (line: string) => Promise<boolean> }) {
  const [line, setLine] = useState<string | null>(null);
  const shown = line ?? value;
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(shown).then((ok) => {
          if (!ok) return;
          setLine(null);
          appStore.toast('success', `${label}을 이 묶음에 저장했습니다.`);
        });
      }}
    >
      <label className="flex min-w-72 flex-1 flex-col gap-1">
        <span>{label}</span>
        <input className="input" value={shown} maxLength={400} disabled={!editable} onChange={(event) => setLine(event.target.value)} data-testid={testId} />
      </label>
      <button type="submit" className="btn btn-secondary" disabled={!editable || line === null}>
        한 줄 저장
      </button>
      <button type="button" className="btn btn-secondary" disabled={!editable} onClick={() => setLine(suggested)}>
        초안 다시 만들기
      </button>
    </form>
  );
}

/** 로드맵 묶음의 내보내기 화면(로드맵 편집기 정책안 21.1): 판 변경, CHANGELOG 한 줄, 바뀐 노드·엣지, 경고·알림, 화면이 바뀌는 작업 단계 페이지 */
function RoadmapExportSection({ bundle, plan, editable }: { bundle: EditBundle; plan: EditPlan; editable: boolean }) {
  const roadmap = plan.roadmap!;
  const bumped = roadmap.to !== roadmap.from;
  const pages = roadmap.issues.filter((issue) => issue.rule === 'H-7' && issue.target).map((issue) => issue.target!);
  return (
    <section className="mt-4 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-700" aria-labelledby="roadmap-export-title" data-testid="roadmap-export">
      <h3 id="roadmap-export-title" className="font-semibold">
        로드맵
      </h3>
      <p className="mt-1" data-testid="roadmap-version">
        판: <strong>v{roadmap.from}</strong>
        {bumped ? (
          <>
            {' '}
            → <strong>v{roadmap.to}</strong>(판을 올리는 변경이 있음)
          </>
        ) : (
          ' 그대로(판을 올리는 변경이 없음)'
        )}
      </p>
      {bumped ? (
        <ChangelogLine
          label="CHANGELOG 한 줄"
          testId="changelog-line"
          value={roadmap.changelog ?? roadmap.suggestedChangelog}
          suggested={roadmap.suggestedChangelog}
          editable={editable}
          onSave={(line) => saveChangelogLines(bundle, roadmap.to, { roadmap: line, extension: roadmap.extensionChangelog })}
        />
      ) : null}
      {roadmap.extensionChangelog ? (
        <ChangelogLine
          label="CHANGELOG의 어휘·레시피 한 줄"
          testId="changelog-extension-line"
          value={roadmap.extensionChangelog}
          suggested={roadmap.suggestedExtensionChangelog}
          editable={editable}
          onSave={(line) => saveChangelogLines(bundle, roadmap.to, { roadmap: bumped ? roadmap.changelog : null, extension: line })}
        />
      ) : null}
      {roadmap.changes.length > 0 ? (
        <details className="mt-2">
          <summary>바뀐 노드·엣지 {roadmap.changes.length}개</summary>
          <ul className="mt-1 list-disc pl-5">
            {roadmap.changes.map((change) => (
              <li key={`${change.target}:${change.id}`}>
                <code>{change.id}</code> {change.kind} · {({ add: '추가', remove: '삭제', update: '수정', move: '배치', layout: '손잡이' } as const)[change.action]}
                {change.fields.length ? ` (${change.fields.join(', ')})` : ''}
                {change.bumps ? ' · 판 +1' : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {roadmap.reordered.length > 0 ? <p className="mt-2">작업 순서를 바꾼 단계: {roadmap.reordered.join(', ')}(작업 단계 페이지의 order가 같은 묶음에 들어감)</p> : null}
      {pages.length > 0 ? (
        <p className="mt-2" data-testid="roadmap-affected">
          화면("선행 조건"·"다음 단계")이 바뀌는 작업 단계 페이지(H-7): {pages.map((id) => <code key={id} className="mr-1">{id}</code>)}
        </p>
      ) : null}
    </section>
  );
}

/** Pull Request가 합쳐졌는데 main이 그 뒤로 더 바뀌어 저절로 닫히지 않은 묶음 */
function MergedNotice({ bundle, pr }: { bundle: EditBundle; pr: PullRequestInfo }) {
  return (
    <Card title={`Pull Request #${pr.number}는 합쳐졌습니다`}>
      <p className="text-sm" data-testid="bundle-pr-merged">
        이 묶음에서 내보낸 내용은 이미 라이브러리에 들어갔습니다. 닫으면 상태가 "합쳐짐"이 되고, 이 브라우저에 남은 초안만 정리됩니다. 라이브러리는 바뀌지 않습니다.
      </p>
      <button type="button" className="btn btn-primary mt-3" onClick={() => void appStore.closeMergedBundle(bundle.id)}>
        합쳐짐으로 닫기
      </button>
    </Card>
  );
}

/** 합쳐진 묶음이 바꾼 파일 */
function MergedFiles({ bundle }: { bundle: EditBundle }) {
  const files = bundle.exported ?? [];
  return (
    <Card title="반영한 파일">
      <p className="text-sm">이 묶음의 파일 {files.length}개는 라이브러리에 들어갔습니다. 더 고치려면 최신 main을 불러와 새 편집 묶음을 만드세요.</p>
      <details className="mt-2 text-sm">
        <summary>파일 {files.length}개 보기</summary>
        <ul className="mt-1 list-disc pl-5">
          {files.map((file) => (
            <li key={file.path} className="break-all">
              <code>{file.path}</code>
              {file.deleted ? ' (지움)' : ''}
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}

function ReviewCard({ bundle, state, pr, onFound }: { bundle: EditBundle; state: AppState; pr: PullRequestInfo | null; onFound: (pr: PullRequestInfo | null) => void }) {
  const [prInput, setPrInput] = useState('');
  const report = bundle.report?.data ?? null;
  const busy = state.task !== null;
  if (!bundle.branch && !bundle.prNumber && !report) return null;
  const prUrl = bundle.prNumber ? `https://github.com/${bundle.repo}/pull/${bundle.prNumber}` : null;
  return (
    <Card title="Pull Request와 저장소 검사">
      <dl className="kv">
        <dt>브랜치</dt>
        <dd>
          {bundle.branch ? (
            <>
              <code>{bundle.branch}</code> <CopyButton text={bundle.branch} label="브랜치 복사" />
            </>
          ) : (
            '아직 내보내지 않음'
          )}
        </dd>
        <dt>Pull Request</dt>
        <dd>
          {prUrl ? <ExternalLink href={prUrl}>#{bundle.prNumber} 열기</ExternalLink> : '아직 모름'}
          {pr ? <span className="muted ml-2">({PR_STATE[pr.state]})</span> : null}
        </dd>
        <dt>저장소 검사</dt>
        <dd data-testid="bundle-report">
          {report ? (
            <>
              {report.ok ? <StatusChip tone="ok">통과</StatusChip> : <StatusChip tone="error">오류 {report.errors.length}개</StatusChip>} 경고 {report.warnings.length}개 · 넣은 때 {formatDateTime(bundle.report!.importedAt)}
              {report.commit ? (
                <span className="muted block text-xs">
                  검사한 커밋 <code>{shortSha(report.commit)}</code>
                </span>
              ) : null}
            </>
          ) : (
            '아직 넣지 않음'
          )}
        </dd>
      </dl>
      {report && report.errors.length > 0 ? (
        <ul className="mt-2 space-y-1 text-sm">
          {report.errors.slice(0, 50).map((item, index) => (
            <li key={index}>
              <code className="break-all">
                {item.file}
                {item.line ? `:${item.line}` : ''}
              </code>{' '}
              {item.message}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        {bundle.branch ? (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void findPullRequest(bundle).then(onFound)}>
            브랜치로 Pull Request 찾기
          </button>
        ) : null}
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = Number.parseInt(prInput, 10);
            if (Number.isInteger(value) && value > 0) void appStore.updateEditBundle(bundle.id, { prNumber: value }).then(() => setPrInput(''));
            else appStore.toast('info', 'Pull Request 번호는 1보다 큰 정수로 적습니다.');
          }}
        >
          <label className="grid gap-1 text-sm">
            번호로 적기
            <input className="input w-28" inputMode="numeric" value={prInput} onChange={(event) => setPrInput(tidyInput(event.target, (text) => text.replace(/\D/g, '')))} />
          </label>
          <button type="submit" className="btn btn-secondary">
            적기
          </button>
        </form>
      </div>
      <div className="mt-4">
        <FileDrop
          testId="report-drop"
          label="검사 보고서 고르기"
          hint="Pull Request 검사의 check-report 산출물(zip)이나 check-report.json입니다."
          accept=".json,.zip,application/json,application/zip"
          disabled={busy}
          onFile={(file) => void importCheckReport(bundle.id, file)}
        />
      </div>
    </Card>
  );
}

function BundleDetail({ bundle, state }: { bundle: EditBundle; state: AppState }) {
  const planState = useBundlePlan(bundle);
  const [asked, setAsked] = useState<PullRequestInfo | null>(null);
  const found = usePullRequestStatus(bundle);
  const pr = asked ?? found;
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(bundle.name);
  const plan = planState?.status === 'ready' ? planState.plan : null;
  const editable = bundle.status !== 'merged';
  const current = bundle.id === state.activeBundleId;
  return (
    <>
      <Card
        title={`편집 묶음: ${bundle.name}`}
        actions={
          <>
            {!current && editable ? (
              <button type="button" className="btn btn-secondary" onClick={() => void appStore.selectBundle(bundle.id)}>
                지금 묶음으로
              </button>
            ) : null}
            <MoreMenu testId="bundle-more">
              {editable ? (
                <button
                  type="button"
                  onClick={() => {
                    setName(bundle.name);
                    setRenaming(true);
                  }}
                >
                  이름 바꾸기
                </button>
              ) : null}
              <button type="button" className="text-red-800 dark:text-red-200" onClick={() => setConfirmDiscard(true)}>
                묶음 버리기…
              </button>
            </MoreMenu>
          </>
        }
      >
        <div data-testid="bundle-detail" className="space-y-3">
          <p className="flex flex-wrap items-center gap-2">
            <StatusChip tone={STATUS[bundle.status].tone}>{STATUS[bundle.status].label}</StatusChip>
            {current ? <StatusChip tone="plain">지금 묶음</StatusChip> : null}
            <span className="muted text-sm">
              기준 <code>{shortSha(bundle.baseCommit)}</code> · {bundle.exportedAt ? `내보낸 때 ${formatDateTime(bundle.exportedAt)}` : `바뀐 때 ${formatDateTime(bundle.updatedAt)}`}
            </span>
          </p>
          {bundle.status !== 'merged' && state.latestMain && state.latestMain.repo === bundle.repo && bundle.baseCommit && state.latestMain.commit !== bundle.baseCommit ? (
            <p className="text-sm">
              <StatusChip tone="warn">새 {state.latestMain.ref} 있음</StatusChip> 최신은 <code>{shortSha(state.latestMain.commit)}</code>입니다({formatDateTime(state.latestMain.checkedAt)} 확인).
            </p>
          ) : null}
          <Fold id="bundle-details" title="자세한 정보" className="fold">
            <dl className="kv">
              <dt>영문 요약</dt>
              <dd>
                <code>{bundle.summary}</code>
              </dd>
              <dt>저장소</dt>
              <dd>
                <code>{bundle.repo}</code>
                {bundle.ref ? ` (${bundle.ref})` : ''}
              </dd>
              <dt>만든 때</dt>
              <dd>{formatDateTime(bundle.createdAt)}</dd>
              <dt>바뀐 때</dt>
              <dd>{formatDateTime(bundle.updatedAt)}</dd>
            </dl>
          </Fold>
          {editable && renaming ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!name.trim()) return;
                  void appStore.updateEditBundle(bundle.id, { name: name.trim() }).then((ok) => ok && setRenaming(false));
                }}
              >
                <label className="grid gap-1 text-sm">
                  새 이름
                  <input className="input w-72" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
                </label>
                <button type="submit" className="btn btn-secondary">
                  이름 바꾸기
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setRenaming(false)}>
                  취소
                </button>
              </form>
          ) : null}
          {bundle.status === 'exported' ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-secondary" disabled={state.task !== null} onClick={() => void appStore.checkLatestMain()}>
                최신 main 확인
              </button>
              <button type="button" className="btn btn-secondary" disabled={state.task !== null} onClick={() => void appStore.loadFromGitHub(state.target)}>
                main 다시 불러와 합쳐짐 확인
              </button>
            </div>
          ) : null}
        </div>
      </Card>
      {pr && mergedAfterExport(bundle, pr) ? <MergedNotice bundle={bundle} pr={pr} /> : null}
      {editable ? (
        <Card title="바뀐 페이지">
          {planState?.status === 'error' ? <p className="text-sm text-red-800 dark:text-red-200">{planState.message}</p> : null}
          {planState?.status === 'loading' ? <p className="muted text-sm">내보내기 전 검사를 하는 중…</p> : null}
          {plan ? <PageTable bundle={bundle} plan={plan} editable={editable} /> : null}
        </Card>
      ) : (
        <MergedFiles bundle={bundle} />
      )}
      {editable ? <RebaseCard bundle={bundle} state={state} /> : null}
      {editable ? <ExportCard bundle={bundle} state={state} plan={plan} /> : null}
      <ReviewCard key={bundle.id} bundle={bundle} state={state} pr={pr} onFound={setAsked} />
      <FormDialog
        open={confirmDiscard}
        title={`편집 묶음("${bundle.name}")을 버릴까요?`}
        confirmLabel="묶음과 초안 버리기"
        tone="danger"
        testId="discard-bundle"
        extra={
          editable && state.drafts.some((draft) => draft.bundleId === bundle.id) ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setConfirmDiscard(false);
                // 초안 남기기(로드맵 편집기 정책안 16.5): 검토용 zip에 편집 원문이 들어 있어 나중에 다시 가져올 수 있습니다.
                void exportEditBundle(bundle.id, false).then((ok) => (ok ? appStore.discardBundle(bundle.id) : undefined));
              }}
            >
              초안 남기기(검토용 zip 받고 버리기)
            </button>
          ) : undefined
        }
        onConfirm={() => {
          setConfirmDiscard(false);
          void appStore.discardBundle(bundle.id);
        }}
        onCancel={() => setConfirmDiscard(false)}
      >
        <p>
          이 묶음의 초안 {state.drafts.filter((draft) => draft.bundleId === bundle.id).length}개와 이미지 초안 {state.assets.filter((asset) => asset.bundleId === bundle.id).length}개를 지웁니다. 이미 내보낸 반영 zip과
          열린 Pull Request는 그대로 남습니다.
        </p>
        <p className="muted text-xs">"초안 남기기"는 검토용 zip(편집 원문 포함)을 내려받은 뒤 버립니다. 그 zip은 "편집 묶음으로 다시 가져오기"로 되살릴 수 있습니다.</p>
      </FormDialog>
    </>
  );
}

// ---------- 반영 zip 확인과 다시 가져오기 ----------

function BundleView({ bundle }: { bundle: ReadChangeBundle }) {
  const active = useActiveSource();
  const { manifest } = bundle;
  const diffLines = (bundle.diff ?? '').split('\n');
  const removals = manifest.files.filter((file) => file.action === 'delete' || file.action === 'rename');
  const written = manifest.files.filter((file) => file.action !== 'delete').length;
  return (
    <>
      <Card title="요약" headingLevel={3}>
        <div data-testid="bundle-summary" className="space-y-3">
          <p className="flex flex-wrap items-center gap-2">
            <strong className="text-lg">{manifest.bundle.name}</strong>
            {manifest.applicable ? <StatusChip tone="ok">적용할 수 있음</StatusChip> : <StatusChip tone="warn">검토용 zip(적용할 수 없음)</StatusChip>}
          </p>
          <dl className="kv">
            <dt>저장소</dt>
            <dd>
              <code>{manifest.base.repo}</code>
            </dd>
            <dt>기준 커밋</dt>
            <dd>
              <code>{shortSha(manifest.base.commit)}</code>
              {manifest.base.ref ? ` (${manifest.base.ref})` : ''}, 불러온 때 {formatDateTime(manifest.base.loadedAt)}
              {active && active.commit !== manifest.base.commit ? (
                <span className="muted block text-sm" data-testid="bundle-base-differs">
                  지금 불러온 기준(<code>{shortSha(active.commit)}</code>)과 다릅니다. 적용할 때 그사이 main에서 묶음의 파일이 바뀌었는지 확인합니다.
                </span>
              ) : null}
            </dd>
            <dt>브랜치</dt>
            <dd>
              <code>{manifest.branch}</code>
            </dd>
            <dt>라벨</dt>
            <dd>
              {manifest.labels.length
                ? manifest.labels.map((label) => (
                    <code key={label} className="mr-1">
                      {label}
                    </code>
                  ))
                : '없음'}
            </dd>
            {manifest.roadmap ? (
              <>
                <dt>로드맵 판</dt>
                <dd>
                  v{manifest.roadmap.from} → v{manifest.roadmap.to}
                  {manifest.roadmap.changelog ? `: ${manifest.roadmap.changelog}` : ''}
                </dd>
              </>
            ) : null}
            <dt>편집기 판</dt>
            <dd>
              <code>v{manifest.editor.version}</code>
              {manifest.editor.converter ? `, 변환기 v${manifest.editor.converter}` : ''}
              {manifest.editor.roadmapEditor ? `, 로드맵 편집기 v${manifest.editor.roadmapEditor}` : ''}
              {manifest.editor.version !== EDITOR_VERSION ? (
                <span className="muted block text-sm" data-testid="bundle-version-differs">
                  이 편집기(<code>v{EDITOR_VERSION}</code>)와 다른 판이 만든 zip입니다. 다시 내보낼 때는 지금 판으로 다시 검사합니다(로드맵 편집기 정책안 22.1).
                </span>
              ) : null}
            </dd>
            <dt>만든 때</dt>
            <dd>{formatDateTime(manifest.createdAt)}</dd>
            <dt>검사</dt>
            <dd>
              오류 {manifest.checks.errors}개, 경고 {manifest.checks.warnings}개, 알림 {manifest.checks.notices}개
            </dd>
          </dl>
          <p className="text-sm">
            zip 형식, 경로, manifest, 편집기 판, 들어 있는 파일 {written}개의 SHA-256을 확인했습니다.
            {bundle.originals.size > 0 ? ` 편집 원문 ${bundle.originals.size}개가 들어 있습니다.` : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-secondary" data-testid="bundle-restore" onClick={() => void appStore.restoreChangeZip(bundle)}>
              편집 묶음으로 다시 가져오기
            </button>
            <span className="muted text-sm">편집 원문이 든 페이지가 초안이 됩니다. 기준 커밋을 불러와 두어야 합니다.</span>
          </div>
        </div>
      </Card>

      <Card title={`바뀌는 파일 ${manifest.files.length}개`} headingLevel={3}>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="바뀌는 파일 표">
          <table className="data-table" data-testid="bundle-files">
            <caption className="sr-only">반영 zip이 바꾸는 파일</caption>
            <thead>
              <tr>
                <th scope="col">동작</th>
                <th scope="col">경로</th>
              </tr>
            </thead>
            <tbody>
              {manifest.files.map((file) => (
                <tr key={file.path}>
                  <td>{ACTION_LABEL[file.action]}</td>
                  <td className="break-all">
                    <code>{file.path}</code>
                    {file.action === 'rename' ? (
                      <span className="muted block text-xs">
                        옛 경로 <code>{file.from}</code>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {removals.length > 0 ? <p className="muted mt-2 text-sm">GitHub 웹으로 적용할 때는 지우기·옮기기를 브랜치에서 따로 합니다. 순서는 zip 안의 README에 있습니다.</p> : null}
      </Card>

      {manifest.checks.items.length > 0 ? (
        <Card title="검사 결과" headingLevel={3}>
          <ul className="space-y-1 text-sm" data-testid="bundle-checks">
            {manifest.checks.items.map((item, index) => (
              <li key={index} className="flex flex-wrap items-baseline gap-2">
                <StatusChip tone={LEVEL[item.level].tone}>{LEVEL[item.level].label}</StatusChip>
                {item.rule ? <code>{item.rule}</code> : null}
                {item.path ? (
                  <code className="break-all">
                    {item.path}
                    {item.line ? `:${item.line}` : ''}
                  </code>
                ) : null}
                <span>{item.message}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card title="커밋과 Pull Request" headingLevel={3} actions={<CopyButton text={manifest.commit} label="커밋 메시지 복사" />}>
        <p className="muted mb-2 text-sm">GitHub 웹으로 적용할 때 업로드 화면과 Pull Request 화면에 붙여 넣습니다.</p>
        <TextBlock label="커밋 메시지 내용" text={manifest.commit} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <h4 className="font-semibold">Pull Request 제목</h4>
          <CopyButton text={manifest.pullRequest.title} label="제목 복사" />
        </div>
        <p className="mt-1">{manifest.pullRequest.title}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <h4 className="font-semibold">Pull Request 본문</h4>
          <CopyButton text={manifest.pullRequest.body} label="본문 복사" />
        </div>
        <TextBlock label="Pull Request 본문 내용" text={manifest.pullRequest.body} />
      </Card>

      <Card title="기준 커밋과의 차이" headingLevel={3}>
        <details>
          <summary className="cursor-pointer">diff.patch 보기({diffLines.length}줄)</summary>
          {diffLines.length > MAX_DIFF_LINES ? <p className="muted mt-2 text-sm">앞 {MAX_DIFF_LINES}줄만 보입니다.</p> : null}
          <TextBlock label="diff.patch 내용" text={diffLines.slice(0, MAX_DIFF_LINES).join('\n')} />
        </details>
        {bundle.readme ? (
          <details className="mt-2">
            <summary className="cursor-pointer">README(적용 안내) 보기</summary>
            <TextBlock label="README 내용" text={bundle.readme} />
          </details>
        ) : null}
      </Card>
    </>
  );
}

function ZipCheck() {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  async function inspect(file: File) {
    setBusy(true);
    try {
      const bundle = await readChangeBundle(new Uint8Array(await file.arrayBuffer()), EDITOR_VERSION);
      setResult({ fileName: file.name, ok: true, bundle });
    } catch (error) {
      const { title, details } = describeError(error);
      setResult({ fileName: file.name, ok: false, title, details });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid gap-4" aria-label="반영 zip 확인과 다시 가져오기">
      <FoldCard id="bundle-zip" title="반영 zip 확인과 다시 가져오기">
        <p className="muted mb-3 text-sm">받은 반영 zip을 열어 형식과 파일 해시를 검사합니다. 편집 묶음으로 다시 가져올 수도 있습니다.</p>
        <FileDrop
          testId="bundle-drop"
          label="반영 zip 고르기"
          hint="이름이 content-…나 roadmap-…로 시작하는 zip입니다. 파일은 이 브라우저 안에서만 읽습니다."
          accept=".zip,application/zip"
          disabled={busy}
          onFile={(file) => void inspect(file)}
        />
      </FoldCard>
      <div aria-live="polite" className="grid gap-4">
        {result ? (
          <p className="text-sm">
            연 파일: <code className="break-all">{result.fileName}</code>
          </p>
        ) : null}
        {result && !result.ok ? (
          <section className="card" data-testid="bundle-error" aria-labelledby="bundle-error-title">
            <h3 id="bundle-error-title" className="mb-2 flex flex-wrap items-center gap-2 text-lg font-semibold">
              <StatusChip tone="error">열 수 없음</StatusChip>
              {result.title}
            </h3>
            <DetailList items={result.details} />
          </section>
        ) : null}
      </div>
      {result?.ok ? <BundleView bundle={result.bundle} /> : null}
    </section>
  );
}

export function BundleScreen() {
  const state = useAppState();
  const active = useActiveSource();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected =
    state.bundles.find((bundle) => bundle.id === selectedId) ??
    state.bundles.find((bundle) => bundle.id === state.activeBundleId) ??
    state.bundles.find((bundle) => bundle.status !== 'merged') ??
    null;
  const open = state.bundles.some((bundle) => bundle.status !== 'merged');
  return (
    <>
      <ScreenHeader
        title="편집 묶음"
        description="고친 것을 묶음으로 모아 반영 zip으로 내보냅니다. 묶음 하나가 Pull Request 하나입니다."
      />
      <div className="grid gap-4">
        {state.bundles.length > 1 ? (
          <Card title={`편집 묶음 ${state.bundles.length}개`}>
            <BundleList state={state} selectedId={selected?.id ?? null} onSelect={setSelectedId} />
          </Card>
        ) : null}
        {selected ? <BundleDetail key={selected.id} bundle={selected} state={state} /> : null}
        {/* 열린 묶음이 있으면 새로 만들기는 접어 둡니다. */}
        <FoldCard key={open ? 'more' : 'first'} id={open ? 'bundle-new-more' : 'bundle-new'} title="새 편집 묶음" defaultOpen={!open}>
          <p className="muted mb-3 text-sm">
            {active ? (
              <>
                지금 기준 <code>{shortSha(active.commit)}</code> 위에 만듭니다.
              </>
            ) : (
              '불러온 라이브러리가 없습니다.'
            )}{' '}
            한 페이지는 열린 편집 묶음 하나에만 들어갑니다.
          </p>
          <BundleCreateForm disabledReason={active ? null : '먼저 라이브러리를 불러오세요.'} onCreated={() => setSelectedId(null)} />
        </FoldCard>
        <ZipCheck />
      </div>
    </>
  );
}
