import { Columns2, Eye, FileCode2, History, ImagePlus, Trash2, Type } from 'lucide-react';
import { forwardRef, useCallback, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useMathRender } from '../../app/convert-library.ts';
import { methodGaps } from '../../app/extension-input.ts';
import { formatDateTime } from '../../app/format.ts';
import { dataUrl, prepareImage, type PreparedImage } from '../../app/image-import.ts';
import { imageUrl, useImageUrls } from '../../app/image-urls.ts';
import { useMermaidCheck } from '../../app/mermaid-check.ts';
import { addBlockId, addImage, blockLines } from '../../app/page-actions.ts';
import { navigate } from '../../app/router.ts';
import { appStore } from '../../app/store.ts';
import { editingSourceOf, type EditingSource, type Workspace } from '../../app/workspace.ts';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { decodeUtf8 } from '../../core/bytes.ts';
import { contextFor, fileIdOf, kindForPath, siteUrlOf } from '../../core/convert/context.ts';
import { convertPage } from '../../core/convert/convert.ts';
import { SHIKI_LANGUAGES } from '../../core/convert/shiki-languages.ts';
import { sourceLineOf, type Diagnostic } from '../../core/convert/types.ts';
import { conflictMarkers } from '../../core/edit/merge.ts';
import { readProperties, writeProperties } from '../../core/edit/page-ops.ts';
import { SNAPSHOT_INTERVAL_MS, type EditBundle } from '../../core/edit/types.ts';
import { describeError } from '../../core/errors.ts';
import { uniqueDesc } from '../../core/image/image.ts';
import type { KbPage } from '../../core/kb/kb-index.ts';
import { imageNames } from '../../core/preview/render.ts';
import { MoreMenu } from '../../components/MoreMenu.tsx';
import { CodeEditor, type CodeEditorHandle } from './cm/CodeEditor.tsx';
import type { CompletionHost } from './cm/completion.ts';
import { splitFixes, type FixHost } from './cm/diagnostics.ts';
import { bodyStart, type EditMode, type PreviewHost } from './cm/live-preview.ts';
import { ImageDialog, type ImageChoice } from './ImageDialog.tsx';
import { PreviewFrame } from './PreviewFrame.tsx';
import { PropertyEditor } from './PropertyEditor.tsx';
import { SnapshotDialog } from './SnapshotDialog.tsx';
import { usePreviewHtml } from './use-preview.ts';


// 페이지 편집(데이터베이스 편집기 정책 2절 "쓸 때", 3.1, 12.2). CodeMirror로 편집 원문(Obsidian 표기)을 고칩니다.
// 실시간 미리보기와 원문 모드, 속성 화면, 자동완성, 검사 밑줄과 빠른 고침, 이미지 넣기, 빠른 미리보기(V-3)를 묶고,
// 고칠 때마다 겹친 색인(V-2)으로 변환해 출력과 진단을 다시 만듭니다. 1초 쉬면 초안으로, 5분마다 스냅숏으로 남깁니다.
// 여는 차례: 이 묶음의 초안 → 출력 해시가 맞는 보관 원문 → 저장소 파일의 역변환(정책 2절 "열 때").

const SAVE_DELAY_MS = 1000;

type SaveState = { readonly kind: 'clean' } | { readonly kind: 'dirty' } | { readonly kind: 'saving' } | { readonly kind: 'saved'; readonly at: string } | { readonly kind: 'error' };

const ORIGIN_TEXT: Record<EditingSource['origin'], string> = {
  draft: '이 편집 묶음의 초안에서 열었습니다.',
  original: '마지막으로 내보낸 편집 원문(보관 원문)에서 열었습니다.',
  reverse: '저장소 파일을 편집 원문으로 바꿔(역변환) 열었습니다.',
};

