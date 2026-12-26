import { useSyncExternalStore } from 'react';
import {
  exportWorkArchive,
  parseWorkArchive,
  replaceWithWorkArchive,
  type WorkArchiveContent,
} from '../core/archive/work-archive.ts';
import type { ReadChangeBundle } from '../core/bundle/read.ts';
import { bundleFromChangeZip } from '../core/edit/restore.ts';
import {
  applyDraftChanges,
  closeExportedBundle,
  closeMergedBundles,
  createBundle,
  deleteBundle,
  getDraft,
  getOriginal,
  listAssets,
  listBundles,
  listDrafts,
  listSnapshots,
  pruneSnapshots,
  putRestoredBundle,
  rebaseBundle,
  removeAsset,
  removeDraft,
  saveDraft,
  saveSnapshot,
  setActiveBundle,
  setReport,
  updateBundle,
  type DraftChanges,
  type DraftInput,
  type RebaseMerge,
} from '../core/edit/store.ts';
import { draftKey, type CheckReport, type Draft, type DraftAsset, type EditBundle, type KeptOriginal, type Snapshot } from '../core/edit/types.ts';
import { describeError, EditorError } from '../core/errors.ts';
import { compareWithGitHubTree, fetchCommitSha, isFullMatch, loadFromGitHub } from '../core/source/github.ts';
import { loadFromRepoZip } from '../core/source/repo-zip.ts';
import {
  DEFAULT_SOURCE_TARGET,
  formatRepo,
  type LoadedSource,
  type LoadProgress,
  type SourceBundle,
  type SourceTarget,
} from '../core/source/types.ts';
import { openEditorDB, type EditorDB } from '../core/store/db.ts';
import { getStorageStatus, requestPersistentStorage, type StorageStatus } from '../core/store/persist.ts';
import { getSetting, setSetting } from '../core/store/settings.ts';
import {
  deleteSource,
  findMissingContents,
  getActiveSourceId,
  listSources,
  readBlob,
  saveLoadedSource,
  setActiveSource,
  updateVerification,
} from '../core/store/sources.ts';
import { EDITOR_VERSION } from './build-info.ts';
import { saveBytes } from './format.ts';

// 편집기 화면의 상태와 동작을 한곳에 둡니다. React 밖의 작은 저장소이고, 화면은 useAppState로 읽습니다.

export type TaskKind = 'github' | 'zip' | 'verify' | 'check-main' | 'archive-export' | 'archive-import' | 'bundle-export' | 'bundle-import';

/** 화면이 들고 있는 초안 정보(본문은 편집 화면이 따로 읽음) */
export type DraftInfo = Pick<Draft, 'key' | 'bundleId' | 'path' | 'updatedAt' | 'isNew' | 'baseSha256' | 'kind' | 'renamedFrom'>;

/** 화면이 들고 있는 이미지 초안 정보(바이트는 따로 읽음) */
export type AssetInfo = Pick<DraftAsset, 'key' | 'bundleId' | 'path' | 'updatedAt' | 'deleted' | 'size' | 'type' | 'baseSha256' | 'renamedFrom'>;

/** 오래 걸리는 일의 지금 단계(로드맵 편집기 정책안 18.6). steps가 있으면 그 목록을 단계 목록으로 보입니다. */
export interface TaskProgress {
  readonly step: string;
  readonly done?: number;
  readonly total?: number;
  readonly steps?: readonly { readonly step: string; readonly label: string }[];
}

export interface Task {
  readonly kind: TaskKind;
  readonly label: string;
  readonly progress: TaskProgress | null;
  readonly cancel: (() => void) | null;
}

/** runTask가 일에 넘기는 것: 취소 신호와 진행 알리기 */
export interface TaskContext {
  readonly signal: AbortSignal;
  progress(progress: TaskProgress): void;
}

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface Toast {
  readonly id: number;
  readonly tone: ToastTone;
  readonly text: string;
  readonly details: readonly string[];
  readonly action: { readonly label: string; readonly run: () => void } | null;
}

