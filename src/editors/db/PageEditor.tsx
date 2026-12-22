import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { SourceFiles } from '../../app/convert-library.ts';
import { formatDateTime } from '../../app/format.ts';
import { appStore } from '../../app/store.ts';
import { contextFor, fileIdOf } from '../../core/convert/context.ts';
import { convertPage } from '../../core/convert/convert.ts';
import { reversePage } from '../../core/convert/reverse.ts';
import type { ConvertContext, Diagnostic } from '../../core/convert/types.ts';
import { localDate } from '../../core/edit/export.ts';
import type { EditBundle } from '../../core/edit/types.ts';
import type { KbPage } from '../../core/kb/kb-index.ts';
import type { SourceBundle } from '../../core/source/types.ts';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';

// 페이지 편집(데이터베이스 편집기 정책 2절 "쓸 때", 12.2 자동 저장).
// 편집 원문(Obsidian 표기)을 원문 모드로 고치고, 고칠 때마다 변환기로 출력과 진단을 다시 만듭니다.
// 여는 차례: 이 묶음의 초안 → 출력 해시가 맞는 보관 원문 → 저장소 파일의 역변환(정책 2절 "열 때").
// 실시간 미리보기(CodeMirror)와 빠른 미리보기(V-3)는 4단계 뒤쪽에서 이 자리에 더해집니다.

const SAVE_DELAY_MS = 1000;

type Origin = 'draft' | 'original' | 'reverse';

interface Loaded {
  readonly text: string;
  readonly origin: Origin;
  readonly baseSha256: string | null;
  readonly today: string;
  readonly notes: readonly Diagnostic[];
}

type SaveState = { readonly kind: 'clean' } | { readonly kind: 'dirty' } | { readonly kind: 'saving' } | { readonly kind: 'saved'; readonly at: string } | { readonly kind: 'error' };

const ORIGIN_TEXT: Record<Origin, string> = {
  draft: '이 편집 묶음의 초안에서 열었습니다.',
  original: '마지막으로 내보낸 편집 원문(보관 원문)에서 열었습니다.',
  reverse: '저장소 파일을 편집 원문으로 바꿔(역변환) 열었습니다.',
};

const LEVEL_TEXT: Record<Diagnostic['level'], string> = { error: '차단', warning: '경고', notice: '알림' };

function offsetOfLine(text: string, line: number): number {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const next = text.indexOf('\n', offset);
    if (next < 0) return text.length;
    offset = next + 1;
  }
  return offset;
}