const LEVEL_TEXT: Record<Diagnostic['level'], string> = { error: '차단', warning: '경고', notice: '알림' };
/** 저장소 검사 보고서에서 온 항목의 규칙 이름 */
const REPORT_RULE = '저장소 검사';

export interface PageEditorSettings {
  readonly mode: EditMode;
  readonly split: boolean;
  readonly dark: boolean;
  readonly width: 'desktop' | 'mobile';
}

export interface PageEditorHandle {
  /** 기다리는 초안을 바로 저장합니다(다른 탭이 넘겨받을 때, id 바꾸기 전) */
  flush(): Promise<void>;
  /** 속성을 고칩니다(폐기 표시 등) */
  patch(patch: Record<string, unknown>): void;
  openImagePicker(): void;
  jumpToSource(line: number): void;
  /** 커서 자리에 글을 넣습니다(표 넣기) */
  insertText(text: string): void;
  /** 속성 칸의 첫 입력으로 포커스를 옮깁니다 */
  focusProperties(): void;
}

export interface PageEditorProps {
  readonly page: KbPage;
  readonly workspace: Workspace;
  readonly bundle: EditBundle;
  readonly settings: PageEditorSettings;
  readonly onSettings: (patch: Partial<PageEditorSettings>) => void;
  readonly readOnly: boolean;
  /** 개요에서 누른 출력 줄(V-5: 편집 원문 줄로 옮겨 찾아감) */
  readonly outlineJump: { readonly line: number; readonly nonce: number } | null;
  readonly onOpenPage: (id: string, anchor: string | null, newTab: boolean) => void;
  readonly onMissingPage: (id: string) => void;
  readonly onOpenUrl: (url: string) => void;
}

