import { bytesEqual, utf8 } from '../bytes.ts';
import { branchName, contentCommitMessage, writeChangeBundle, type BundleFileInput, type WrittenBundle } from '../bundle/write.ts';
import type { CheckItem } from '../bundle/manifest.ts';
import type { ConvertLibrary } from '../convert/context.ts';
import { contextFor } from '../convert/context.ts';
import { convertPage } from '../convert/convert.ts';
import { reversePage } from '../convert/reverse.ts';
import { CONVERTER_VERSION, type ConvertContext, type Diagnostic } from '../convert/types.ts';
import { EditorError } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import type { SourceBundle } from '../source/types.ts';
import type { Draft, EditBundle } from './types.ts';

// 편집 묶음 → 반영 zip(정책 12.1 "반영", 12.9). 묶음 안의 페이지를 모두 다시 변환하고(2절 쓸 때 3),
// 내보내기 전 검사(11.1의 편집기 쪽: 변환 규칙의 차단)를 거친 뒤 zip 하나에 담습니다.

export interface PageExport {
  readonly path: string;
  readonly output: string;
  readonly diagnostics: readonly Diagnostic[];
  /** 기준 파일과 같아 담지 않음 */
  readonly unchanged: boolean;
  /** 바뀐 것이 정규화뿐(역변환 → 변환과 같음, 정책 12.1 "정규화만 있는 변경 표시") */
  readonly normalizedOnly: boolean;
  /** 초안을 시작한 뒤 기준 원본 묶음의 파일이 바뀜(정책 12.3) */
  readonly conflict: boolean;
}

export interface BundlePlan {
  readonly pages: readonly PageExport[];
  readonly files: readonly BundleFileInput[];
  readonly originals: readonly { path: string; source: string; outputSha256: string }[];
  readonly checks: { errors: number; warnings: number; notices: number; items: CheckItem[] };
}

