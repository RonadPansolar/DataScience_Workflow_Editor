import { useEffect, useState } from 'react';
import { readChangeBundle } from '../core/bundle/read.ts';
import { CONVERTER_VERSION } from '../core/convert/types.ts';
import { exportBundle, localDate, planBundle, type BundlePlan } from '../core/edit/export.ts';
import { checkMainForBundle } from '../core/edit/main-check.ts';
import { readCheckReport } from '../core/edit/restore.ts';
import { recordExport } from '../core/edit/store.ts';
import type { EditBundle } from '../core/edit/types.ts';
import { describeError, EditorError } from '../core/errors.ts';
import { fetchPullRequestForBranch, type PullRequestInfo } from '../core/source/github.ts';
import type { SourceBundle } from '../core/source/types.ts';
import { EDITOR_VERSION } from './build-info.ts';
import { getSourceFiles, loadMathCheck } from './convert-library.ts';
import { saveBytes } from './format.ts';
import { appStore, useAppState } from './store.ts';

// 편집 묶음의 내보내기·검사 보고서·Pull Request 찾기(데이터베이스 편집기 정책 12.1, 12.9~12.11).
// 변환기를 쓰므로 편집 화면과 편집 묶음 화면(처음 열 때 내려받음)에서만 부릅니다.

export function bundleSource(bundle: EditBundle): SourceBundle | null {
  return appStore.getState().sources.find((source) => source.id === bundle.sourceId) ?? null;
}

/** 내보내기 전 검사(변환과 규칙 검사). 원본 묶음이 없으면 null */
export async function planEditBundle(bundle: EditBundle): Promise<BundlePlan | null> {
  const source = bundleSource(bundle);
  if (!source) return null;
  const [files, checkMath, drafts] = await Promise.all([getSourceFiles(source), loadMathCheck(), appStore.bundleDrafts(bundle.id)]);
  return planBundle(drafts, source, files.read, files.library, { today: localDate(new Date()), checkMath });
}

export type PlanState = { readonly status: 'loading' } | { readonly status: 'ready'; readonly plan: BundlePlan } | { readonly status: 'error'; readonly message: string };

/** 묶음의 초안이 바뀔 때마다 내보내기 전 검사를 다시 합니다. */
export function useBundlePlan(bundle: EditBundle | null): PlanState | null {
  const { drafts, sources } = useAppState();
  const stamp = bundle
    ? `${bundle.id}:${bundle.sourceId}:${drafts
        .filter((draft) => draft.bundleId === bundle.id)
        .map((draft) => `${draft.path}@${draft.updatedAt}`)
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
          files: written.manifest.files.flatMap((file) => (file.action === 'delete' ? [] : [{ path: file.path, sha256: file.sha256 }])),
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
export async function findPullRequest(bundle: EditBundle): Promise<PullRequestInfo | null> {
  if (!bundle.branch) return null;
  const [owner = '', name = ''] = bundle.repo.split('/');
  const result = await appStore.runTask('check-main', 'Pull Request 찾기', async () => ({ found: await fetchPullRequestForBranch({ owner, name }, bundle.branch!) }));
  if (!result) return null;
  const { found } = result;
  if (!found) {
    appStore.toast('info', `브랜치 ${bundle.branch}의 Pull Request를 아직 찾지 못했습니다. 반영 zip을 적용한 뒤 다시 누르세요.`);
    return null;
  }
  if (bundle.prNumber !== found.number) await appStore.updateEditBundle(bundle.id, { prNumber: found.number });
  return found;
}
