import { bytesEqual, utf8 } from '../bytes.ts';
import { branchName, contentCommitMessage, writeChangeBundle, type BundleFileInput, type WrittenBundle } from '../bundle/write.ts';
import { ROADMAP_ROOT, type CheckItem } from '../bundle/manifest.ts';
import type { ConvertLibrary } from '../convert/context.ts';
import { contextFor } from '../convert/context.ts';
import { convertPage } from '../convert/convert.ts';
import { reversePage } from '../convert/reverse.ts';
import type { FileChange } from '../bundle/manifest.ts';
import { CONVERTER_VERSION, type ConvertContext, type Diagnostic } from '../convert/types.ts';
import { EditorError } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import type { SourceBundle } from '../source/types.ts';
import { conflictMarkers } from './merge.ts';
import { ASSET_MAX_BYTES, draftKind, type Draft, type DraftAsset, type DraftKind, type EditBundle } from './types.ts';

// 편집 묶음 → 반영 zip(정책 12.1 "반영", 12.9). 묶음 안의 페이지를 모두 다시 변환하고(2절 쓸 때 3),
// 내보내기 전 검사(11.1의 편집기 쪽: 변환 규칙의 차단)를 거친 뒤 zip 하나에 담습니다.

export interface PageExport {
  readonly path: string;
  /** 이 초안이 내보내는 출력(페이지는 MDX, 글 파일은 그대로, 지우기는 빈 글) */
  readonly output: string;
  readonly diagnostics: readonly Diagnostic[];
  /** 기준 파일과 같아 담지 않음 */
  readonly unchanged: boolean;
  /** 바뀐 것이 정규화뿐(역변환 → 변환과 같음, 정책 12.1 "정규화만 있는 변경 표시") */
  readonly normalizedOnly: boolean;
  /** 초안을 시작한 뒤 기준 원본 묶음의 파일이 바뀜(정책 12.3) */
  readonly conflict: boolean;
  /** 반영 zip의 동작. 담지 않으면 null */
  readonly action: FileChange['action'] | null;
  /** 이름 바꾸기의 옛 경로 */
  readonly from?: string;
  readonly kind: DraftKind | 'asset';
}

export interface BundlePlan {
  readonly pages: readonly PageExport[];
  readonly files: readonly BundleFileInput[];
  readonly originals: readonly { path: string; source: string; outputSha256: string }[];
  readonly checks: { errors: number; warnings: number; notices: number; items: CheckItem[] };
}

export interface PlanInput {
  readonly drafts: readonly Draft[];
  readonly assets?: readonly DraftAsset[];
  readonly source: SourceBundle;
  /** 원본 묶음의 파일 내용(글·이미지) */
  readonly read: (path: string) => Uint8Array | undefined | Promise<Uint8Array | undefined>;
  /** 변환기 색인. 초안을 겹친 색인(V-2)을 줍니다 */
  readonly library: ConvertLibrary;
  readonly today: string;
  readonly checkMath?: ConvertContext['checkMath'];
  readonly checkMermaid?: ConvertContext['checkMermaid'];
}

/** 이미지 크기 기준(정책 7.3): 400KB 권장, 1MB 경고, 2MB 실패 */
export const ASSET_RECOMMENDED_BYTES = 400 * 1024;
export const ASSET_WARN_BYTES = 1024 * 1024;
const ASSET_TYPES = /\.(webp|png|jpe?g|gif|svg)$/i;

function issue(rule: string, level: Diagnostic['level'], message: string, line: number | null = null): Diagnostic {
  return { rule, level, message, line };
}

