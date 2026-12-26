import { useEffect, useMemo, useState } from 'react';
import { decodeUtf8 } from '../core/bytes.ts';
import { fileIdOf } from '../core/convert/context.ts';
import { reversePage } from '../core/convert/reverse.ts';
import type { ConvertContext, Diagnostic } from '../core/convert/types.ts';
import { localDate } from '../core/edit/export.ts';
import { buildOverlay, type Overlay } from '../core/edit/overlay.ts';
import { draftKind, type Draft, type DraftAsset, type EditBundle } from '../core/edit/types.ts';
import type { KbIndex } from '../core/kb/kb-index.ts';
import type { SourceBundle } from '../core/source/types.ts';
import { useMathCheck, useSourceFiles, type SourceFiles } from './convert-library.ts';
import { checkMermaid, useMermaidCheck } from './mermaid-check.ts';
import { appStore, useAppState } from './store.ts';

// 작업 공간: 지금 기준 원본 묶음 + 지금 편집 묶음의 초안·이미지 초안 = 겹친 색인(정책 V-2).
// 데이터베이스 편집기의 탐색기·읽기 보기·편집기·자동완성이 모두 이 겹친 색인을 봅니다.

export interface Workspace {
  readonly source: SourceBundle;
  readonly files: SourceFiles;
  /** 이 기준 위의 열린 편집 묶음(지금 묶음). 없으면 null */
  readonly bundle: EditBundle | null;
  readonly drafts: readonly Draft[];
  readonly assets: readonly DraftAsset[];
  readonly overlay: Overlay;
  readonly today: string;
  readonly checkMath: ConvertContext['checkMath'] | undefined;
  readonly checkMermaid: ConvertContext['checkMermaid'];
  /** 초안·이미지가 바뀔 때마다 바뀌는 값(미리보기 다시 그리기 신호) */
  readonly stamp: string;
  /** drafts가 어느 때의 초안인지. 저장소의 지금 초안과 같은지는 useDraftsArrived로 봅니다. */
  readonly loadedStamp: string | null;
}

/** 편집 묶음의 초안을 아직 읽는 중인지. 이때는 새로 만든 페이지가 겹친 색인에 없습니다. */
export function draftsLoading(workspace: Workspace | null): boolean {
  return workspace !== null && workspace.bundle !== null && workspace.stamp.startsWith('none:');
}

const NONE: readonly never[] = [];

/** 원본 묶음 파일의 바이트(글·이미지) */
export async function readSourceBytes(source: SourceBundle, path: string): Promise<Uint8Array | undefined> {
  const file = source.files.find((item) => item.path === path);
  return file ? appStore.readFile(file.sha256) : undefined;
}

/** 작업 공간에서 본 파일 바이트: 이미지 초안이 있으면 그것, 지웠으면 없음, 아니면 원본 묶음 */
export async function readWorkspaceBytes(workspace: Pick<Workspace, 'source' | 'assets'>, path: string): Promise<Uint8Array | undefined> {
  const asset = workspace.assets.find((item) => item.path === path);
  if (asset) return asset.deleted ? undefined : asset.data;
  return readSourceBytes(workspace.source, path);
}

export type EditingOrigin = 'draft' | 'original' | 'reverse';

export interface EditingSource {
  readonly text: string;
  readonly origin: EditingOrigin;
  /** 초안의 기준 파일 SHA-256(새 페이지는 null) */
  readonly baseSha256: string | null;
  /** 초안을 시작할 때의 편집 원문(3-way 합치기의 공통 조상) */
  readonly baseSource: string;
  readonly isNew: boolean;
  /** 역변환 알림 */
  readonly notes: readonly Diagnostic[];
}

/**
 * 한 페이지의 편집 원문(정책 2절 "열 때"): 이 묶음의 초안 → 출력 해시가 맞는 보관 원문 → 저장소 파일의 역변환.
 * 저장소에도 초안에도 없으면 null.
 */
