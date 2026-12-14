import { useEffect, useState } from 'react';
import { decodeUtf8 } from '../core/bytes.ts';
import { readChangeBundle } from '../core/bundle/read.ts';
import { fileIdOf } from '../core/convert/context.ts';
import { reversePage } from '../core/convert/reverse.ts';
import { CONVERTER_VERSION } from '../core/convert/types.ts';
import { exportBundle, exportedFiles, localDate, planBundle, type BundlePlan } from '../core/edit/export.ts';
import { checkMainForBundle } from '../core/edit/main-check.ts';
import { merge3 } from '../core/edit/merge.ts';
import { buildOverlay } from '../core/edit/overlay.ts';
import { readCheckReport } from '../core/edit/restore.ts';
import { rebaseConflicts, recordExport, type RebaseMerge } from '../core/edit/store.ts';
import { draftKind, type EditBundle } from '../core/edit/types.ts';
import { describeError, EditorError } from '../core/errors.ts';
import { fetchPullRequestForBranch, type PullRequestInfo } from '../core/source/github.ts';
import type { SourceBundle } from '../core/source/types.ts';
import { EDITOR_VERSION } from './build-info.ts';
import { getSourceFiles, loadMathCheck } from './convert-library.ts';
import { saveBytes } from './format.ts';
import { getLibraryData } from './library-data.ts';
import { checkMermaid, mermaidBlocks, prepareMermaid } from './mermaid-check.ts';
import { appStore, useAppState } from './store.ts';
import { readSourceBytes } from './workspace.ts';

// 편집 묶음의 내보내기·검사 보고서·Pull Request 찾기(데이터베이스 편집기 정책 12.1, 12.9~12.11).
// 변환기를 쓰므로 편집 화면과 편집 묶음 화면(처음 열 때 내려받음)에서만 부릅니다.

export function bundleSource(bundle: EditBundle): SourceBundle | null {
  return appStore.getState().sources.find((source) => source.id === bundle.sourceId) ?? null;
}

/** 내보내기 전 검사(변환과 규칙 검사, 이미지 검사). 원본 묶음이 없으면 null */
/**
 * 쓰지 않게 된 이미지(정책 A-16)를 같은 편집 묶음에서 지웁니다. 이 묶음이 새로 더한 이미지면 그 초안을 버리고,
 * 저장소에 있는 이미지면 지우기 초안을 둡니다.
 */
export async function deleteUnusedImage(bundle: EditBundle, path: string): Promise<boolean> {
  const source = bundleSource(bundle);
  const file = source?.files.find((item) => item.path === path);
  if (!file) {
    await appStore.discardAsset(bundle.id, path);
    appStore.toast('info', `새로 넣은 이미지 ${path.split('/').pop()!}을 버렸습니다.`);
    return true;
  }
  const ok = await appStore.applyChanges(
    bundle.id,
    { assets: [{ bundleId: bundle.id, path, data: new Uint8Array(0), type: 'application/octet-stream', baseSha256: file.sha256, deleted: true }] },
    '이미지를 지우지 못했습니다.',
  );
  if (ok) appStore.toast('info', `${path.split('/').pop()!}을 지우기로 이 편집 묶음에 담았습니다. 바뀐 파일 표에서 그 초안을 버리면 되돌립니다.`);
  return ok;
}

export async function planEditBundle(bundle: EditBundle): Promise<BundlePlan | null> {
  const source = bundleSource(bundle);
  if (!source) return null;
  const [files, checkMath, drafts, assets, data] = await Promise.all([
    getSourceFiles(source),
    loadMathCheck(),
    appStore.bundleDrafts(bundle.id),
    appStore.bundleAssets(bundle.id),
    getLibraryData(source),
  ]);
  // Mermaid는 비동기로 읽으므로 변환 전에 검사해 둡니다(B-33). 내려받지 못하면 검사 없이 갑니다.
  await prepareMermaid(drafts.flatMap((draft) => (draftKind(draft) === 'page' ? mermaidBlocks(draft.source) : []))).catch(() => false);
  const today = localDate(new Date());
  const overlay = buildOverlay({ base: { kb: data.kb, library: files.library, paths: source.files.map((file) => file.path) }, drafts, assets, today, checkMath, checkMermaid });
  return planBundle({
    drafts,
    assets,
    source,
    read: (path) => files.read(path) ?? readSourceBytes(source, path),
    library: overlay.library,
    today,
    checkMath,
    checkMermaid,
  });
}

