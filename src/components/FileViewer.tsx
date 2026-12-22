import { useEffect, useId, useRef, useState } from 'react';
import { appStore } from '../app/store.ts';
import { formatBytes } from '../app/format.ts';
import type { SourceFile } from '../core/source/types.ts';

const MAX_SHOWN = 200 * 1024;

type Content = { kind: 'text'; text: string; cut: boolean } | { kind: 'binary' } | { kind: 'missing' };

function decode(bytes: Uint8Array): Content {
  try {
    const shown = bytes.subarray(0, MAX_SHOWN);
    // 잘린 자리가 글자 가운데일 수 있으니, 잘랐을 때는 느슨하게 읽습니다.
    const text = new TextDecoder('utf-8', { fatal: bytes.byteLength <= MAX_SHOWN }).decode(shown);
    if (text.includes('\u0000')) return { kind: 'binary' };
    return { kind: 'text', text, cut: bytes.byteLength > MAX_SHOWN };
  } catch {
    return { kind: 'binary' };
  }
}

/** 원본 묶음의 파일 하나를 읽기 전용 글자로 보여 줍니다. 내용은 실행하지 않고 글자로만 그립니다. */
export function FileViewer({ file, onClose }: { file: SourceFile | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [content, setContent] = useState<Content | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (file && !dialog.open) dialog.showModal();
    if (!file && dialog.open) dialog.close();
  }, [file]);

  useEffect(() => {
    if (!file) return undefined;
    let cancelled = false;
    void appStore.readFile(file.sha256).then((bytes) => {
      if (!cancelled) setContent(bytes ? decode(bytes) : { kind: 'missing' });
    });
    return () => {
      cancelled = true;
      setContent(null);
    };
  }, [file]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto h-[min(48rem,calc(100%-2rem))] w-[min(64rem,calc(100%-2rem))] rounded-lg border border-slate-300 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
    >
      {file ? (
        <div className="flex h-full flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-700">
            <div className="min-w-0">
              <h2 id={titleId} className="font-semibold break-all">
                {file.path}
              </h2>
              <p className="muted text-xs">
                {formatBytes(file.size)} · SHA-256 <code>{file.sha256}</code>
              </p>
            </div>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              닫기
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-4">
            {content === null ? <p className="muted">읽는 중…</p> : null}
            {content?.kind === 'missing' ? <p>이 브라우저에 파일 내용이 없습니다. 라이브러리를 다시 불러오세요.</p> : null}
            {content?.kind === 'binary' ? <p>글자 파일이 아니라 내용을 보이지 않습니다.</p> : null}
            {content?.kind === 'text' ? (
              <>
                {content.cut ? <p className="muted mb-2 text-sm">앞 200KB만 보입니다.</p> : null}
                <pre className="text-xs leading-relaxed whitespace-pre-wrap">{content.text}</pre>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
