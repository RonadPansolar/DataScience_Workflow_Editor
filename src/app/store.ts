import { useSyncExternalStore } from 'react';
import {
  exportWorkArchive,
  parseWorkArchive,
  replaceWithWorkArchive,
  type WorkArchiveContent,
} from '../core/archive/work-archive.ts';
import { describeError } from '../core/errors.ts';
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

export type TaskKind = 'github' | 'zip' | 'verify' | 'check-main' | 'archive-export' | 'archive-import';

export interface Task {
  readonly kind: TaskKind;
  readonly label: string;
  readonly progress: LoadProgress | null;
  readonly cancel: (() => void) | null;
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
};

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
    } catch (error) {
      this.set({ ready: true, dbError: describeError(error).title });
    }
    await this.refreshStorage();
  }

  async reload(): Promise<void> {
    const db = this.requireDb();
    const [sources, activeId, target, lastArchiveExportAt] = await Promise.all([
      listSources(db),
      getActiveSourceId(db),
      getSetting(db, 'sourceTarget'),
      getSetting(db, 'lastArchiveExportAt'),
    ]);
    const validActive = activeId && sources.some((source) => source.id === activeId) ? activeId : (sources[0]?.id ?? null);
    this.set({
      sources,
      activeId: validActive,
      target: target ?? { ...DEFAULT_SOURCE_TARGET },
      lastArchiveExportAt: lastArchiveExportAt ?? null,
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

  private progress(progress: LoadProgress): void {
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
    await this.reload();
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
        `작업 보관 파일을 내보냈습니다: ${fileName} (원본 묶음 ${manifest.counts.sources}개, 파일 내용 ${manifest.counts.blobs}개)`,
      );
    } catch (error) {
      this.fail(error, '작업 보관 파일을 내보내지 못했습니다.');
    } finally {
      this.endTask();
    }
  }

  /** 가져올 파일을 검사만 합니다. 바꾸기 전에 화면에서 확인을 받습니다. */
  async inspectArchive(file: File): Promise<WorkArchiveContent | null> {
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
      this.toast('success', `작업 보관 파일을 가져왔습니다(원본 묶음 ${content.sources.length}개).`, { details: content.warnings });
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