/** 내보내기 전 검사: 묶음의 초안과 이미지를 모두 다시 변환·검사해 바뀐 파일과 진단을 모읍니다. */
export async function planBundle(input: PlanInput): Promise<BundlePlan> {
  const { source, library, today } = input;
  const assets = input.assets ?? [];
  const pages: PageExport[] = [];
  const files: BundleFileInput[] = [];
  const originals: { path: string; source: string; outputSha256: string }[] = [];
  const items: CheckItem[] = [];
  const counts = { errors: 0, warnings: 0, notices: 0 };
  const shaByPath = new Map(source.files.map((file) => [file.path, file.sha256]));
  const read = async (path: string) => await input.read(path);
  // 이름 바꾸기가 옛 경로의 지우기를 맡습니다.
  const movedFrom = new Set([...input.drafts.flatMap((draft) => (draft.renamedFrom ? [draft.renamedFrom] : [])), ...assets.flatMap((asset) => (asset.renamedFrom ? [asset.renamedFrom] : []))]);
  const record = (path: string, diagnostics: readonly Diagnostic[]) => {
    for (const d of diagnostics) {
      if (d.level === 'error') counts.errors++;
      else if (d.level === 'warning') counts.warnings++;
      else counts.notices++;
      if (items.length < 1000) items.push({ level: d.level, rule: d.rule.length <= 20 ? d.rule : null, path, line: d.line, message: d.message.slice(0, 2000) });
    }
  };
  /** 기준 파일과 충돌(정책 12.3): 고친 파일이 그사이 바뀌었거나, 새 파일 자리에 파일이 생김 */
  const baseProblems = (path: string, basePath: string | null, baseSha256: string | null, base: Uint8Array | undefined): Diagnostic[] => {
    const problems: Diagnostic[] = [];
    if (basePath === null) {
      if (shaByPath.has(path)) problems.push(issue('12.3', 'error', '기준 원본 묶음에 같은 경로의 파일이 이미 있습니다. 다른 이름을 쓰거나 그 파일을 고치세요.'));
      return problems;
    }
    if (!base) problems.push(issue('12.3', 'error', `기준 원본 묶음에 ${basePath}가 없습니다.`));
    else if (baseSha256 === null || shaByPath.get(basePath) !== baseSha256) {
      problems.push(issue('12.3', 'error', '초안을 시작한 뒤 기준 원본 묶음의 이 파일이 바뀌었습니다. 편집 묶음 화면에서 최신 main으로 기준을 옮겨 합치세요.'));
    }
    if (basePath !== path && shaByPath.has(path)) problems.push(issue('12.3', 'error', '옮길 자리에 파일이 이미 있습니다.'));
    return problems;
  };

  for (const draft of input.drafts) {
    const kind = draftKind(draft);
    if (kind === 'delete') {
      if (movedFrom.has(draft.path)) continue;
      const base = await read(draft.path);
      const diagnostics = baseProblems(draft.path, draft.path, draft.baseSha256, base);
      pages.push({ path: draft.path, output: '', diagnostics, unchanged: false, normalizedOnly: false, conflict: diagnostics.length > 0, action: 'delete', kind });
      record(draft.path, diagnostics);
      if (base) files.push({ action: 'delete', path: draft.path, baseData: base });
      continue;
    }
    const basePath = draft.renamedFrom ?? (draft.isNew ? null : draft.path);
    const base = basePath ? await read(basePath) : undefined;
    const diagnostics: Diagnostic[] = baseProblems(draft.path, basePath, draft.baseSha256, base);
    const markers = conflictMarkers(draft.source);
    if (markers.length > 0) diagnostics.unshift(issue('12.3', 'error', `합치기 충돌 표시가 ${markers.length}줄 남아 있습니다. 둘 가운데 남길 글을 고르고 표시 줄을 지우세요.`, markers[0]!));
    let output = draft.source;
    let normalizedOnly = false;
    if (kind === 'page') {
      const ctx = contextFor(library, draft.path, {
        isNew: draft.isNew,
        today,
        ...(input.checkMath ? { checkMath: input.checkMath } : {}),
        ...(input.checkMermaid ? { checkMermaid: input.checkMermaid } : {}),
      });
      const result = convertPage(draft.source, ctx);
      output = result.output;
      diagnostics.push(...result.diagnostics);
      if (base && draft.renamedFrom === undefined && !bytesEqual(base, utf8(output))) {
        const text = new TextDecoder().decode(base);
        normalizedOnly = convertPage(reversePage(text, { fileId: ctx.fileId, index: library.index }).source, ctx).output === output;
      }
    } else if (draft.path.endsWith('.json')) {
      try {
        JSON.parse(draft.source);
      } catch (error) {
        diagnostics.push(issue('12.5', 'error', `JSON을 읽지 못했습니다: ${(error as Error).message}`));
      }
    }
    const data = utf8(output);
    const unchanged = base !== undefined && draft.renamedFrom === undefined && bytesEqual(base, data);
    const action: FileChange['action'] = draft.renamedFrom ? 'rename' : base ? 'modify' : 'add';
    const conflict = diagnostics.some((d) => d.rule === '12.3');
    pages.push({ path: draft.path, output, diagnostics, unchanged, normalizedOnly, conflict, action: unchanged ? null : action, ...(draft.renamedFrom ? { from: draft.renamedFrom } : {}), kind });
    record(draft.path, diagnostics);
    if (unchanged) continue;
    if (action === 'rename') files.push({ action, path: draft.path, from: draft.renamedFrom!, data, baseData: base ?? new Uint8Array(0) });
    else if (action === 'modify') files.push({ action, path: draft.path, data, baseData: base! });
    else files.push({ action, path: draft.path, data });
    if (kind === 'page') originals.push({ path: draft.path, source: draft.source, outputSha256: await sha256Hex(data) });
  }

  const pageTexts = pages.filter((page) => page.kind === 'page').map((page) => page.output);
  for (const asset of assets) {
    if (asset.deleted && movedFrom.has(asset.path)) continue;
    const basePath = asset.renamedFrom ?? (asset.baseSha256 === null ? null : asset.path);
    const base = basePath ? await read(basePath) : undefined;
    const diagnostics: Diagnostic[] = baseProblems(asset.path, basePath, asset.baseSha256, base);
    const name = asset.path.split('/').pop()!;
    if (!asset.deleted) {
      if (!ASSET_TYPES.test(name)) diagnostics.push(issue('A-13', 'error', `사이트가 받지 않는 파일 형식입니다(${name}).`));
      if (asset.size > ASSET_MAX_BYTES) diagnostics.push(issue('A-10', 'error', `이미지가 2MB를 넘습니다(${Math.round(asset.size / 1024)}KB).`));
      else if (asset.size > ASSET_WARN_BYTES) diagnostics.push(issue('A-9', 'warning', `이미지가 1MB를 넘습니다(${Math.round(asset.size / 1024)}KB). 사이트가 느려질 수 있습니다.`));
      else if (asset.size > ASSET_RECOMMENDED_BYTES) diagnostics.push(issue('A-9', 'notice', `이미지가 권장 크기 400KB를 넘습니다(${Math.round(asset.size / 1024)}KB).`));
      if (!asset.renamedFrom && !pageTexts.some((text) => text.includes(name))) {
        diagnostics.push(issue('A-16', 'warning', `이 묶음의 페이지 가운데 ${name}을 쓰는 곳이 없습니다. 쓰지 않을 이미지면 지우세요.`));
      }
    }
    const action: FileChange['action'] = asset.deleted ? 'delete' : asset.renamedFrom ? 'rename' : base ? 'modify' : 'add';
    const unchanged = action === 'modify' && base !== undefined && bytesEqual(base, asset.data);
    pages.push({
      path: asset.path,
      output: '',
      diagnostics,
      unchanged,
      normalizedOnly: false,
      conflict: diagnostics.some((d) => d.rule === '12.3'),
      action: unchanged ? null : action,
      ...(asset.renamedFrom ? { from: asset.renamedFrom } : {}),
      kind: 'asset',
    });
    record(asset.path, diagnostics);
    if (unchanged) continue;
    if (action === 'delete') {
      if (base) files.push({ action, path: asset.path, baseData: base });
    } else if (action === 'rename') files.push({ action, path: asset.path, from: asset.renamedFrom!, data: asset.data, baseData: base ?? new Uint8Array(0) });
    else if (action === 'modify') files.push({ action, path: asset.path, data: asset.data, baseData: base! });
    else files.push({ action, path: asset.path, data: asset.data });
  }

  // A-16: 이 묶음에서 마지막 참조가 사라진 저장소 이미지. 같은 묶음에서 지울지 편집 묶음 화면이 묻습니다.
  const orphans = await orphanedImages(input, pages, shaByPath, read);
  for (const path of orphans) {
    const diagnostics = [issue('A-16', 'warning', `${path.split('/').pop()!}을 쓰던 곳이 이 묶음에서 모두 사라졌습니다. 쓰지 않을 이미지면 같은 편집 묶음에서 지우세요.`)];
    record(path, diagnostics);
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { pages, files, originals, checks: { ...counts, items } };
}

/** 페이지 글에 나오는 이미지 이름(![[이름…]], 속성 cover 등). 이름이 글에 있으면 쓰는 것으로 봅니다. */
function mentions(text: string, name: string): boolean {
  return text.includes(name);
}

const IMAGE_NAME = /!\[\[([^\]|#\n]+?\.(?:webp|png|jpe?g|gif|svg))(?:[|#][^\]\n]*)?\]\]|^cover:\s*['"]?([^'"\n]+?\.(?:webp|png|jpe?g|gif|svg))/gim;

function imageRefs(text: string): Set<string> {
  const names = new Set<string>();
  for (const match of text.matchAll(IMAGE_NAME)) names.add((match[1] ?? match[2]!).trim());
  return names;
}

/**
 * 묶음의 페이지 초안(고침·지우기·옮기기)이 기준 파일에서 쓰던 이미지 가운데, 이제 지식 베이스 어디에서도 쓰지 않는
 * 저장소 이미지의 경로(정책 A-16). 이미 이 묶음에서 지우거나 바꾸는 이미지는 뺍니다.
 */
async function orphanedImages(
  input: PlanInput,
  pages: readonly PageExport[],
  shaByPath: ReadonlyMap<string, string>,
  read: (path: string) => Promise<Uint8Array | undefined>,
): Promise<string[]> {
  const decoder = new TextDecoder();
  const removed = new Set<string>();
  const outputs = new Map<string, string>();
  for (const page of pages) {
    if (page.kind !== 'page' && page.kind !== 'delete') continue;
    outputs.set(page.path, page.output);
    const basePath = page.from ?? (page.action === 'add' ? null : page.path);
    if (basePath) outputs.set(basePath, page.kind === 'delete' || page.from ? '' : page.output);
    const base = basePath ? await read(basePath) : undefined;
    if (!base) continue;
    const now = imageRefs(page.output);
    for (const name of imageRefs(decoder.decode(base))) if (!now.has(name)) removed.add(name);
  }
  if (removed.size === 0) return [];
  const touched = new Set((input.assets ?? []).map((asset) => asset.path));
  const result: string[] = [];
  for (const name of removed) {
    let used = [...outputs.values()].some((text) => mentions(text, name));
    if (!used) {
      for (const path of shaByPath.keys()) {
        if (outputs.has(path) || !/^content\/kb\/.+\.mdx?$/.test(path)) continue;
        const bytes = await read(path);
        if (bytes && mentions(decoder.decode(bytes), name)) {
          used = true;
          break;
        }
      }
    }
    if (used) continue;
    for (const path of shaByPath.keys()) if (path.endsWith(`/_assets/${path.split('/').at(-2)}/${name}`) && !touched.has(path)) result.push(path);
  }
  return result.sort();
}

export { exportedFiles } from './exported.ts';

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 로드맵 묶음의 내보내기 정보(로드맵 편집기 정책안 21.1~21.4, src/core/roadmap/prepare.ts가 정함) */
export interface RoadmapExportInfo {
  readonly from: number;
  readonly to: number;
  readonly changelog: string | null;
  readonly commit: string;
  readonly changeReport: string;
  readonly roadmapEditor: string;
  readonly pullRequestLines: readonly string[];
}

/** 묶음의 반영 zip(applicable) 또는 검토용 zip을 만듭니다. content/roadmap/을 바꾸면 로드맵 묶음(roadmap/ 브랜치, roadmap 라벨)입니다. */
export async function exportBundle(input: {
  readonly bundle: EditBundle;
  readonly plan: BundlePlan;
  readonly source: SourceBundle;
  readonly editorVersion: string;
  readonly applicable: boolean;
  readonly roadmap?: RoadmapExportInfo | null;
  readonly now?: Date;
}): Promise<WrittenBundle> {
  const { bundle, plan, source } = input;
  const now = input.now ?? new Date();
  if (plan.files.length === 0) throw new EditorError('edit.no-changes', '바뀐 파일이 없어 반영 zip을 만들 수 없습니다. 페이지를 고친 뒤 다시 내보내세요.');
  if (input.applicable && plan.checks.errors > 0) {
    throw new EditorError('edit.blocked', `차단 오류 ${plan.checks.errors}개가 남아 반영 zip을 만들 수 없습니다. 고치거나 검토용 zip을 내려받으세요.`);
  }
  if (!source.commit) throw new EditorError('edit.blocked', '기준 원본 묶음에 커밋이 없어 반영 zip을 만들 수 없습니다. GitHub에서 불러오거나 커밋이 적힌 저장소 zip을 여세요.');
  const touchesRoadmap = plan.files.some((file) => file.path.startsWith(ROADMAP_ROOT));
  const roadmap = touchesRoadmap ? (input.roadmap ?? null) : null;
  if (touchesRoadmap && !roadmap) throw new EditorError('edit.blocked', '로드맵의 판과 CHANGELOG를 정하지 못해 반영 zip을 만들 수 없습니다. 편집 묶음 화면을 다시 여세요.');
  // 같은 로드맵 묶음을 다시 내보내면 같은 브랜치에 고친 커밋을 더합니다(정책안 3절 5).
  const branch = roadmap && bundle.branch?.startsWith('roadmap/') ? bundle.branch : branchName(touchesRoadmap ? 'roadmap' : 'content', now, bundle.summary);
  const commit = roadmap ? roadmap.commit : contentCommitMessage(plan.files, bundle.summary, CONVERTER_VERSION);
  const title = commit.split('\n')[0]!;
  const lines = [`편집기 웹앱의 편집 묶음("${bundle.name}")을 반영합니다.`, '', `- 기준 커밋: \`${source.commit.slice(0, 7)}\`(${bundle.repo})`, `- 변환기: ${CONVERTER_VERSION}`];
  if (roadmap) lines.push(`- 로드맵 편집기: ${roadmap.roadmapEditor}`, ...roadmap.pullRequestLines);
  lines.push('', '바뀐 파일', '');
  for (const file of plan.files) {
    const page = plan.pages.find((item) => item.path === file.path);
    const isPage = /\.mdx?$/.test(file.path);
    const verb =
      file.action === 'add' ? (isPage ? '새 페이지' : /_assets\//.test(file.path) ? '새 이미지' : '새 파일') : file.action === 'modify' ? '수정' : file.action === 'delete' ? '지우기' : '옮기기';
    lines.push(`- ${verb} \`${file.path}\`${file.action === 'rename' ? ` ← \`${file.from}\`` : ''}${page?.normalizedOnly ? ' (정규화만)' : ''}`);
  }
  const notable = plan.checks.items.filter((item) => item.level !== 'error');
  if (notable.length > 0) {
    lines.push('', '편집기 검사의 경고·알림', '');
    for (const item of notable.slice(0, 40)) lines.push(`- ${item.level === 'warning' ? '경고' : '알림'}${item.rule ? ` [${item.rule}]` : ''} \`${item.path}${item.line ? `:${item.line}` : ''}\` ${item.message}`);
  }
  if (roadmap) lines.push('', '변경 그림은 저장소 검사의 변경 보고서가 댓글로 붙입니다.');
  lines.push('', '합치기는 관리자가 합니다. 저장소 검사 결과는 이 Pull Request의 검사와 댓글에서 확인합니다.');
  return writeChangeBundle({
    id: bundle.id,
    name: bundle.name,
    base: { repo: bundle.repo, ref: source.ref, commit: source.commit, loadedAt: source.loadedAt },
    editor: { version: input.editorVersion, converter: CONVERTER_VERSION, roadmapEditor: roadmap?.roadmapEditor ?? null },
    branch,
    commit,
    pullRequest: { title, body: lines.join('\n') },
    labels: [...(plan.files.some((file) => file.path.startsWith('notebooks/')) ? (['run-notebooks'] as const) : []), ...(roadmap ? (['roadmap'] as const) : [])],
    files: plan.files,
    originals: plan.originals.map((item) => ({ path: item.path, data: utf8(item.source) })),
    checks: plan.checks,
    roadmap: roadmap ? { from: roadmap.from, to: roadmap.to, changelog: roadmap.changelog } : null,
    ...(roadmap ? { changeReport: roadmap.changeReport } : {}),
    applicable: input.applicable && plan.checks.errors === 0,
    createdAt: now,
  });
}

export { localDate };