export async function editingSourceOf(input: { source: SourceBundle; files: SourceFiles; bundleId: string | null; path: string }): Promise<EditingSource | null> {
  const { source, files, bundleId, path } = input;
  const draft = bundleId ? await appStore.readDraft(bundleId, path) : undefined;
  const fileSha = source.files.find((file) => file.path === path)?.sha256 ?? null;
  if (draft && draftKind(draft) === 'text' && /\.mdx?$/.test(path)) {
    // 로드맵 편집기가 순서만 바꾼 작업 단계 페이지(저장소 글 그대로): 역변환해 편집 원문으로 엽니다. 고치면 페이지 초안이 됩니다.
    const reversed = reversePage(draft.source, { fileId: fileIdOf(path), index: files.library.index });
    return { text: reversed.source, origin: 'draft', baseSha256: draft.baseSha256, baseSource: reversed.source, isNew: draft.isNew, notes: reversed.diagnostics };
  }
  if (draft && draftKind(draft) !== 'delete') {
    return { text: draft.source, origin: 'draft', baseSha256: draft.baseSha256, baseSource: draft.baseSource ?? draft.source, isNew: draft.isNew, notes: [] };
  }
  if (!fileSha) return null;
  const kept = await appStore.readOriginal(path);
  if (kept && kept.outputSha256 === fileSha) return { text: kept.source, origin: 'original', baseSha256: fileSha, baseSource: kept.source, isNew: false, notes: [] };
  const bytes = files.read(path) ?? (await readSourceBytes(source, path));
  if (!bytes) return null;
  const reversed = reversePage(decodeUtf8(bytes, false), { fileId: fileIdOf(path), index: files.library.index });
  return { text: reversed.source, origin: 'reverse', baseSha256: fileSha, baseSource: reversed.source, isNew: false, notes: reversed.diagnostics };
}

/** 편집 묶음의 초안과 이미지가 어느 때의 것인지 */
function draftsStamp(state: Pick<ReturnType<typeof useAppState>, 'drafts' | 'assets'>, bundleId: string): string {
  return [
    bundleId,
    ...state.drafts.filter((draft) => draft.bundleId === bundleId).map((draft) => `${draft.path}@${draft.updatedAt}`),
    ...state.assets.filter((asset) => asset.bundleId === bundleId).map((asset) => `${asset.path}@${asset.updatedAt}`),
  ]
    .sort()
    .join(',');
}

/** 마지막으로 저장한 초안까지 화면의 값에 들어왔는지. 저장한 뒤 초안을 다시 읽는 동안에는 거짓입니다. */
export function useDraftsArrived(bundleId: string | null, loadedStamp: string | null): boolean {
  const state = useAppState();
  return bundleId === null || loadedStamp === draftsStamp(state, bundleId);
}

/** 지금 기준과 편집 묶음의 겹친 색인. 라이브러리를 아직 못 읽었으면 null */
export function useWorkspace(source: SourceBundle | null, kb: KbIndex | null): Workspace | null {
  const state = useAppState();
  const files = useSourceFiles(source);
  const checkMath = useMathCheck(source !== null);
  const [today] = useState(() => localDate(new Date()));
  const bundle = state.bundles.find((item) => item.id === state.activeBundleId && item.status !== 'merged' && source !== null && item.sourceId === source.id) ?? null;
  const stamp = bundle ? draftsStamp(state, bundle.id) : 'none';
  const [loaded, setLoaded] = useState<{ stamp: string; bundleId: string; drafts: readonly Draft[]; assets: readonly DraftAsset[] } | null>(null);
  const bundleId = bundle?.id ?? null;
  useEffect(() => {
    if (!bundleId) return;
    let cancelled = false;
    void Promise.all([appStore.bundleDrafts(bundleId), appStore.bundleAssets(bundleId)]).then(([drafts, assets]) => {
      if (!cancelled) setLoaded({ stamp, bundleId, drafts, assets });
    });
    return () => {
      cancelled = true;
    };
  }, [bundleId, stamp]);
  // 새로 읽는 동안에는 앞서 읽은 초안을 그대로 보여 줍니다(탐색기가 깜박이지 않게).
  const current = bundleId && loaded?.bundleId === bundleId ? loaded : null;
  const drafts = current?.drafts ?? NONE;
  const assets = current?.assets ?? NONE;
  const mermaidVersion = useMermaidCheck(drafts.map((draft) => draft.source));
  const overlay = useMemo(() => {
    if (!files || !kb || !source) return null;
    void mermaidVersion;
    return buildOverlay({ base: { kb, library: files.library, paths: source.files.map((file) => file.path) }, drafts, assets, today, ...(checkMath ? { checkMath } : {}), checkMermaid });
  }, [files, kb, source, drafts, assets, today, checkMath, mermaidVersion]);
  const loadedStamp = current?.stamp ?? null;
  // 화면을 다시 그릴 때마다 새 객체를 주면 로드맵과 분류 체계를 통째로 다시 읽으므로, 내용이 바뀔 때만 새로 만듭니다.
  return useMemo(
    () => (source && files && overlay ? { source, files, bundle, drafts, assets, overlay, today, checkMath, checkMermaid, stamp: `${loadedStamp ?? 'none'}:${mermaidVersion}`, loadedStamp } : null),
    [source, files, bundle, drafts, assets, overlay, today, checkMath, mermaidVersion, loadedStamp],
  );
}