export const PageEditor = forwardRef<PageEditorHandle, PageEditorProps>(function PageEditor(props, ref) {
  const { page, workspace, bundle, settings, readOnly } = props;
  // 연 때의 값으로만 편집 원문을 고릅니다(초안을 저장해 색인이 바뀌어도 고치던 글을 덮어쓰지 않게).
  const [opened] = useState(() => ({ path: page.path, bundleId: bundle.id, workspace }));
  const [loaded, setLoaded] = useState<EditingSource | null>(null);
  const [text, setText] = useState('');
  const [save, setSave] = useState<SaveState>({ kind: 'clean' });
  const [showOutput, setShowOutput] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [image, setImage] = useState<{ prepared: PreparedImage; url: string; at: number } | null>(null);
  const [follow, setFollow] = useState<{ line: number; nonce: number; flash?: boolean } | null>(null);
  const editor = useRef<CodeEditorHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const timer = useRef<number | null>(null);
  const pending = useRef<{ text: string } | null>(null);
  const loadedRef = useRef<EditingSource | null>(null);
  const lastSnapshot = useRef<{ text: string; at: number } | null>(null);
  const scrollGuard = useRef(0);
  const fileId = fileIdOf(page.path);
  const kind = kindForPath(page.path) ?? 'hub';

  useEffect(() => {
    loadedRef.current = loaded;
  });

  // 처음 열 때 편집 원문을 고릅니다.
  useEffect(() => {
    let cancelled = false;
    void editingSourceOf({ source: opened.workspace.source, files: opened.workspace.files, bundleId: opened.bundleId, path: opened.path }).then((next) => {
      if (cancelled) return;
      const source = next ?? { text: '', origin: 'reverse' as const, baseSha256: null, baseSource: '', isNew: true, notes: [] };
      setLoaded(source);
      setText(source.text);
      setSave(next?.origin === 'draft' ? { kind: 'saved', at: '' } : { kind: 'clean' });
      lastSnapshot.current = { text: source.text, at: Date.now() };
    });
    return () => {
      cancelled = true;
    };
  }, [opened]);

  const persist = useCallback(
    async (item: { text: string }) => {
      const base = loadedRef.current;
      if (!base) return;
      return appStore.saveDraft({ bundleId: bundle.id, path: page.path, source: item.text, baseSha256: base.baseSha256, isNew: base.isNew, baseSource: base.baseSource, kind: 'page' });
    },
    [bundle.id, page.path],
  );

  const flush = useCallback(async () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const item = pending.current;
    pending.current = null;
    if (!item) return;
    setSave({ kind: 'saving' });
    try {
      const draft = await persist(item);
      setSave(pending.current ? { kind: 'dirty' } : draft ? { kind: 'saved', at: draft.updatedAt } : { kind: 'clean' });
    } catch {
      setSave({ kind: 'error' });
    }
  }, [persist]);

  // 화면을 떠나거나 창을 닫을 때는 바로 저장합니다.
  useEffect(() => {
    const onHide = () => void flush();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      void flush();
    };
  }, [flush]);

  // 스냅숏: 바뀐 것이 있으면 5분마다(정책 12.2)
  useEffect(() => {
    const interval = window.setInterval(() => {
      const last = lastSnapshot.current;
      const current = editor.current?.getText();
      if (current === undefined || !last || current === last.text || Date.now() - last.at < SNAPSHOT_INTERVAL_MS) return;
      lastSnapshot.current = { text: current, at: Date.now() };
      void appStore.snapshot(bundle.id, page.path, current);
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [bundle.id, page.path]);

  const onChange = useCallback(
    (value: string) => {
      setText(value);
      if (!loadedRef.current) return;
      // 처음 고칠 때 연 상태를 스냅숏으로 남깁니다(되돌릴 곳).
      if (lastSnapshot.current && !pending.current && save.kind === 'clean') void appStore.snapshot(bundle.id, page.path, lastSnapshot.current.text);
      setSave({ kind: 'dirty' });
      pending.current = { text: value };
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [bundle.id, page.path, flush, save.kind],
  );

  const discard = async () => {
    setConfirmDiscard(false);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    await appStore.discardDraft(bundle.id, page.path);
    if (loaded?.isNew) {
      appStore.toast('info', '새 페이지의 초안을 버려 페이지가 없어졌습니다.');
      return;
    }
    const next = await editingSourceOf({ source: workspace.source, files: workspace.files, bundleId: null, path: page.path });
    if (next) {
      setLoaded(next);
      setText(next.text);
      editor.current?.setText(next.text);
    }
    pending.current = null;
    setSave({ kind: 'clean' });
    appStore.toast('info', '이 페이지의 초안을 버렸습니다. 저장소 파일 그대로입니다.');
  };

  const deferred = useDeferredValue(text);
  const mermaidVersion = useMermaidCheck([deferred]);
  const library = workspace.overlay.library;
  const ctx = useMemo(
    () =>
      loaded
        ? contextFor(library, page.path, {
            isNew: loaded.isNew,
            today: workspace.today,
            ...(workspace.checkMath ? { checkMath: workspace.checkMath } : {}),
            checkMermaid: workspace.checkMermaid,
          })
        : null,
    [library, page.path, loaded, workspace.today, workspace.checkMath, workspace.checkMermaid],
  );
  const result = useMemo(() => {
    void mermaidVersion;
    return ctx ? convertPage(deferred, ctx) : null;
  }, [ctx, deferred, mermaidVersion]);

  // 편집기 쪽 검사(정책 12.3 충돌 표시, 12.4 만든 날 고치지 않음)
  const extra = useMemo(() => {
    const items: Diagnostic[] = [];
    const markers = conflictMarkers(deferred);
    if (markers.length > 0) items.push({ rule: '12.3', level: 'error', message: '합치기 충돌 표시가 남아 있습니다. 둘 가운데 남길 글을 고르고 표시 줄을 지우세요.', line: markers[0]! });
    if (loaded && !loaded.isNew) {
      const before = readProperties(loaded.baseSource).data?.created;
      const now = readProperties(deferred).data?.created;
      if (before !== undefined && now !== undefined && String(before) !== String(now)) {
        const line = deferred.split('\n').findIndex((item) => item.startsWith('created:')) + 1;
        items.push({ rule: '12.4', level: 'error', message: `만든 날(created)은 고치지 않습니다. ${String(before)}로 되돌리세요.`, line: line || 1 });
      }
    }
    return items;
  }, [deferred, loaded]);
  // 저장소 검사 보고서(정책 11.5, V-5): 이 파일의 결과를 출력 줄에서 편집 원문 줄로 옮겨 보입니다. 메시지는 원문 그대로(11.4).
  // 보고서는 내보낸 판을 검사한 것이라 지금 초안의 차단 수에는 넣지 않습니다.
  const report = bundle.report?.data ?? null;
  const reportItems = useMemo(() => {
    if (!report || !result) return [];
    const items: Diagnostic[] = [];
    const add = (finding: { file: string; line?: number | undefined; message: string }, level: 'error' | 'warning') => {
      if (finding.file !== page.path) return;
      items.push({ rule: REPORT_RULE, level, message: finding.message, line: finding.line ? sourceLineOf(result.map, finding.line) : null });
    };
    for (const finding of report.errors) add(finding, 'error');
    for (const finding of report.warnings) add(finding, 'warning');
    return items;
  }, [report, result, page.path]);
  const diagnostics = useMemo(() => [...extra, ...(result?.diagnostics ?? []), ...reportItems], [extra, result, reportItems]);
  const counts = { error: 0, warning: 0, notice: 0 };
  for (const item of diagnostics) if (item.rule !== REPORT_RULE) counts[item.level]++;
  const baseText = useMemo(() => {
    const bytes = workspace.files.read(page.path);
    return bytes ? decodeUtf8(bytes, false) : null;
  }, [workspace.files, page.path]);
  const unchanged = result !== null && baseText !== null && result.output === baseText;

  // 빠른 미리보기(V-3·V-4): 차단이 있으면 마지막으로 그린 것을 흐리게 둡니다.
  const [lastGood, setLastGood] = useState<{ output: string; map: NonNullable<typeof result>['map'] } | null>(null);
  const good = result && counts.error === 0 ? result : null;
  if (good && (lastGood === null || lastGood.output !== good.output || lastGood.map !== good.map)) setLastGood({ output: good.output, map: good.map });
  const stale = counts.error > 0;
  const newUrl = loaded?.isNew ? siteUrlOf(page.path) : null;
  const previewHtml = usePreviewHtml({ mdx: settings.split ? (lastGood?.output ?? result?.output ?? null) : null, map: lastGood?.map ?? result?.map ?? null, workspace, selfId: fileId, newUrl });

  // 실시간 미리보기 자료: 제목, 이미지, 수식
  const math = useMathRender();
  const names = useMemo(() => imageNames(deferred), [deferred]);
  const imageVersion = useImageUrls(workspace, names);
  const { onOpenPage, onMissingPage, onOpenUrl } = props;
  const host = useMemo<PreviewHost>(
    () => ({
      mode: settings.mode,
      title: (target) => library.index.resolve(target)?.page.title ?? null,
      image: (name) => imageUrl(workspace, name),
      math: (tex, display) => math?.(tex, display) ?? null,
      open: (target, anchor) => {
        const found = library.index.resolve(target || fileId);
        if (found) onOpenPage(found.page.id, anchor, true);
        else onMissingPage(target.toLowerCase());
      },
    }),
    [settings.mode, library, workspace, math, fileId, onOpenPage, onMissingPage],
  );
  const textRef = useRef(text);
  useEffect(() => {
    textRef.current = text;
  });
  const completion = useMemo<CompletionHost>(
    () => ({
      selfId: fileId,
      pages: () =>
        workspace.overlay.kb.pages.filter((item) => item.root === 'content/kb' && !item.isIndex).map((item) => ({ id: item.id, title: item.title, aliases: item.aliases, kind: item.type })),
      headings: (id) =>
        id === fileId
          ? textRef.current
              .split('\n')
              .filter((line) => /^#{1,6}\s/.test(line))
              .map((line) => line.replace(/^#{1,6}\s+/, '').trim())
          : (library.index.page(id)?.headings.map((heading) => heading.text) ?? []),
      blocks: async (id) => {
        if (id === fileId) return blockLines(textRef.current);
        const target = workspace.overlay.kb.byId.get(id);
        if (!target) return [];
        const editing = await editingSourceOf({ source: workspace.source, files: workspace.files, bundleId: bundle.id, path: target.path });
        return editing ? blockLines(editing.text) : [];
      },
      addBlockId: async (id, line, blockId) => {
        if (id === fileId) {
          const lines = textRef.current.split('\n');
          if (line < 1 || line > lines.length) return false;
          const offset = lines.slice(0, line).join('\n').length;
          editor.current?.insertText(` ^${blockId}`, offset);
          return true;
        }
        const target = workspace.overlay.kb.byId.get(id);
        return target ? addBlockId(workspace, target.path, line, blockId) : false;
      },
      images: () => [...library.index.assets.keys()].sort(),
      tags: () => library.tags,
      languages: () => [...SHIKI_LANGUAGES],
    }),
    [fileId, workspace, library, bundle.id],
  );

  const pickFiles = useCallback(
    async (files: File[], at: number) => {
      const file = files.find((item) => item.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|avif|bmp|tiff?|heic)$/i.test(item.name)) ?? files[0];
      if (!file) return;
      try {
        const prepared = await prepareImage(file);
        setImage({ prepared, url: dataUrl(prepared.data, prepared.type), at });
      } catch (error) {
        const { title, details } = describeError(error);
        appStore.toast('error', title, { details });
      }
    },
    [],
  );
  const fix = useMemo<FixHost>(() => ({ fileId, newPage: (id) => onMissingPage(id), insertImage: () => fileInput.current?.click() }), [fileId, onMissingPage]);

  const confirmImage = async (choice: ImageChoice) => {
    const current = image;
    if (!current) return;
    setImage(null);
    const name = await addImage(workspace, page.path, current.prepared, choice.desc);
    if (!name) return;
    const embed = `![[${name}|${choice.alt.replace(/\|/g, '\\|')}${choice.width ? `|${choice.width}` : ''}]]`;
    // 속성 블록 안에는 넣지 않습니다(커서가 맨 앞이면 본문 첫 줄에 따로 넣음).
    const text = editor.current?.getText() ?? '';
    const start = bodyStart(text);
    if (current.at < start || (start > 0 && current.at === 0)) editor.current?.insertText(`${embed}\n\n`, start);
    else editor.current?.insertText(embed, current.at);
    appStore.toast('success', `이미지 ${name}을 넣었습니다.`, { details: current.prepared.notes });
  };

  const patch = useCallback(
    (values: Record<string, unknown>) => {
      const current = editor.current?.getText() ?? textRef.current;
      // 방법은 공개 기준(로드맵 편집기 정책안 8.6)을 모두 채워야 공개로 바꿉니다.
      if (kind === 'method' && values.status === 'published') {
        const gaps = methodGaps(workspace, page.path, current);
        if (gaps.length > 0) {
          appStore.toast('warning', `공개 기준에서 ${gaps.length}가지가 빠져 상태를 바꾸지 않았습니다.`, { details: gaps });
          return;
        }
      }
      try {
        const order = library.templateOrder[kind] ?? [];
        editor.current?.setText(writeProperties(current, values, order));
      } catch (error) {
        appStore.toast('error', describeError(error).title);
      }
    },
    [library, kind, workspace, page.path],
  );

  useImperativeHandle(ref, () => ({
    flush,
    patch,
    openImagePicker: () => fileInput.current?.click(),
    jumpToSource: (line: number) => editor.current?.jumpTo(line),
    insertText: (value: string) => editor.current?.insertText(value),
    focusProperties: () => {
      if (settings.mode !== 'live') props.onSettings({ mode: 'live' });
      window.setTimeout(() => document.querySelector<HTMLElement>('[data-testid="property-editor"] input, [data-testid="property-editor"] select')?.focus(), 50);
    },
  }));

  // 개요에서 누른 출력 줄 → 편집 원문 줄
  const outlineJump = props.outlineJump;
  const map = result?.map ?? null;
  const mapRef = useRef(map);
  useEffect(() => {
    mapRef.current = map;
  });
  useEffect(() => {
    if (!outlineJump) return;
    const line = mapRef.current ? sourceLineOf(mapRef.current, outlineJump.line) : outlineJump.line;
    editor.current?.jumpTo(line);
  }, [outlineJump]);

  if (!loaded) return <p className="obs-hint p-4">편집 원문을 여는 중…</p>;

  const saveText =
    save.kind === 'dirty'
      ? '고치는 중(1초 쉬면 저장)'
      : save.kind === 'saving'
        ? '저장하는 중…'
        : save.kind === 'saved'
          ? save.at
            ? `초안 저장됨 ${formatDateTime(save.at)}`
            : '초안에서 열었습니다'
          : save.kind === 'error'
            ? '저장하지 못함(알림 참고)'
            : '바꾼 것 없음';

  const onTopLine = (line: number) => {
    if (!settings.split || Date.now() < scrollGuard.current) return;
    scrollGuard.current = Date.now() + 300;
    setFollow({ line, nonce: Date.now() });
  };

  return (
    <div className={`obs-editor ${settings.split ? 'is-split' : ''}`} data-testid="page-editor">
      <div className="obs-editor-bar" role="toolbar" aria-label="편집 도구">
        <span className={`obs-editor-save is-${save.kind}`} data-testid="draft-save-state" aria-live="polite" title={`${ORIGIN_TEXT[loaded.origin]} 고친 내용은 1초 뒤 편집 묶음 "${bundle.name}"의 초안으로 이 브라우저에 저장됩니다.`}>
          {saveText}
        </span>
        <span className="flex-1" />
        <div className="obs-segment" role="group" aria-label="편집 보기">
          <button type="button" className="obs-button" aria-pressed={settings.mode === 'live'} onClick={() => props.onSettings({ mode: 'live' })} data-testid="mode-live">
            <Eye className="size-3.5" aria-hidden="true" /> 실시간 미리보기
          </button>
          <button type="button" className="obs-button" aria-pressed={settings.mode === 'source'} onClick={() => props.onSettings({ mode: 'source' })} data-testid="mode-source">
            <Type className="size-3.5" aria-hidden="true" /> 원문 모드
          </button>
        </div>
        <button type="button" className="obs-button" aria-pressed={settings.split} onClick={() => props.onSettings({ split: !settings.split })} data-testid="toggle-split">
          <Columns2 className="size-3.5" aria-hidden="true" /> 미리보기 나란히
        </button>
        <button type="button" className="obs-button" aria-disabled={readOnly ? true : undefined} onClick={() => (readOnly ? undefined : fileInput.current?.click())} data-testid="insert-image">
          <ImagePlus className="size-3.5" aria-hidden="true" /> 이미지 넣기
        </button>
        <MoreMenu className="obs-button" testId="editor-more">
          <button type="button" aria-pressed={showOutput} onClick={() => setShowOutput(!showOutput)}>
            <FileCode2 className="size-3.5" aria-hidden="true" /> 출력(MDX) {showOutput ? '숨기기' : '보기'}
          </button>
          <button type="button" onClick={() => setSnapshotsOpen(true)} data-testid="open-snapshots">
            <History className="size-3.5" aria-hidden="true" /> 지난 상태
          </button>
          <button
            type="button"
            aria-disabled={save.kind === 'clean' && loaded.origin !== 'draft' ? true : undefined}
            onClick={() => {
              if (save.kind === 'clean' && loaded.origin !== 'draft') appStore.toast('info', '초안 버리기: 이 페이지에는 아직 초안이 없습니다.');
              else setConfirmDiscard(true);
            }}
          >
            <Trash2 className="size-3.5" aria-hidden="true" /> 초안 버리기…
          </button>
        </MoreMenu>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/avif,image/bmp,image/tiff,image/heic,.heic"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="image-input"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            void pickFiles(files, editor.current?.cursor() ?? 0);
          }}
        />
      </div>
      {loaded.isNew || readOnly ? (
        <p className="obs-hint px-1">
          {loaded.isNew ? `새 페이지입니다. 반영하면 주소는 ${siteUrlOf(page.path)}입니다. ` : ''}
          {readOnly ? '다른 탭에서 고치는 중이라 읽기 전용입니다.' : ''}
        </p>
      ) : null}
      {loaded.notes.length > 0 ? (
        <p className="obs-hint px-1">역변환 알림 {loaded.notes.length}개: {loaded.notes.map((note) => `${note.rule} ${note.message}`).join(' · ')}</p>
      ) : null}
      <div className="obs-editor-body">
        <div className="obs-editor-main">
          {settings.mode === 'live' ? (
            <PropertyEditor text={text} kind={kind} order={library.templateOrder[kind]} kb={workspace.overlay.kb} tags={library.tags} readOnly={readOnly} onPatch={patch} {...(kind === 'method' || kind === 'family' ? { onOpenStructure: () => void flush().then(() => navigate(`/roadmap?focus=${encodeURIComponent(page.id)}`)) } : {})} />
          ) : null}
          <CodeEditor
            ref={editor}
            initial={loaded.text}
            mode={settings.mode}
            readOnly={readOnly}
            host={host}
            completion={completion}
            diagnostics={diagnostics}
            fix={fix}
            refresh={`${imageVersion}:${workspace.stamp}`}
            label={`${page.title} 편집 원문`}
            testId="page-editor-text"
            onChange={onChange}
            onTopLine={onTopLine}
            onFiles={(files, at) => void pickFiles(files, at)}
          />
        </div>
        {settings.split ? (
          <aside className="obs-editor-preview" aria-label="빠른 미리보기">
            <div className="obs-preview-bar">
              <span className="obs-preview-label">근사 미리보기</span>
              <span className="flex-1" />
              <button type="button" className="obs-button obs-button-small" aria-pressed={settings.dark} onClick={() => props.onSettings({ dark: !settings.dark })}>
                어둡게
              </button>
              <button type="button" className="obs-button obs-button-small" aria-pressed={settings.width === 'mobile'} onClick={() => props.onSettings({ width: settings.width === 'mobile' ? 'desktop' : 'mobile' })}>
                휴대폰 폭
              </button>
            </div>
            {stale ? (
              <p className="obs-preview-stale" role="status" data-testid="preview-stale">
                차단 {counts.error}개 때문에 마지막으로 변환된 모습을 흐리게 보입니다. 아래 검사 결과를 고치면 다시 그립니다.
              </p>
            ) : null}
            <PreviewFrame
              html={previewHtml}
              stale={stale}
              dark={settings.dark}
              width={settings.width}
              follow={follow}
              title={`${page.title} 근사 미리보기`}
              testId="editor-preview"
              onOpen={(id, anchor, missing, newTab) => (missing ? onMissingPage(id) : onOpenPage(id, anchor, newTab))}
              onOpenUrl={onOpenUrl}
              onJump={(line) => editor.current?.jumpTo(line)}
              onVisible={(line) => {
                if (Date.now() < scrollGuard.current) return;
                scrollGuard.current = Date.now() + 300;
                editor.current?.scrollToLine(line);
              }}
            />
          </aside>
        ) : null}
      </div>
      <section className="obs-diagnostics" aria-label="검사 결과" data-testid="page-diagnostics">
        <p className="obs-diagnostics-head">
          검사: 차단 {counts.error} · 경고 {counts.warning} · 알림 {counts.notice}
          {unchanged ? ' · 저장소 파일과 같음' : ''}
          {result && result.normalized.length > 0 ? ` · 정규화 ${result.normalized.length}건(${[...new Set(result.normalized)].slice(0, 6).join(', ')})` : ''}
          {reportItems.length > 0 ? ` · 저장소 검사 보고서 ${reportItems.length}건(내보낸 판을 검사한 것)` : ''}
        </p>
        {diagnostics.length > 0 ? (
          <ul className="obs-diagnostics-list">
            {diagnostics.map((item, index) => (
              <li key={index} className={`obs-diag is-${item.level}`}>
                <span className="obs-diag-level">{LEVEL_TEXT[item.level]}</span>
                <code>{item.rule}</code>
                {item.line ? (
                  <button
                    type="button"
                    className="obs-link-button"
                    onClick={() => {
                      editor.current?.jumpTo(item.line!);
                      if (settings.split && map) setFollow({ line: item.line!, nonce: Date.now(), flash: true });
                    }}
                  >
                    {item.line}줄
                  </button>
                ) : null}
                <span>{item.message}</span>
                {item.fixes?.length ? <QuickFixes item={item} host={fix} readOnly={readOnly} onFix={(label) => editor.current?.applyFix(item, label)} /> : null}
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
          {loaded.isNew ? (
            <>
              새 페이지 <code>{page.path}</code>의 초안이라, 버리면 이 페이지가 없어집니다. 넣은 이미지는 편집 묶음 화면에서 따로 버립니다.
            </>
          ) : (
            <>
              <code>{page.path}</code>에 고친 내용이 사라지고 저장소 파일 그대로 돌아갑니다. 버리기 전의 글은 "지난 상태"에 7일 동안 남습니다.
            </>
          )}
        </p>
      </ConfirmDialog>
      <SnapshotDialog
        open={snapshotsOpen}
        bundleId={bundle.id}
        path={page.path}
        current={text}
        onRestore={(source) => {
          setSnapshotsOpen(false);
          void appStore.snapshot(bundle.id, page.path, editor.current?.getText() ?? text).then(() => {
            editor.current?.setText(source);
            appStore.toast('info', '고른 지난 상태로 되돌렸습니다. 1초 뒤 초안으로 저장됩니다.');
          });
        }}
        onClose={() => setSnapshotsOpen(false)}
      />
      {image ? (
        <ImageDialog
          image={image.prepared}
          url={image.url}
          pageId={fileId}
          defaultDesc={uniqueDesc(fileId, image.prepared.desc, image.prepared.ext, (name) => library.index.assets.has(name))}
          taken={(name) => library.index.assets.has(name)}
          onConfirm={(choice) => void confirmImage(choice)}
          onCancel={() => setImage(null)}
        />
      ) : null}
    </div>
  );
});

/** 검사 항목의 빠른 고침 단추(키보드로도 실행). 단추로 못 고치는 것은 고치는 법만 적습니다. */
function QuickFixes({ item, host, readOnly, onFix }: { item: Diagnostic; host: FixHost; readOnly: boolean; onFix: (label: string) => void }) {
  const { actions, manual } = splitFixes(item, host);
  return (
    <span className="obs-diag-fixes">
      {actions.map((label) => (
        <button key={label} type="button" className="obs-button obs-button-small" aria-disabled={readOnly ? true : undefined} onClick={() => (readOnly ? undefined : onFix(label))}>
          {label}
        </button>
      ))}
      {manual.length ? <span className="obs-hint">고치는 법: {manual.join(', ')}</span> : null}
    </span>
  );
}