export type PlanState = { readonly status: 'loading' } | { readonly status: 'ready'; readonly plan: BundlePlan } | { readonly status: 'error'; readonly message: string };

/** 묶음의 초안이 바뀔 때마다 내보내기 전 검사를 다시 합니다. */
export function useBundlePlan(bundle: EditBundle | null): PlanState | null {
  const { drafts, sources } = useAppState();
  const { assets } = useAppState();
  const stamp = bundle
    ? `${bundle.id}:${bundle.sourceId}:${[...drafts, ...assets]
        .filter((item) => item.bundleId === bundle.id)
        .map((item) => `${item.path}@${item.updatedAt}`)
        .join(',')}:${sources.some((source) => source.id === bundle.sourceId)}`
    : null;
  const [state, setState] = useState<{ stamp: string; value: PlanState } | null>(null);
  useEffect(() => {
    if (!bundle || !stamp) return;
    let cancelled = false;
    planEditBundle(bundle).then(
      (plan) => {
        if (!cancelled) setState({ stamp, value: plan ? { status: 'ready', plan } : { status: 'error', message: '이 묶음의 기준 원본 묶음이 이 브라우저에 없습니다. 기준 커밋을 다시 불러오세요.' } });
      },
      (error: unknown) => {
        if (!cancelled) setState({ stamp, value: { status: 'error', message: describeError(error).title } });
      },
    );
    return () => {
      cancelled = true;
    };
    // stamp가 묶음과 초안의 바뀜을 모두 담습니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);
  if (!bundle) return null;
  return state?.stamp === stamp ? state.value : { status: 'loading' };
}

/**
 * 반영 zip(applicable) 또는 검토용 zip을 내려받습니다.
 * 반영 zip은 내보내기 직전에 최신 main을 확인하고(로드맵 편집기 정책안 18.1), 만든 zip을 다시 읽어 검사한 뒤 내려받습니다.
 */
export async function exportEditBundle(bundleId: string, applicable: boolean): Promise<boolean> {
  const result = await appStore.runTask(
    'bundle-export',
    applicable ? '반영 zip 내보내기' : '검토용 zip 내보내기',
    async () => {
      const bundle = appStore.getState().bundles.find((item) => item.id === bundleId);
      if (!bundle) throw new EditorError('store.missing', '그 편집 묶음을 찾지 못했습니다.');
      if (bundle.status === 'merged') throw new EditorError('edit.closed', '이미 main에 합쳐진 편집 묶음입니다. 새 편집 묶음을 만드세요.');
      const source = bundleSource(bundle);
      if (!source) throw new EditorError('edit.blocked', '이 묶음의 기준 원본 묶음이 이 브라우저에 없습니다. 기준 커밋을 다시 불러온 뒤 내보내세요.');
      const plan = await planEditBundle(bundle);
      if (!plan) throw new EditorError('edit.blocked', '기준 원본 묶음을 읽지 못했습니다.');
      let mainNote: string | null = null;
      if (applicable && plan.files.length > 0 && plan.checks.errors === 0) {
        try {
          const check = await checkMainForBundle(source, plan.files, { ref: bundle.ref ?? appStore.getState().target.ref });
          if (check.conflicts.length > 0) {
            throw new EditorError(
              'edit.blocked',
              `기준 커밋 뒤에 main에서 이 묶음의 파일 ${check.conflicts.length}개가 바뀌었습니다. 최신 main을 불러와 기준을 옮기고 초안을 맞춘 뒤 내보내세요.`,
              { details: check.conflicts },
            );
          }
          if (check.moved) mainNote = `main이 ${check.latest.slice(0, 7)}로 앞서 있지만 이 묶음의 파일은 바뀌지 않았습니다.`;
        } catch (error) {
          if (error instanceof EditorError && error.code === 'edit.blocked') throw error;
          mainNote = `최신 main을 확인하지 못했습니다(${describeError(error).title}). 적용할 때 적용 도구가 충돌을 다시 확인합니다.`;
        }
      }
      const written = await exportBundle({ bundle, plan, source, editorVersion: EDITOR_VERSION, applicable });
      // 내려받기 전에 만든 zip을 받는 쪽과 같은 검사로 다시 읽습니다.
      await readChangeBundle(written.bytes, EDITOR_VERSION);
      saveBytes(written.bytes, written.fileName);
      if (written.manifest.applicable) {
        await recordExport(appStore.database, bundle, {
          branch: written.manifest.branch,
          files: exportedFiles(written.manifest.files),
          originals: plan.originals,
          converter: CONVERTER_VERSION,
        });
        await appStore.reload();
      }
      return { written, mainNote };
    },
    applicable ? '반영 zip을 만들지 못했습니다.' : '검토용 zip을 만들지 못했습니다.',
  );
  if (!result) return false;
  const { written, mainNote } = result;
  appStore.toast(
    written.manifest.applicable ? 'success' : 'info',
    written.manifest.applicable
      ? `반영 zip을 내려받았습니다: ${written.fileName}. Claude 세션에 적용을 맡기거나 GitHub 웹으로 올리세요.`
      : `검토용 zip을 내려받았습니다: ${written.fileName}. 이 zip은 적용할 수 없습니다.`,
    { details: mainNote ? [mainNote] : [] },
  );
  return true;
}

/** 저장소 검사 보고서(check-report.json, 또는 그것이 든 산출물 zip)를 묶음에 넣습니다(정책 11절, 12.10). */
export async function importCheckReport(bundleId: string, file: File): Promise<boolean> {
  try {
    const report = readCheckReport(new Uint8Array(await file.arrayBuffer()));
    await appStore.setBundleReport(bundleId, report);
    appStore.toast(
      report.ok ? 'success' : 'warning',
      report.ok ? `저장소 검사를 통과했습니다(경고 ${report.warnings.length}개).` : `저장소 검사에서 오류 ${report.errors.length}개가 나왔습니다. 초안을 고쳐 다시 내보내세요.`,
    );
    return true;
  } catch (error) {
    const { title, details } = describeError(error);
    appStore.toast('error', title, { details });
    return false;
  }
}

/** 브랜치로 Pull Request를 찾아 번호를 묶음에 적습니다(정책 12.10). API 1번. */
export async function findPullRequest(bundle: EditBundle, options: { quiet?: boolean } = {}): Promise<PullRequestInfo | null> {
  if (!bundle.branch) return null;
  const [owner = '', name = ''] = bundle.repo.split('/');
  let found: PullRequestInfo | null;
  if (options.quiet) {
    // 화면을 열 때 저절로 찾는 것(정책 12.10)은 작업 표시줄과 실패 알림 없이 합니다.
    try {
      found = await fetchPullRequestForBranch({ owner, name }, bundle.branch);
    } catch {
      return null;
    }
  } else {
    const result = await appStore.runTask('check-main', 'Pull Request 찾기', async () => ({ found: await fetchPullRequestForBranch({ owner, name }, bundle.branch!) }));
    if (!result) return null;
    found = result.found;
  }
  if (!found) {
    if (!options.quiet) appStore.toast('info', `브랜치 ${bundle.branch}의 Pull Request를 아직 찾지 못했습니다. 반영 zip을 적용한 뒤 다시 누르세요.`);
    return null;
  }
  if (bundle.prNumber !== found.number) await appStore.updateEditBundle(bundle.id, { prNumber: found.number });
  return found;
}

/** 이번 세션에 저절로 찾아본 묶음(같은 묶음은 한 번만 묻습니다 — API 호출을 아낌) */
const lookedUp = new Set<string>();

/** 내보낸 묶음이면 인터넷이 될 때 한 번 브랜치로 Pull Request를 찾아 상태를 돌려줍니다(정책 12.10). */
export function usePullRequestStatus(bundle: EditBundle): PullRequestInfo | null {
  const { online } = useAppState();
  const [found, setFound] = useState<{ key: string; pr: PullRequestInfo | null } | null>(null);
  const key = `${bundle.id}:${bundle.branch ?? ''}`;
  useEffect(() => {
    if (!online || !bundle.branch || bundle.status === 'editing' || lookedUp.has(key)) return;
    lookedUp.add(key);
    let cancelled = false;
    void findPullRequest(bundle, { quiet: true }).then((pr) => {
      if (!cancelled) setFound({ key, pr });
    });
    return () => {
      cancelled = true;
    };
  }, [online, bundle, key]);
  return found?.key === key ? found.pr : null;
}

/**
 * 기준을 옮기며 main에서 바뀐 페이지를 3-way로 합칩니다(정책 12.3).
 * 기준 = 초안을 시작할 때의 편집 원문, 저쪽 = 새 main 파일의 편집 원문(보관 원문 또는 역변환), 내 것 = 초안.
 * 겹치지 않으면 저절로 합치고, 겹치면 충돌 표시를 넣어 내보내기를 막습니다. 이미지·지우기는 기준만 옮깁니다.
 */
export async function rebaseWithMerge(bundleId: string, targetId: string): Promise<boolean> {
  const state = appStore.getState();
  const bundle = state.bundles.find((item) => item.id === bundleId);
  const target = state.sources.find((item) => item.id === targetId);
  if (!bundle || !target) return appStore.rebaseEditBundle(bundleId, targetId);
  const result = await appStore.runTask(
    'bundle-import',
    '기준 옮기기와 합치기',
    async () => {
      const [drafts, assets, files] = await Promise.all([appStore.bundleDrafts(bundleId), appStore.bundleAssets(bundleId), getSourceFiles(target)]);
      const changed = new Set(rebaseConflicts(drafts, target, assets));
      const merged = new Map<string, RebaseMerge>();
      for (const draft of drafts) {
        if (!changed.has(draft.path)) continue;
        const kind = draftKind(draft);
        const bytes = files.read(draft.path) ?? (await readSourceBytes(target, draft.path));
        if (kind === 'delete') {
          // 지우려던 파일이 main에서 바뀌었으면 기준만 옮기고 그대로 지웁니다(편집 묶음 화면에 보임).
          merged.set(draft.path, { source: '', baseSource: '', conflicts: 0 });
          continue;
        }
        if (!bytes) {
          // main에서 지워짐: 내 초안을 새 페이지로 남깁니다.
          merged.set(draft.path, { source: draft.source, baseSource: draft.baseSource ?? draft.source, conflicts: 0 });
          continue;
        }
        const theirs =
          kind === 'text'
            ? decodeUtf8(bytes, false)
            : await (async () => {
                const kept = await appStore.readOriginal(draft.path);
                const sha = target.files.find((file) => file.path === draft.path)?.sha256;
                if (kept && kept.outputSha256 === sha) return kept.source;
                return reversePage(decodeUtf8(bytes, false), { fileId: fileIdOf(draft.path), index: files.library.index }).source;
              })();
        const base = draft.baseSource ?? theirs;
        const { text, conflicts } = merge3(base, draft.source, theirs);
        merged.set(draft.path, { source: text, baseSource: theirs, conflicts });
      }
      return { merged, unresolvedAssets: assets.filter((asset) => changed.has(asset.path)).length };
    },
    '기준을 옮기지 못했습니다.',
  );
  if (!result) return false;
  return appStore.rebaseEditBundle(bundleId, targetId, { merged: result.merged, acceptConflicts: true });
}