export function PageEditor({
  page,
  source,
  bundle,
  files,
  checkMath,
}: {
  page: KbPage;
  source: SourceBundle;
  bundle: EditBundle;
  files: SourceFiles;
  checkMath: ConvertContext['checkMath'] | undefined;
}) {
  // 연 때의 값으로만 편집 원문을 고릅니다(원문 보관소를 다시 읽어도 고치던 글을 덮어쓰지 않게).
  const [opened] = useState(() => ({ page, source, files, bundleId: bundle.id }));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [text, setText] = useState('');
  const [save, setSave] = useState<SaveState>({ kind: 'clean' });
  const [showOutput, setShowOutput] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number | null>(null);
  const pending = useRef<{ text: string; baseSha256: string | null } | null>(null);

  // 처음 열 때 편집 원문을 고릅니다.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { page: at, source: base, files: lib, bundleId } = opened;
      const today = localDate(new Date());
      const fileSha = base.files.find((file) => file.path === at.path)?.sha256 ?? null;
      const draft = await appStore.readDraft(bundleId, at.path);
      let next: Loaded;
      if (draft) {
        next = { text: draft.source, origin: 'draft', baseSha256: draft.baseSha256, today, notes: [] };
      } else {
        const kept = await appStore.readOriginal(at.path);
        if (kept && fileSha && kept.outputSha256 === fileSha) {
          next = { text: kept.source, origin: 'original', baseSha256: fileSha, today, notes: [] };
        } else {
          const reversed = reversePage(at.text, { fileId: fileIdOf(at.path), index: lib.library.index });
          next = { text: reversed.source, origin: 'reverse', baseSha256: fileSha, today, notes: reversed.diagnostics };
        }
      }
      if (cancelled) return;
      setLoaded(next);
      setText(next.text);
      setSave(draft ? { kind: 'saved', at: draft.updatedAt } : { kind: 'clean' });
    })();
    return () => {
      cancelled = true;
    };
  }, [opened]);

  // 1초 동안 손을 멈추면 초안으로 저장합니다. 화면을 떠나거나 창을 닫을 때는 바로 저장합니다.
  useEffect(() => {
    const persist = () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      const item = pending.current;
      pending.current = null;
      if (!item) return;
      void appStore.saveDraft({ bundleId: bundle.id, path: page.path, source: item.text, baseSha256: item.baseSha256, isNew: false }).catch(() => undefined);
    };
    window.addEventListener('pagehide', persist);
    return () => {
      window.removeEventListener('pagehide', persist);
      persist();
    };
  }, [bundle.id, page.path]);

  const flush = async () => {
    timer.current = null;
    const item = pending.current;
    pending.current = null;
    if (!item) return;
    setSave({ kind: 'saving' });
    try {
      const draft = await appStore.saveDraft({ bundleId: bundle.id, path: page.path, source: item.text, baseSha256: item.baseSha256, isNew: false });
      setSave(pending.current ? { kind: 'dirty' } : { kind: 'saved', at: draft.updatedAt });
    } catch {
      setSave({ kind: 'error' });
    }
  };

  const onChange = (value: string) => {
    if (!loaded) return;
    setText(value);
    setSave({ kind: 'dirty' });
    pending.current = { text: value, baseSha256: loaded.baseSha256 };
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  };

  const discard = async () => {
    setConfirmDiscard(false);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    await appStore.discardDraft(bundle.id, page.path);
    const reversed = reversePage(page.text, { fileId: fileIdOf(page.path), index: files.library.index });
    setLoaded((current) => (current ? { ...current, text: reversed.source, origin: 'reverse', baseSha256: source.files.find((file) => file.path === page.path)?.sha256 ?? null } : current));
    setText(reversed.source);
    setSave({ kind: 'clean' });
    appStore.toast('info', '이 페이지의 초안을 버렸습니다. 저장소 파일 그대로입니다.');
  };

  const deferred = useDeferredValue(text);
  const ctx = useMemo(
    () => (loaded ? contextFor(files.library, page.path, { isNew: false, today: loaded.today, ...(checkMath ? { checkMath } : {}) }) : null),
    [files, page.path, loaded, checkMath],
  );
  const result = useMemo(() => (ctx ? convertPage(deferred, ctx) : null), [ctx, deferred]);
  const unchanged = result !== null && result.output === page.text;
  const diagnostics = result ? result.diagnostics : [];
  const counts = { error: 0, warning: 0, notice: 0 };
  for (const item of diagnostics) counts[item.level]++;

  const jump = (line: number) => {
    const area = textareaRef.current;
    if (!area) return;
    const offset = offsetOfLine(area.value, line);
    area.focus();
    area.setSelectionRange(offset, offset);
    const lineHeight = Number.parseFloat(getComputedStyle(area).lineHeight) || 22;
    area.scrollTop = Math.max(0, (line - 1) * lineHeight - area.clientHeight / 2);
  };

  if (!loaded) return <p className="obs-hint p-4">편집 원문을 여는 중…</p>;

  const saveText =
    save.kind === 'dirty'
      ? '고치는 중(1초 쉬면 저장)'
      : save.kind === 'saving'
        ? '저장하는 중…'
        : save.kind === 'saved'
          ? `초안 저장됨 ${formatDateTime(save.at)}`
          : save.kind === 'error'
            ? '저장하지 못함(알림 참고)'
            : '바꾼 것 없음';

  return (
    <div className="obs-editor" data-testid="page-editor">
      <div className="obs-editor-bar" role="group" aria-label="편집 상태">
        <span className="obs-editor-bundle">
          편집 묶음 <strong>{bundle.name}</strong>
        </span>
        <span className={`obs-editor-save is-${save.kind}`} data-testid="draft-save-state" aria-live="polite">
          {saveText}
        </span>
        <span className="flex-1" />
        <button type="button" className="obs-button" aria-pressed={showOutput} onClick={() => setShowOutput(!showOutput)}>
          출력(MDX) 보기
        </button>
        <button
          type="button"
          className="obs-button"
          aria-disabled={save.kind === 'clean' && loaded.origin !== 'draft' ? true : undefined}
          onClick={() => {
            if (save.kind === 'clean' && loaded.origin !== 'draft') appStore.toast('info', '초안 버리기: 이 페이지에는 아직 초안이 없습니다.');
            else setConfirmDiscard(true);
          }}
        >
          초안 버리기
        </button>
      </div>
      <p className="obs-hint px-1">
        {ORIGIN_TEXT[loaded.origin]} 원문 모드입니다. 고친 내용은 1초 뒤 이 브라우저에 초안으로 저장되고, 편집 묶음 화면에서 반영 zip으로 내보냅니다.
      </p>
      {loaded.notes.length > 0 ? (
        <p className="obs-hint px-1">역변환 알림 {loaded.notes.length}개: {loaded.notes.map((note) => `${note.rule} ${note.message}`).join(' · ')}</p>
      ) : null}
      <label className="sr-only" htmlFor="obs-editor-text">
        {page.title} 편집 원문
      </label>
      <textarea
        id="obs-editor-text"
        ref={textareaRef}
        className="obs-editor-text"
        value={text}
        spellCheck={false}
        autoCapitalize="none"
        onChange={(event) => onChange(event.target.value)}
        data-testid="page-editor-text"
      />
      <section className="obs-diagnostics" aria-label="검사 결과" data-testid="page-diagnostics">
        <p className="obs-diagnostics-head">
          검사: 차단 {counts.error} · 경고 {counts.warning} · 알림 {counts.notice}
          {unchanged ? ' · 저장소 파일과 같음' : ''}
          {result && result.normalized.length > 0 ? ` · 정규화 ${result.normalized.length}건(${[...new Set(result.normalized)].slice(0, 6).join(', ')})` : ''}
        </p>
        {diagnostics.length > 0 ? (
          <ul className="obs-diagnostics-list">
            {diagnostics.map((item, index) => (
              <li key={index} className={`obs-diag is-${item.level}`}>
                <span className="obs-diag-level">{LEVEL_TEXT[item.level]}</span>
                <code>{item.rule}</code>
                {item.line ? (
                  <button type="button" className="obs-link-button" onClick={() => jump(item.line!)}>
                    {item.line}줄
                  </button>
                ) : null}
                <span>{item.message}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="obs-hint">변환 규칙에 걸리는 곳이 없습니다.</p>
        )}
      </section>
      {showOutput && result ? (
        <pre className="obs-editor-output" tabIndex={0} role="region" aria-label="출력(MDX)" data-testid="page-output">
          {result.output}
        </pre>
      ) : null}
      <ConfirmDialog
        open={confirmDiscard}
        title="이 페이지의 초안을 버릴까요?"
        confirmLabel="초안 버리기"
        onConfirm={() => void discard()}
        onCancel={() => setConfirmDiscard(false)}
      >
        <p>
          <code>{page.path}</code>에 고친 내용이 사라지고 저장소 파일 그대로 돌아갑니다. 되돌릴 수 없습니다.
        </p>
      </ConfirmDialog>
    </div>
  );
}