/** 내보내기 전 검사: 묶음의 초안을 모두 변환해 바뀐 파일과 진단을 모읍니다. */
export async function planBundle(
  drafts: readonly Draft[],
  source: SourceBundle,
  read: (path: string) => Uint8Array | undefined,
  library: ConvertLibrary,
  options: { today: string; checkMath?: ConvertContext['checkMath'] },
): Promise<BundlePlan> {
  const pages: PageExport[] = [];
  const files: BundleFileInput[] = [];
  const originals: { path: string; source: string; outputSha256: string }[] = [];
  const items: CheckItem[] = [];
  const counts = { errors: 0, warnings: 0, notices: 0 };
  const shaByPath = new Map(source.files.map((file) => [file.path, file.sha256]));
  for (const draft of drafts) {
    const ctx = contextFor(library, draft.path, { isNew: draft.isNew, today: options.today, ...(options.checkMath ? { checkMath: options.checkMath } : {}) });
    const result = convertPage(draft.source, ctx);
    const data = utf8(result.output);
    const base = draft.isNew ? undefined : read(draft.path);
    const conflict = !draft.isNew && (draft.baseSha256 === null || shaByPath.get(draft.path) !== draft.baseSha256);
    const diagnostics: Diagnostic[] = [...result.diagnostics];
    if (conflict) {
      diagnostics.unshift({ rule: '12.3', level: 'error', message: '초안을 시작한 뒤 기준 원본 묶음의 이 파일이 바뀌었습니다. 최신 main을 기준으로 새 편집 묶음에서 다시 고치세요.', line: null });
    }
    if (!draft.isNew && !base) {
      diagnostics.unshift({ rule: '12.3', level: 'error', message: '기준 원본 묶음에 이 파일이 없습니다.', line: null });
    }
    const unchanged = base !== undefined && bytesEqual(base, data);
    let normalizedOnly = false;
    if (base && !unchanged) {
      const text = new TextDecoder().decode(base);
      normalizedOnly = convertPage(reversePage(text, { fileId: ctx.fileId, index: library.index }).source, ctx).output === result.output;
    }
    pages.push({ path: draft.path, output: result.output, diagnostics, unchanged, normalizedOnly, conflict });
    for (const d of diagnostics) {
      if (d.level === 'error') counts.errors++;
      else if (d.level === 'warning') counts.warnings++;
      else counts.notices++;
      if (items.length < 1000) items.push({ level: d.level, rule: d.rule.length <= 20 ? d.rule : null, path: draft.path, line: d.line, message: d.message.slice(0, 2000) });
    }
    if (unchanged) continue;
    files.push(base ? { action: 'modify', path: draft.path, data, baseData: base } : { action: 'add', path: draft.path, data });
    originals.push({ path: draft.path, source: draft.source, outputSha256: await sha256Hex(data) });
  }
  return { pages, files, originals, checks: { ...counts, items } };
}

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 묶음의 반영 zip(applicable) 또는 검토용 zip을 만듭니다. */
export async function exportBundle(input: {
  readonly bundle: EditBundle;
  readonly plan: BundlePlan;
  readonly source: SourceBundle;
  readonly editorVersion: string;
  readonly applicable: boolean;
  readonly now?: Date;
}): Promise<WrittenBundle> {
  const { bundle, plan, source } = input;
  const now = input.now ?? new Date();
  if (plan.files.length === 0) throw new EditorError('edit.no-changes', '바뀐 파일이 없어 반영 zip을 만들 수 없습니다. 페이지를 고친 뒤 다시 내보내세요.');
  if (input.applicable && plan.checks.errors > 0) {
    throw new EditorError('edit.blocked', `차단 오류 ${plan.checks.errors}개가 남아 반영 zip을 만들 수 없습니다. 고치거나 검토용 zip을 내려받으세요.`);
  }
  if (!source.commit) throw new EditorError('edit.blocked', '기준 원본 묶음에 커밋이 없어 반영 zip을 만들 수 없습니다. GitHub에서 불러오거나 커밋이 적힌 저장소 zip을 여세요.');
  const branch = branchName('content', now, bundle.summary);
  const commit = contentCommitMessage(plan.files, bundle.summary, CONVERTER_VERSION);
  const title = commit.split('\n')[0]!;
  const lines = [`편집기 웹앱의 편집 묶음("${bundle.name}")을 반영합니다.`, '', `- 기준 커밋: \`${source.commit.slice(0, 7)}\`(${bundle.repo})`, `- 변환기: ${CONVERTER_VERSION}`, '', '바뀐 페이지', ''];
  for (const file of plan.files) {
    const page = plan.pages.find((item) => item.path === file.path);
    lines.push(`- ${file.action === 'add' ? '새 페이지' : '수정'} \`${file.path}\`${page?.normalizedOnly ? ' (정규화만)' : ''}`);
  }
  const notable = plan.checks.items.filter((item) => item.level !== 'error');
  if (notable.length > 0) {
    lines.push('', '편집기 검사의 경고·알림', '');
    for (const item of notable.slice(0, 40)) lines.push(`- ${item.level === 'warning' ? '경고' : '알림'}${item.rule ? ` [${item.rule}]` : ''} \`${item.path}${item.line ? `:${item.line}` : ''}\` ${item.message}`);
  }
  lines.push('', '합치기는 관리자가 합니다. 저장소 검사 결과는 이 Pull Request의 검사와 댓글에서 확인합니다.');
  return writeChangeBundle({
    id: bundle.id,
    name: bundle.name,
    base: { repo: bundle.repo, ref: source.ref, commit: source.commit, loadedAt: source.loadedAt },
    editor: { version: input.editorVersion, converter: CONVERTER_VERSION, roadmapEditor: null },
    branch,
    commit,
    pullRequest: { title, body: lines.join('\n') },
    labels: plan.files.some((file) => file.path.startsWith('notebooks/')) ? ['run-notebooks'] : [],
    files: plan.files,
    originals: plan.originals.map((item) => ({ path: item.path, data: utf8(item.source) })),
    checks: plan.checks,
    roadmap: null,
    applicable: input.applicable && plan.checks.errors === 0,
    createdAt: now,
  });
}

export { localDate };
