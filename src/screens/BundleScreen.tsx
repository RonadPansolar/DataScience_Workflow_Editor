import { useState } from 'react';
import { EDITOR_VERSION } from '../app/build-info.ts';
import { formatDateTime, shortSha } from '../app/format.ts';
import { useActiveSource } from '../app/store.ts';
import { FileDrop } from '../components/FileDrop.tsx';
import { Card, CopyButton, DetailList, ScreenHeader, StatusChip } from '../components/ui.tsx';
import type { FileChange } from '../core/bundle/manifest.ts';
import { readChangeBundle, type ReadChangeBundle } from '../core/bundle/read.ts';
import { describeError } from '../core/errors.ts';

// 반영 zip 확인(데이터베이스 편집기 정책 12.9 "다시 가져오기"의 검사, 12.11). 아무것도 저장하거나 바꾸지 않습니다.
// 편집 묶음으로 다시 여는 일은 편집 화면과 함께 더합니다(계획 7절 4단계).

const ACTION_LABEL: Record<FileChange['action'], string> = { add: '추가', modify: '수정', delete: '삭제', rename: '이름 바꿈' };
const LEVEL: Record<'error' | 'warning' | 'notice', { tone: 'error' | 'warn' | 'info'; label: string }> = {
  error: { tone: 'error', label: '오류' },
  warning: { tone: 'warn', label: '경고' },
  notice: { tone: 'info', label: '알림' },
};
const MAX_DIFF_LINES = 2000;

type Result = { readonly fileName: string } & ({ readonly ok: true; readonly bundle: ReadChangeBundle } | { readonly ok: false; readonly title: string; readonly details: readonly string[] });

function TextBlock({ label, text }: { label: string; text: string }) {
  return (
    <pre tabIndex={0} role="region" aria-label={label} className="bundle-pre">
      {text}
    </pre>
  );
}

function BundleView({ bundle }: { bundle: ReadChangeBundle }) {
  const active = useActiveSource();
  const { manifest } = bundle;
  const diffLines = (bundle.diff ?? '').split('\n');
  const removals = manifest.files.filter((file) => file.action === 'delete' || file.action === 'rename');
  const written = manifest.files.filter((file) => file.action !== 'delete').length;
  return (
    <>
      <Card title="요약">
        <div data-testid="bundle-summary" className="space-y-3">
          <p className="flex flex-wrap items-center gap-2">
            <strong className="text-lg">{manifest.bundle.name}</strong>
            {manifest.applicable ? (
              <StatusChip tone="ok">적용할 수 있음</StatusChip>
            ) : (
              <StatusChip tone="warn">검토용 zip(적용할 수 없음)</StatusChip>
            )}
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
                  지금 불러온 기준(<code>{shortSha(active.commit)}</code>)과 다릅니다. 적용할 때 그사이 main에서 묶음의 파일이 바뀌었는지 확인합니다(정책 12.3).
                </span>
              ) : null}
            </dd>
            <dt>브랜치</dt>
            <dd>
              <code>{manifest.branch}</code>
            </dd>
            <dt>라벨</dt>
            <dd>{manifest.labels.length ? manifest.labels.map((label) => <code key={label} className="mr-1">{label}</code>) : '없음'}</dd>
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
        </div>
      </Card>

      <Card title={`바뀌는 파일 ${manifest.files.length}개`}>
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
        {removals.length > 0 ? (
          <p className="muted mt-2 text-sm">GitHub 웹으로 적용할 때는 지우기·옮기기를 브랜치에서 따로 합니다. 순서는 zip 안의 README에 있습니다.</p>
        ) : null}
      </Card>

      {manifest.checks.items.length > 0 ? (
        <Card title="검사 결과">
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

      <Card title="커밋과 Pull Request" actions={<CopyButton text={manifest.commit} label="커밋 메시지 복사" />}>
        <p className="muted mb-2 text-sm">GitHub 웹으로 적용할 때 업로드 화면과 Pull Request 화면에 붙여 넣습니다(정책 12.10).</p>
        <TextBlock label="커밋 메시지 내용" text={manifest.commit} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">Pull Request 제목</h3>
          <CopyButton text={manifest.pullRequest.title} label="제목 복사" />
        </div>
        <p className="mt-1">{manifest.pullRequest.title}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">Pull Request 본문</h3>
          <CopyButton text={manifest.pullRequest.body} label="본문 복사" />
        </div>
        <TextBlock label="Pull Request 본문 내용" text={manifest.pullRequest.body} />
      </Card>

      <Card title="기준 커밋과의 차이">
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

export function BundleScreen() {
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
    <>
      <ScreenHeader
        title="반영 zip 확인"
        description="편집기에서 내보낸 반영 zip을 적용하기 전에 열어 봅니다. zip 형식, 경로, manifest, 편집기 판, 파일 해시를 검사하고, 이 브라우저에는 아무것도 저장하거나 바꾸지 않습니다(정책 12.9, 12.11)."
      />
      <div className="grid gap-4">
        <Card title="zip 고르기">
          <FileDrop
            testId="bundle-drop"
            label="반영 zip 고르기"
            hint="또는 여기에 content-….zip이나 roadmap-….zip 파일을 끌어 놓으세요."
            accept=".zip,application/zip"
            disabled={busy}
            onFile={(file) => void inspect(file)}
          />
          <p className="muted mt-2 text-sm">편집 묶음으로 다시 열어 고치는 일은 편집 화면과 함께 더합니다(4단계).</p>
        </Card>
        <div aria-live="polite" className="grid gap-4">
          {result ? (
            <p className="text-sm">
              연 파일: <code className="break-all">{result.fileName}</code>
            </p>
          ) : null}
          {result && !result.ok ? (
            <section className="card" data-testid="bundle-error" aria-labelledby="bundle-error-title">
              <h2 id="bundle-error-title" className="mb-2 flex flex-wrap items-center gap-2 text-lg font-semibold">
                <StatusChip tone="error">열 수 없음</StatusChip>
                {result.title}
              </h2>
              <DetailList items={result.details} />
            </section>
          ) : null}
        </div>
        {result?.ok ? <BundleView bundle={result.bundle} /> : null}
      </div>
    </>
  );
}