export interface LoadResult {
  readonly ok: boolean;
  readonly via: 'github' | 'zip';
  readonly title: string;
  readonly details: readonly string[];
  readonly bundleId: string | null;
}

export interface AppState {
  readonly ready: boolean;
  readonly dbError: string | null;
  readonly sources: readonly SourceBundle[];
  readonly activeId: string | null;
  readonly target: SourceTarget;
  readonly storage: StorageStatus | null;
  readonly online: boolean;
  readonly latestMain: { readonly commit: string; readonly checkedAt: string; readonly repo: string; readonly ref: string } | null;
  readonly lastArchiveExportAt: string | null;
  readonly task: Task | null;
  readonly lastLoad: LoadResult | null;
  readonly toasts: readonly Toast[];
  readonly versionChanged: boolean;
  /** 편집 묶음(정책 12.1), 새것부터 */
  readonly bundles: readonly EditBundle[];
  readonly activeBundleId: string | null;
  readonly drafts: readonly DraftInfo[];
  readonly assets: readonly AssetInfo[];
}

const MAX_TOASTS = 3;

const initialState: AppState = {
  ready: false,
  dbError: null,
  sources: [],
  activeId: null,
  target: { ...DEFAULT_SOURCE_TARGET },
  storage: null,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  latestMain: null,
  lastArchiveExportAt: null,
  task: null,
  lastLoad: null,
  toasts: [],
  versionChanged: false,
  bundles: [],
  activeBundleId: null,
  drafts: [],
  assets: [],
};

function draftInfo(draft: Draft): DraftInfo {
  return {
    key: draft.key,
    bundleId: draft.bundleId,
    path: draft.path,
    updatedAt: draft.updatedAt,
    isNew: draft.isNew,
    baseSha256: draft.baseSha256,
    ...(draft.kind ? { kind: draft.kind } : {}),
    ...(draft.renamedFrom ? { renamedFrom: draft.renamedFrom } : {}),
  };
}

function assetInfo(asset: DraftAsset): AssetInfo {
  return {
    key: asset.key,
    bundleId: asset.bundleId,
    path: asset.path,
    updatedAt: asset.updatedAt,
    deleted: asset.deleted,
    size: asset.size,
    type: asset.type,
    baseSha256: asset.baseSha256,
    ...(asset.renamedFrom ? { renamedFrom: asset.renamedFrom } : {}),
  };
}

class AppStore {
  private state: AppState = initialState;
  private readonly listeners = new Set<() => void>();
  private db: EditorDB | null = null;
  private started = false;
  private persistenceAsked = false;
  private toastSeq = 0;

  getState = (): AppState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private requireDb(): EditorDB {
    if (!this.db) throw new Error(this.state.dbError ?? '브라우저 저장소가 아직 열리지 않았습니다.');
    return this.db;
  }

  private markOpened: () => void = () => undefined;
  /** 원문 보관소를 연 뒤(실패해도) 풀립니다. 열리기 전에 누른 불러오기가 실패하지 않게 기다립니다. */
  private readonly opened = new Promise<void>((resolve) => {
    this.markOpened = resolve;
  });

  /** 원문 보관소가 열릴 때까지 기다립니다(앱 시작 직후 바로 불러올 때). */
  async whenOpened(): Promise<void> {
    await this.opened;
  }

  // ---------- 시작 ----------

  async init(): Promise<void> {
    if (this.started) return;
    this.started = true;
    window.addEventListener('online', () => this.set({ online: true }));
    window.addEventListener('offline', () => this.set({ online: false }));
    try {
      this.db = await openEditorDB({ onVersionChange: () => this.set({ versionChanged: true }) });
      await this.reload();
      this.set({ ready: true });
      void pruneSnapshots(this.db).catch(() => undefined);
    } catch (error) {
      this.set({ ready: true, dbError: describeError(error).title });
    }
    this.markOpened();
    await this.refreshStorage();
  }

