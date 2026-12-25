// 로드맵 묶음의 라이브러리 빌드 시험 준비(로드맵 편집기 정책안 22.2 "저장소 빌드"·"적용", 22.4의 2·3).
//
// 라이브러리 복제본(깨끗한 작업 트리)에서 다음을 합니다.
//   1. 편집기와 같은 조작 코드로 평가 단계에 판단 노드 하나(dec-eval-ok)와 갈래 둘, 그리로 가는 sequence 하나를 더하고,
//      데이터 이해 단계의 작업 순서를 바꿔(작업 단계 페이지 order와 sequence 엣지를 같은 묶음에) 편집 묶음 하나로 만듭니다.
//   2. 판과 CHANGELOG를 정하고(판 2, CHANGELOG 한 줄), 내보내기 전 검사를 거쳐 반영 zip을 만듭니다. 차단 오류가 있으면 멈춥니다.
//   3. 적용 도구로 그 반영 zip을 복제본에 적용합니다(열린 로드맵 Pull Request는 없는 것으로 둠).
// 그다음 워크플로(.github/workflows/library-build.yml)가 복제본에서 `pnpm index`와 `pnpm build`를 돌립니다.
//
// --worker <작업자 편집 파일>을 주면 1 대신 작업자 편집 가져오기(정책안 24.6, 24.9의 6)로 편집 묶음을 만듭니다:
// 라이브러리 사이트의 작업자 모드가 내보낸 파일을 지금 로드맵에 다시 얹고, 노드·연결선 제안을 모두 제안한 정본 id로 받아들입니다
// (자리 제안과 숨김은 받아들이지 않음).
//
//   node tests/library/build-roadmap-sample.ts --repo <라이브러리 복제본> [--zip <반영 zip을 남길 경로>] [--worker <파일>]
//
// 끝 코드: 0 준비됨, 1 사용법 오류, 2 검사를 통과하지 못함, 3 적용 도구가 멈춤
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pkg from '../../package.json' with { type: 'json' };
import { decodeUtf8 } from '../../src/core/bytes.ts';
import { buildConvertLibrary } from '../../src/core/convert/context.ts';
import { exportBundle, planBundle } from '../../src/core/edit/export.ts';
import { buildOverlay } from '../../src/core/edit/overlay.ts';
import type { Draft, EditBundle } from '../../src/core/edit/types.ts';
import { loadLibraryData } from '../../src/core/library/load.ts';
import { addDecision, addEdge, reorderTasks } from '../../src/core/roadmap/edit.ts';
import { CHANGELOG_PATH, setOrderLine } from '../../src/core/roadmap/files.ts';
import { prepareRoadmapExport, ROADMAP_EDITOR_VERSION } from '../../src/core/roadmap/prepare.ts';
import { ROADMAP_PATH, roadmapSchema } from '../../src/core/roadmap/schema.ts';
import { writeRoadmap } from '../../src/core/roadmap/write.ts';
import { acceptEdge, acceptNode, proposeEdgeId, readWorkerEdit } from '../../src/core/roadmap/worker-import.ts';
import { loadFromRepoZip } from '../../src/core/source/repo-zip.ts';
import { ApplyError, applyBundle } from '../../tools/apply-bundle/apply.ts';

const REPO = { owner: 'RonadPansolar', name: 'DataScience_Workflow_Library' };
const BUNDLE_ID = 'bnd-01M9SAMP1E5W8B9G3K7R2Q4D6R';

function parseArgs(argv: readonly string[]): { repo: string; zip: string | null; worker: string | null } {
  const at = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? (argv[i + 1] ?? null) : null;
  };
  const repo = at('--repo');
  if (!repo) throw new Error('사용법: node tests/library/build-roadmap-sample.ts --repo <라이브러리 복제본> [--zip <경로>]');
  return { repo: resolve(repo), zip: at('--zip'), worker: at('--worker') };
}

