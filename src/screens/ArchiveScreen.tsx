import { useState } from 'react';
import { formatDateTime, formatRelative } from '../app/format.ts';
import { appStore, useAppState } from '../app/store.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { FileDrop } from '../components/FileDrop.tsx';
import { Card, DetailList, ScreenHeader } from '../components/ui.tsx';
import type { WorkArchiveContent } from '../core/archive/work-archive.ts';

export function ArchiveScreen() {
  const state = useAppState();
  const [pending, setPending] = useState<WorkArchiveContent | null>(null);
  const busy = Boolean(state.task) || Boolean(state.dbError);
  const fileCount = new Set(state.sources.flatMap((source) => source.files.map((file) => file.sha256))).size;

  return (
    <>
      <ScreenHeader
        title="작업 보관 파일"
        description="이 브라우저의 원문 보관소 전체를 파일 하나로 내보내고 가져옵니다. 다른 기기나 브라우저로 옮길 때와 백업에 씁니다(정책 12.2)."
      />
      <div className="grid gap-4">
        <Card title="내보내기">
          <p className="text-sm">
            담는 것: 원본 묶음 {state.sources.length}개, 파일 내용 {fileCount}개, 편집기 설정. 3·4단계부터는 초안, 보관 원문, 편집 묶음도 함께 담깁니다.
          </p>
          <p className="muted mt-1 text-sm">
            {state.lastArchiveExportAt
              ? `마지막으로 내보낸 때: ${formatDateTime(state.lastArchiveExportAt)}(${formatRelative(state.lastArchiveExportAt)})`
              : '아직 내보낸 적이 없습니다.'}
          </p>
          <div className="mt-4">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void appStore.exportArchive()}>
              작업 보관 파일 내보내기
            </button>
          </div>
        </Card>

        <Card title="가져오기">
          <p className="mb-3 text-sm">
            이 편집기에서 내보낸 작업 보관 파일만 받습니다. 가져오기 전에 파일 목록, 형식, 편집기 판, 파일 내용의 해시를 모두 검사하고, 바꾸기 전에 한 번 더 묻습니다.
          </p>
          <FileDrop
            testId="archive-drop"
            label="작업 보관 파일 고르기"
            hint="이름이 dsl-work-archive-…로 시작하는 zip입니다. 파일은 이 브라우저 안에서만 읽습니다."
            accept=".zip,application/zip"
            disabled={busy}
            onFile={(file) => {
              void appStore.inspectArchive(file).then((content) => {
                if (content) setPending(content);
              });
            }}
          />
        </Card>
      </div>

      <ConfirmDialog
        open={pending !== null}
        title="이 브라우저의 작업을 바꿀까요?"
        confirmLabel="가져온 파일로 바꾸기"
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const content = pending;
          setPending(null);
          if (content) void appStore.importArchive(content);
        }}
      >
        {pending ? (
          <div className="space-y-2">
            <dl className="kv">
              <dt>만든 편집기</dt>
              <dd>
                <code>v{pending.manifest.editor.version}</code>
              </dd>
              <dt>만든 때</dt>
              <dd>{formatDateTime(pending.manifest.createdAt)}</dd>
              <dt>담긴 것</dt>
              <dd>
                원본 묶음 {pending.sources.length}개, 파일 내용 {pending.blobs.size}개, 설정 {pending.settings.length}개
              </dd>
            </dl>
            <DetailList items={pending.warnings} />
            <p>
              이 브라우저의 원본 묶음과 설정을 모두 이 파일의 내용으로 바꿉니다. 되돌릴 수 있게 하려면 먼저 취소하고 지금 작업을 내보내 두세요.
            </p>
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