  async reload(): Promise<void> {
    const db = this.requireDb();
    const [sources, activeId, target, lastArchiveExportAt, bundles, activeBundleId, drafts, assets] = await Promise.all([
      listSources(db),
      getActiveSourceId(db),
      getSetting(db, 'sourceTarget'),
      getSetting(db, 'lastArchiveExportAt'),
      listBundles(db),
      getSetting(db, 'activeBundleId'),
      db.getAll('drafts'),
      db.getAll('assets'),
    ]);
    const validActive = activeId && sources.some((source) => source.id === activeId) ? activeId : (sources[0]?.id ?? null);
    this.set({
      sources,
      activeId: validActive,
      target: target ?? { ...DEFAULT_SOURCE_TARGET },
      lastArchiveExportAt: lastArchiveExportAt ?? null,
      bundles,
      activeBundleId: activeBundleId && bundles.some((bundle) => bundle.id === activeBundleId) ? activeBundleId : null,
      drafts: drafts.map(draftInfo),
      assets: assets.map(assetInfo),
    });
  }

  async refreshStorage(): Promise<void> {
    this.set({ storage: await getStorageStatus() });
  }

  // ---------- 알림 ----------

  toast(tone: ToastTone, text: string, options: { details?: readonly string[]; action?: Toast['action'] } = {}): number {
    const id = ++this.toastSeq;
    const toast: Toast = { id, tone, text, details: options.details ?? [], action: options.action ?? null };
    this.set({ toasts: [...this.state.toasts, toast].slice(-MAX_TOASTS) });
    return id;
  }

  dismissToast(id: number): void {
    this.set({ toasts: this.state.toasts.filter((toast) => toast.id !== id) });
  }

  private fail(error: unknown, prefix?: string): void {
    const { title, details } = describeError(error);
    this.toast('error', prefix ? `${prefix} ${title}` : title, { details });
  }

  // ---------- 불러오기 ----------

  private beginTask(kind: TaskKind, label: string, cancel: (() => void) | null = null): boolean {
    if (this.state.task) {
      this.toast('warning', `${this.state.task.label} 중입니다. 끝난 뒤에 다시 시도하세요.`);
      return false;
    }
    this.set({ task: { kind, label, progress: null, cancel } });
    return true;
  }

  private progress(progress: TaskProgress | LoadProgress): void {
    if (this.state.task) this.set({ task: { ...this.state.task, progress } });
  }

  private endTask(): void {
    this.set({ task: null });
  }

  async setTarget(target: SourceTarget): Promise<void> {
    await setSetting(this.requireDb(), 'sourceTarget', target);
    this.set({ target });
  }

  async loadFromGitHub(target: SourceTarget = this.state.target): Promise<void> {
    const controller = new AbortController();
    await this.whenOpened();
    if (!this.beginTask('github', 'GitHub에서 불러오기', () => controller.abort())) return;
    try {
      const loaded = await loadFromGitHub({
        repo: { owner: target.owner, name: target.name },
        ref: target.ref,
        signal: controller.signal,
        onProgress: (progress) => this.progress(progress),
      });
      await this.storeLoaded(loaded, 'github');
      this.set({
        latestMain: {
          commit: loaded.bundle.commit!,
          checkedAt: loaded.bundle.loadedAt,
          repo: formatRepo(loaded.bundle.repo),
          ref: target.ref,
        },
      });
    } catch (error) {
      const { title, details } = describeError(error);
      this.set({ lastLoad: { ok: false, via: 'github', title, details, bundleId: null } });
      this.toast('error', title, { details });
    } finally {
      this.endTask();
    }
    if (this.state.lastLoad?.ok) void this.ensurePersistence();
  }