async function main(): Promise<number> {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
  const { repo } = args;
  const commit = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const archive = execFileSync('git', ['-C', repo, 'archive', '--format=zip', `--prefix=${REPO.name}-${commit}/`, commit], { maxBuffer: 512 * 1024 * 1024 });
  const loaded = await loadFromRepoZip(new Uint8Array(archive), { fileName: `${REPO.name}-${commit}.zip`, expectedRepo: REPO });
  const shaByPath = new Map(loaded.bundle.files.map((file) => [file.path, file.sha256]));
  const read = (path: string) => {
    const sha = shaByPath.get(path);
    return sha ? loaded.contents.get(sha) : undefined;
  };
  const text = (path: string) => decodeUtf8(read(path)!, false);
  const data = await loadLibraryData(loaded.bundle, async (sha) => loaded.contents.get(sha));
  const paths = loaded.bundle.files.map((file) => file.path);
  const library = buildConvertLibrary({ kb: data.kb, read, paths });
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const baseText = text(ROADMAP_PATH);
  const base = roadmapSchema.parse(JSON.parse(baseText));
  console.log(`라이브러리 ${commit.slice(0, 7)}: 로드맵 v${base.version}, 노드 ${base.nodes.length}개, 엣지 ${base.edges.length}개`);

  const orderOf = (id: string) => data.kb.byId.get(id)?.order ?? null;
  let file = base;
  let reorder: ReturnType<typeof reorderTasks> = { orders: new Map(), rewired: null };
  if (args.worker) {
    // 1'. 작업자 편집 가져오기(24.6): 판단 노드 하나와 그 갈래·진행을 정본 id로 받아들임(24.9의 6)
    const read = readWorkerEdit(readFileSync(args.worker, 'utf8'), args.worker, base, orderOf);
    if (!read.ok) {
      console.error(`작업자 편집 파일을 읽지 못했습니다: ${read.errors.join(' · ')}`);
      return 2;
    }
    const accepted = new Map<string, string>();
    for (const proposal of read.value.nodes) {
      file = acceptNode(file, proposal, proposal.proposedId);
      accepted.set(proposal.key, proposal.proposedId);
      console.log(`  노드 제안 ${proposal.key} → ${proposal.proposedId}`);
    }
    for (const proposal of read.value.edges) {
      const id = proposeEdgeId(file, proposal.edge, accepted)!;
      file = acceptEdge(file, proposal, accepted, id);
      console.log(`  연결선 제안 ${proposal.key} → ${id}`);
    }
    for (const dropped of read.value.dropped) console.log(`  뺀 항목 ${dropped.kind} ${dropped.id}: ${dropped.reason}`);
  } else {
    // 1. 판단 노드 하나와 갈래 둘(22.4의 2)
    file = addDecision(base, { parent: 'phase-ev', title: '평가 결과를 받아들이는가?', description: '성공 기준과 견줘 배포할지 판단합니다. 아니면 결과 평가로 돌아갑니다.', id: 'dec-eval-ok' }).file;
    file = addEdge(file, { type: 'sequence', from: 'ev-determine-next-steps', to: 'dec-eval-ok' }).file;
    file = addEdge(file, { type: 'branch', from: 'dec-eval-ok', to: 'phase-de', label: '예' }).file;
    file = addEdge(file, { type: 'branch', from: 'dec-eval-ok', to: 'ev-evaluate-results', label: '아니오' }).file;
    // 순서 바꾸기(22.4의 3): 데이터 이해의 2·3번 작업을 바꾸고 sequence 엣지를 다시 잇습니다.
    reorder = reorderTasks(file, 'phase-du', ['du-collect-initial-data', 'du-explore-data', 'du-describe-data', 'du-verify-data-quality'], orderOf);
    file = reorder.rewired ?? file;
  }
  const stamp = now.toISOString();
  const drafts: Draft[] = [
    { key: `${BUNDLE_ID}|${ROADMAP_PATH}`, bundleId: BUNDLE_ID, path: ROADMAP_PATH, source: writeRoadmap(file, base), baseSha256: shaByPath.get(ROADMAP_PATH)!, isNew: false, updatedAt: stamp, kind: 'text' },
  ];
  for (const [id, order] of reorder.orders) {
    const path = data.kb.byId.get(id)!.path;
    drafts.push({ key: `${BUNDLE_ID}|${path}`, bundleId: BUNDLE_ID, path, source: setOrderLine(text(path), order)!, baseSha256: shaByPath.get(path)!, isNew: false, updatedAt: stamp, kind: 'text' });
  }

  // 2. 판·CHANGELOG와 내보내기 전 검사
  const overlay = buildOverlay({ base: { kb: data.kb, library, paths }, drafts, assets: [], today });
  const prepared = prepareRoadmapExport({
    drafts,
    baseRoadmap: baseText,
    baseChangelog: text(CHANGELOG_PATH),
    baseChangelogSha256: shaByPath.get(CHANGELOG_PATH) ?? null,
    kb: overlay.kb,
    today,
    summary: args.worker ? 'worker-import-sample' : 'roadmap-build-sample',
    converter: null,
    openPullRequests: [],
  });
  const plan = await planBundle({ drafts: prepared.drafts, assets: [], source: loaded.bundle, read, library: overlay.library, today });
  const items = [...prepared.items, ...plan.checks.items];
  for (const item of items) console.log(`  [${item.level}] ${item.rule ?? '-'} ${item.message}`);
  const errors = items.filter((item) => item.level === 'error').length;
  console.log(`내보내기 전 검사: 차단 ${errors}, 판 v${prepared.from} → v${prepared.to}, CHANGELOG "${prepared.changelog}"`);
  if (errors > 0) {
    console.error('로드맵 표본에 차단 오류가 있어 멈춥니다. 위 목록의 [error] 줄을 고치세요.');
    return 2;
  }
  const bundle: EditBundle = {
    id: BUNDLE_ID,
    name: args.worker ? '작업자 편집 가져오기 표본' : '로드맵 빌드 시험 표본',
    summary: args.worker ? 'worker-import-sample' : 'roadmap-build-sample',
    kind: 'content',
    sourceId: loaded.bundle.id,
    repo: `${REPO.owner}/${REPO.name}`,
    ref: 'main',
    baseCommit: commit,
    createdAt: stamp,
    updatedAt: stamp,
    status: 'editing',
    exportedAt: null,
    exported: null,
    branch: null,
    prNumber: null,
    report: null,
  };
  const checks = { errors: 0, warnings: items.filter((item) => item.level === 'warning').length, notices: items.filter((item) => item.level === 'notice').length, items };
  const written = await exportBundle({ bundle, plan: { ...plan, checks }, source: loaded.bundle, editorVersion: pkg.version, applicable: true, roadmap: { ...prepared, roadmapEditor: ROADMAP_EDITOR_VERSION } });
  if (args.zip) writeFileSync(args.zip, written.bytes);
  console.log(`반영 zip: ${written.fileName}, 브랜치 ${written.manifest.branch}, 라벨 ${written.manifest.labels.join(', ')}, 파일 ${written.manifest.files.length}개`);
  console.log(written.manifest.commit);

  // 3. 적용 도구
  try {
    const result = await applyBundle({ zip: written.bytes, repo, toolVersion: pkg.version, openPullRequests: async () => [] });
    console.log(`적용: 브랜치 ${result.branch}, 커밋 ${result.commit?.slice(0, 7) ?? '(없음)'}, 파일 ${result.files}개`);
    for (const note of result.notes) console.log(`  ${note}`);
  } catch (error) {
    if (error instanceof ApplyError) {
      console.error(`적용 도구가 멈췄습니다(${error.code}): ${error.message}`);
      for (const line of error.details) console.error(`  ${line}`);
      return 3;
    }
    throw error;
  }
  return 0;
}

process.exitCode = await main();