  async loadFromZip(file: File): Promise<void> {
    await this.whenOpened();
    if (!this.beginTask('zip', '저장소 zip 열기')) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const target = this.state.target;
      const loaded = await loadFromRepoZip(bytes, {
        fileName: file.name,
        expectedRepo: { owner: target.owner, name: target.name },
        onProgress: (progress) => this.progress(progress),
      });
      await this.storeLoaded(loaded, 'zip');
    } catch (error) {
      const { title, details } = describeError(error);
      this.set({ lastLoad: { ok: false, via: 'zip', title, details, bundleId: null } });
      this.toast('error', title, { details });
    } finally {
      this.endTask();
    }
    if (this.state.lastLoad?.ok) void this.ensurePersistence();
  }

  private async storeLoaded(loaded: LoadedSource, via: 'github' | 'zip'): Promise<void> {
    const db = this.requireDb();
    await saveLoadedSource(db, loaded);
    // 내보낸 출력이 모두 들어온 main이면 편집 묶음을 "합쳐짐"으로 닫습니다(정책 12.1).
    const merged = await closeMergedBundles(db, loaded.bundle);
    await this.reload();
    for (const item of merged) {
      this.toast('success', `main에 합쳐진 편집 묶음("${item.name}")을 닫았습니다. 보관 원문을 "반영됨"으로 확정했습니다.`);
    }
    const { bundle } = loaded;
    const verified = bundle.verification.method === 'git-tree';
    const title = verified
      ? `파일 ${bundle.files.length}개를 불러왔고, 모두 GitHub 트리의 해시와 같습니다.`
      : `파일 ${bundle.files.length}개를 열었습니다.`;
    this.set({ lastLoad: { ok: true, via, title, details: bundle.warnings, bundleId: bundle.id } });
    this.toast('success', title, { details: bundle.warnings });
    await this.refreshStorage();
  }

  /**
   * 처음 저장한 뒤 한 번 영구 저장을 요청합니다(데이터베이스 편집기 정책 12.2).
   * Firefox는 허락을 묻는 창을 띄우고 답할 때까지 기다리므로, 불러오기 작업과 따로 돌립니다.
   */
  private async ensurePersistence(): Promise<void> {
    if (this.persistenceAsked) return;
    this.persistenceAsked = true;
    try {
      const db = this.requireDb();
      const already = await getSetting(db, 'persistence');
      if (!already) {
        await setSetting(db, 'persistence', { requestedAt: new Date().toISOString(), granted: null });
        const granted = await requestPersistentStorage();
        await setSetting(db, 'persistence', { requestedAt: new Date().toISOString(), granted });
      }
    } catch {
      // 요청을 못 해도 저장은 그대로 됩니다. 상태 표시줄이 임시 저장소임을 알립니다.
    }
    await this.refreshStorage();
  }

  async requestPersistence(): Promise<void> {
    const granted = await requestPersistentStorage();
    if (this.db) await setSetting(this.db, 'persistence', { requestedAt: new Date().toISOString(), granted });
    await this.refreshStorage();
    if (granted) this.toast('success', '브라우저가 영구 저장을 허락했습니다. 저장 공간이 모자라도 지우지 않습니다.');
    else this.toast('warning', '브라우저가 영구 저장을 허락하지 않았습니다. 작업 보관 파일을 자주 내보내 두세요.');
  }

  cancelTask(): void {
    this.state.task?.cancel?.();
  }

  /** 오래 걸리는 일을 하나씩 돌립니다. 실패하면 알림을 띄우고 null을 돌려줍니다. */
  async runTask<T>(kind: TaskKind, label: string, run: (context: TaskContext) => Promise<T>, failPrefix?: string, options: { readonly cancellable?: boolean } = {}): Promise<T | null> {
    const controller = new AbortController();
    if (!this.beginTask(kind, label, options.cancellable ? () => controller.abort() : null)) return null;
    try {
      return await run({ signal: controller.signal, progress: (progress) => this.progress(progress) });
    } catch (error) {
      if (controller.signal.aborted) this.toast('info', `취소했습니다: ${label}`);
      else this.fail(error, failPrefix);
      return null;
    } finally {
      this.endTask();
    }
  }

  get database(): EditorDB {
    return this.requireDb();
  }

  // ---------- 편집 묶음과 초안(정책 12.1, 12.2) ----------

  /** 새 편집 묶음을 지금 기준 원본 묶음 위에 만들고 지금 묶음으로 정합니다. */
  async createEditBundle(name: string, summary: string): Promise<EditBundle | null> {
    const source = this.state.sources.find((item) => item.id === this.state.activeId);
    try {
      if (!source) throw new EditorError('edit.blocked', '먼저 라이브러리를 불러오세요. 편집 묶음은 불러온 기준 위에 만듭니다.');
      const bundle = await createBundle(this.requireDb(), { name, summary, source });
      await this.reload();
      this.toast('success', `편집 묶음("${bundle.name}")을 만들었습니다. 이제 고친 페이지는 이 묶음의 초안으로 저장됩니다.`);
      return bundle;
    } catch (error) {
      this.fail(error, '편집 묶음을 만들지 못했습니다.');
      return null;
    }
  }

  async updateEditBundle(id: string, patch: { name?: string; summary?: string; prNumber?: number | null }): Promise<boolean> {
    try {
      await updateBundle(this.requireDb(), id, patch);
      await this.reload();
      return true;
    } catch (error) {
      this.fail(error, '편집 묶음을 고치지 못했습니다.');
      return false;
    }
  }

  /** Pull Request가 합쳐진 묶음을 "합쳐짐"으로 닫습니다(main이 그 뒤로 더 바뀌어 저절로 알아보지 못할 때). */
  async closeMergedBundle(id: string): Promise<void> {
    try {
      const closed = await closeExportedBundle(this.requireDb(), id);
      await this.reload();
      if (closed) this.toast('success', `편집 묶음("${closed.name}")을 "합쳐짐"으로 닫았습니다. 새로 고치려면 새 편집 묶음을 만드세요.`);
      else this.toast('warning', '내보낸 뒤에 다시 고친 묶음이라 닫지 않았습니다.');
    } catch (error) {
      this.fail(error, '편집 묶음을 닫지 못했습니다.');
    }
  }

  async selectBundle(id: string | null): Promise<void> {
    try {
      await setActiveBundle(this.requireDb(), id);
      await this.reload();
    } catch (error) {
      this.fail(error);
    }
  }

  /** 편집 묶음과 그 초안을 지웁니다(정책 12.1 "버릴 때", 확인은 화면에서 받음). */
  async discardBundle(id: string): Promise<void> {
    const bundle = this.state.bundles.find((item) => item.id === id);
    try {
      await deleteBundle(this.requireDb(), id);
      await this.reload();
      this.toast('info', `편집 묶음("${bundle?.name ?? id}")과 그 초안을 지웠습니다.`);
    } catch (error) {
      this.fail(error);
    }
  }

  /**
   * 기준을 새로 불러온 원본 묶음으로 옮깁니다(정책 12.3). merged는 main에서 바뀐 페이지의 3-way 합치기 결과입니다
   * (src/app/edit-actions.ts의 rebaseWithMerge가 구함).
   */
  async rebaseEditBundle(id: string, targetId: string, options: { acceptConflicts?: boolean; merged?: ReadonlyMap<string, RebaseMerge> } = {}): Promise<boolean> {
    const target = this.state.sources.find((item) => item.id === targetId);
    try {
      if (!target) throw new EditorError('store.missing', '옮겨 갈 원본 묶음을 찾지 못했습니다.');
      const { conflicts, merged, unresolved } = await rebaseBundle(this.requireDb(), id, target, options);
      await this.reload();
      const clashing = conflicts.filter((path) => !merged.includes(path) && !unresolved.includes(path));
      const details = [
        ...merged.map((path) => `저절로 합침: ${path}`),
        ...clashing.map((path) => `겹치는 곳에 충돌 표시를 넣음: ${path}`),
        ...unresolved.map((path) => `손으로 맞출 것: ${path}`),
      ];
      const commit = target.commit ? target.commit.slice(0, 7) : '새 묶음';
      if (conflicts.length === 0) this.toast('success', `기준을 ${commit}으로 옮겼습니다. main에서 바뀐 이 묶음의 파일은 없습니다.`);
      else if (clashing.length === 0 && unresolved.length === 0) this.toast('success', `기준을 ${commit}으로 옮기고 main에서 바뀐 파일 ${merged.length}개를 저절로 합쳤습니다.`, { details });
      else
        this.toast('warning', `기준을 ${commit}으로 옮겼습니다. 파일 ${clashing.length + unresolved.length}개는 겹치는 곳이 있어 편집에서 고쳐야 내보낼 수 있습니다.`, {
          details,
        });
      return true;
    } catch (error) {
      this.fail(error, '기준을 옮기지 못했습니다.');
      return false;
    }
  }

  /** 초안 저장(자동 저장이 부름). 실패하면 알림을 띄우고 예외를 다시 던집니다. */
  async saveDraft(input: DraftInput): Promise<Draft> {
    try {
      const draft = await saveDraft(this.requireDb(), input);
      const drafts = [...this.state.drafts.filter((item) => item.key !== draft.key), draftInfo(draft)];
      const bundles = this.state.bundles.map((item) =>
        item.id === draft.bundleId ? { ...item, updatedAt: draft.updatedAt, status: item.status === 'exported' ? ('editing' as const) : item.status } : item,
      );
      this.set({ drafts, bundles });
      return draft;
    } catch (error) {
      this.fail(error, '초안을 저장하지 못했습니다.');
      throw error;
    }
  }

  async discardDraft(bundleId: string, path: string): Promise<void> {
    try {
      await removeDraft(this.requireDb(), bundleId, path);
      this.set({ drafts: this.state.drafts.filter((item) => !(item.bundleId === bundleId && item.path === path)) });
    } catch (error) {
      this.fail(error);
    }
  }

  async readDraft(bundleId: string, path: string): Promise<Draft | undefined> {
    return getDraft(this.requireDb(), bundleId, path);
  }

  async bundleDrafts(bundleId: string): Promise<Draft[]> {
    return listDrafts(this.requireDb(), bundleId);
  }

  async bundleAssets(bundleId: string): Promise<DraftAsset[]> {
    return listAssets(this.requireDb(), bundleId);
  }

  async readDraftAsset(bundleId: string, path: string): Promise<DraftAsset | undefined> {
    return this.requireDb().get('assets', draftKey(bundleId, path));
  }

  /**
   * 여러 파일을 한 번에 바꿉니다(새 페이지, id 바꾸기, 폴더 옮기기, 지우기, 이미지 넣기). 실패하면 알리고 false.
   * 바뀐 초안 목록을 다시 읽습니다.
   */
  async applyChanges(bundleId: string, changes: DraftChanges, failTitle = '바꾸지 못했습니다.'): Promise<boolean> {
    try {
      await applyDraftChanges(this.requireDb(), bundleId, changes);
      await this.reload();
      return true;
    } catch (error) {
      this.fail(error, failTitle);
      return false;
    }
  }

  async discardAsset(bundleId: string, path: string): Promise<void> {
    try {
      await removeAsset(this.requireDb(), bundleId, path);
      this.set({ assets: this.state.assets.filter((item) => !(item.bundleId === bundleId && item.path === path)) });
    } catch (error) {
      this.fail(error);
    }
  }

  /** 스냅숏(정책 12.2 "5분마다"). 실패해도 편집을 막지 않습니다. */
  async snapshot(bundleId: string, path: string, source: string): Promise<Snapshot | null> {
    try {
      return await saveSnapshot(this.requireDb(), { bundleId, path, source });
    } catch {
      return null;
    }
  }

  async snapshots(bundleId: string, path: string): Promise<Snapshot[]> {
    return listSnapshots(this.requireDb(), bundleId, path);
  }

  async readOriginal(path: string): Promise<KeptOriginal | undefined> {
    return getOriginal(this.requireDb(), path);
  }

  async setBundleReport(id: string, report: CheckReport): Promise<void> {
    await setReport(this.requireDb(), id, report);
    await this.reload();
  }

  /**
   * 검사를 마친 반영 zip을 편집 묶음으로 다시 가져옵니다(정책 12.9 "다시 가져오기").
   * 기준 커밋의 원본 묶음이 있어야 합니다. 없으면 그 커밋을 불러오라고 알립니다.
   */
  async restoreChangeZip(read: ReadChangeBundle): Promise<EditBundle | null> {
    const { manifest } = read;
    const source = this.state.sources.find(
      (item) => item.commit === manifest.base.commit && `${item.repo.owner}/${item.repo.name}` === manifest.base.repo,
    );
    if (!source) {
      const [owner = '', name = ''] = manifest.base.repo.split('/');
      this.toast('warning', `이 반영 zip의 기준 커밋(${manifest.base.commit.slice(0, 7)})을 먼저 불러와야 편집 묶음으로 가져올 수 있습니다.`, {
        action: { label: '그 커밋 불러오기', run: () => void this.loadFromGitHub({ owner, name, ref: manifest.base.commit }) },
      });
      return null;
    }
    try {
      const { bundle, drafts, assets, skipped } = bundleFromChangeZip(read, source.id);
      const result = await putRestoredBundle(this.requireDb(), bundle, drafts, assets);
      await this.reload();
      if (result.existed) this.toast('info', `같은 편집 묶음("${result.bundle.name}")이 이미 있어 그 묶음을 지금 묶음으로 골랐습니다.`);
      else
        this.toast('success', `편집 묶음("${bundle.name}")을 가져왔습니다(초안 ${drafts.length}개, 이미지 ${assets.length}개).`, {
          details: skipped.map((path) => `편집 원문이 없어 초안으로 만들지 않음: ${path}`),
        });
      return result.bundle;
    } catch (error) {
      this.fail(error, '편집 묶음으로 가져오지 못했습니다.');
      return null;
    }
  }

  // ---------- 원본 묶음 ----------

  async setActive(id: string): Promise<void> {
    try {
      await setActiveSource(this.requireDb(), id);
      await this.reload();
      this.toast('info', '이 원본 묶음을 기준으로 정했습니다.');
    } catch (error) {
      this.fail(error);
    }
  }

  async removeSource(id: string): Promise<void> {
    try {
      await deleteSource(this.requireDb(), id);
      await this.reload();
      this.toast('info', '원본 묶음을 지웠습니다.');
    } catch (error) {
      this.fail(error);
    }
  }

  async readFile(sha256: string): Promise<Uint8Array | undefined> {
    return readBlob(this.requireDb(), sha256);
  }

  async missingContents(bundle: SourceBundle): Promise<string[]> {
    return findMissingContents(this.requireDb(), bundle);
  }

  /** 기준 커밋의 GitHub 트리와 파일 해시를 대조합니다. API 1번. */
  async verifySource(id: string): Promise<void> {
    const bundle = this.state.sources.find((source) => source.id === id);
    if (!bundle) return;
    if (!this.beginTask('verify', 'GitHub 트리와 대조')) return;
    try {
      const comparison = await compareWithGitHubTree(bundle);
      if (isFullMatch(comparison)) {
        await updateVerification(this.requireDb(), id, {
          method: 'git-tree',
          checkedAt: new Date().toISOString(),
          matched: comparison.matched,
          total: comparison.total,
        });
        await this.reload();
        this.toast('success', `파일 ${comparison.total}개가 모두 GitHub 트리의 해시와 같습니다.`);
      } else {
        const details = [
          ...comparison.mismatched.map((path) => `내용이 다름: ${path}`),
          ...comparison.missing.map((path) => `묶음에 없음: ${path}`),
          ...comparison.extra.map((path) => `저장소에 없음: ${path}`),
        ];
        this.toast('error', `GitHub 트리와 다른 파일이 ${details.length}개 있습니다. 이 묶음을 기준으로 쓰지 마세요.`, {
          details: details.slice(0, 20),
        });
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.endTask();
    }
  }

  /** 기준 저장소 브랜치의 최신 커밋을 확인합니다. API 1번. */
  async checkLatestMain(): Promise<void> {
    const target = this.state.target;
    if (!this.beginTask('check-main', `최신 ${target.ref} 확인`)) return;
    try {
      const commit = await fetchCommitSha({ owner: target.owner, name: target.name }, target.ref);
      this.set({
        latestMain: { commit, checkedAt: new Date().toISOString(), repo: `${target.owner}/${target.name}`, ref: target.ref },
      });
      const active = this.state.sources.find((source) => source.id === this.state.activeId);
      if (active?.commit === commit) this.toast('success', `기준 묶음이 최신 ${target.ref}(${commit.slice(0, 7)})와 같습니다.`);
      else
        this.toast('warning', `새 ${target.ref}(${commit.slice(0, 7)})가 있습니다. 다시 불러오면 기준이 바뀝니다.`, {
          action: { label: '다시 불러오기', run: () => void this.loadFromGitHub(target) },
        });
    } catch (error) {
      this.fail(error);
    } finally {
      this.endTask();
    }
  }

  // ---------- 작업 보관 파일 ----------

  async exportArchive(): Promise<void> {
    if (!this.beginTask('archive-export', '작업 보관 파일 내보내기')) return;
    try {
      const db = this.requireDb();
      const now = new Date();
      const { bytes, fileName, manifest } = await exportWorkArchive(db, EDITOR_VERSION, now);
      saveBytes(bytes, fileName);
      await setSetting(db, 'lastArchiveExportAt', now.toISOString());
      await this.reload();
      this.toast(
        'success',
        `작업 보관 파일을 내보냈습니다: ${fileName} (원본 묶음 ${manifest.counts.sources}개, 편집 묶음 ${manifest.counts.bundles ?? 0}개, 초안 ${manifest.counts.drafts ?? 0}개)`,
      );
    } catch (error) {
      this.fail(error, '작업 보관 파일을 내보내지 못했습니다.');
    } finally {
      this.endTask();
    }
  }

  /** 가져올 파일을 검사만 합니다. 바꾸기 전에 화면에서 확인을 받습니다. */
  async inspectArchive(file: File): Promise<WorkArchiveContent | null> {
    await this.whenOpened();
    if (!this.beginTask('archive-import', '작업 보관 파일 검사')) return null;
    try {
      return await parseWorkArchive(new Uint8Array(await file.arrayBuffer()), EDITOR_VERSION);
    } catch (error) {
      this.fail(error);
      return null;
    } finally {
      this.endTask();
    }
  }

  async importArchive(content: WorkArchiveContent): Promise<boolean> {
    if (!this.beginTask('archive-import', '작업 보관 파일 가져오기')) return false;
    try {
      await replaceWithWorkArchive(this.requireDb(), content);
      await this.reload();
      this.toast('success', `작업 보관 파일을 가져왔습니다(원본 묶음 ${content.sources.length}개, 편집 묶음 ${content.bundles.length}개, 초안 ${content.drafts.length}개, 이미지 ${content.assets.length}개).`, {
        details: content.warnings,
      });
      return true;
    } catch (error) {
      this.fail(error, '작업 보관 파일을 가져오지 못했습니다.');
      return false;
    } finally {
      this.endTask();
    }
  }
}

export const appStore = new AppStore();

export function useAppState(): AppState {
  return useSyncExternalStore(appStore.subscribe, appStore.getState, appStore.getState);
}

export function useActiveSource(): SourceBundle | null {
  const state = useAppState();
  return state.sources.find((source) => source.id === state.activeId) ?? null;
}
