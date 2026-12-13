import { decodeUtf8, utf8 } from '../bytes.ts';
import { EditorError } from '../errors.ts';
import { sha256Hex } from '../hash.ts';
import { writeZip, type ZipInputFile } from '../zip/write.ts';
import { zipPathProblem } from '../zip/paths.ts';
import { patchText, type DiffFile } from './diff.ts';
import {
  BRANCH_PATTERN,
  CHANGE_BUNDLE_KIND,
  CHANGE_BUNDLE_SCHEMA_VERSION,
  CHANGE_REPORT_PATH,
  changeManifestSchema,
  DIFF_PATH,
  MANIFEST_PATH,
  ORIGINALS_DIR,
  README_PATH,
  type ChangeManifest,
  type FileChange,
} from './manifest.ts';
import { bundleReadme } from './readme.ts';
import { SUMMARY_PATTERN } from './summary.ts';

// 편집 묶음을 반영 zip으로 만듭니다(데이터베이스 편집기 정책 12.9, 로드맵 편집기 정책안 21.4).
// 같은 입력이면 같은 바이트가 나옵니다(zip 시각 고정, 경로 순서).

export interface BundleFileInput {
  readonly action: FileChange['action'];
  readonly path: string;
  /** 이름 바꾸기의 옛 경로 */
  readonly from?: string;
  /** 새 내용(추가·수정·이름 바꾸기) */
  readonly data?: Uint8Array;
  /** 기준 커밋에 있던 내용(수정·삭제·이름 바꾸기) */
  readonly baseData?: Uint8Array;
}

export interface ChangeBundleInput {
  /** bnd-<ULID> */
  readonly id: string;
  /** 묶음 화면의 한글 이름 */
  readonly name: string;
  readonly base: ChangeManifest['base'];
  readonly editor: ChangeManifest['editor'];
  readonly branch: string;
  readonly commit: string;
  readonly pullRequest: ChangeManifest['pullRequest'];
  readonly labels: ChangeManifest['labels'];
  readonly files: readonly BundleFileInput[];
  /** 편집 원문(저장소 경로마다). zip의 _changes/originals/<경로>에 들어갑니다 */
  readonly originals?: readonly { readonly path: string; readonly data: Uint8Array }[];
  readonly checks: ChangeManifest['checks'];
  readonly roadmap?: ChangeManifest['roadmap'];
  /** 로드맵 묶음의 변경 보고서(Markdown, 로드맵 편집기 정책안 21.4) */
  readonly changeReport?: string;
  /** 적용할 zip이면 true. 오류가 남아도 만들 수 있는 검토용 zip은 false */
  readonly applicable: boolean;
  readonly createdAt: Date;
}

export interface WrittenBundle {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly fileName: string;
  readonly manifest: ChangeManifest;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** 묶음 이름의 영문 요약: 영문 소문자·숫자·하이픈(정책 12.1) */
export { SUMMARY_PATTERN };

/** content/<YYYY-MM-DD>-<요약> 또는 roadmap/<YYYY-MM-DD>-<요약>. 날짜는 이 브라우저의 지역 날짜 */
export function branchName(kind: 'content' | 'roadmap', date: Date, summary: string): string {
  if (!SUMMARY_PATTERN.test(summary)) {
    throw new EditorError('bundle.invalid', '묶음의 영문 요약은 영문 소문자·숫자·하이픈만 씁니다(예: feature-scaling).', { details: [summary] });
  }
  return `${kind}/${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${summary}`;
}

const VERB: Record<FileChange['action'], string> = { add: 'add', modify: 'update', delete: 'remove', rename: 'move' };

function pageId(path: string): string | null {
  const match = /^content\/kb\/(?:.+\/)?([^/]+)\.mdx?$/.exec(path);
  return match ? match[1]! : null;
}

/**
 * 콘텐츠 묶음의 커밋 메시지(정책 12.1): 페이지 하나면 `content: <동작> <id>`, 여럿이면 `content: <요약>` 아래에 목록.
 * 변환기를 거친 파일이 있으면 마지막 줄에 `Converter: <판>`을 둡니다.
 */
export function contentCommitMessage(files: readonly Pick<BundleFileInput, 'action' | 'path'>[], summary: string, converter: string | null): string {
  const entries = files.map((file) => `${VERB[file.action]} ${pageId(file.path) ?? file.path}`);
  const pages = files.filter((file) => pageId(file.path) !== null);
  // 페이지 하나와 그 이미지처럼 페이지가 하나뿐이면 그 페이지를 첫 줄에 씁니다.
  const head =
    files.length === 1
      ? `content: ${entries[0]}`
      : pages.length === 1
        ? `content: ${VERB[pages[0]!.action]} ${pageId(pages[0]!.path)}`
        : `content: ${summary.replace(/-/g, ' ')}`;
  const lines = [head];
  if (files.length > 1) lines.push('', ...entries.map((entry) => `- ${entry}`));
  if (converter) lines.push('', `Converter: ${converter}`);
  return lines.join('\n');
}

/** Pull Request 본문(정책 12.1): 바뀐 파일, 알림·경고, 묶음과 기준 */
export function defaultPullRequestBody(input: Pick<ChangeBundleInput, 'name' | 'base' | 'files' | 'checks' | 'roadmap'>): string {
  const lines = [`편집기 웹앱의 편집 묶음 "${input.name}"을 반영합니다.`, ''];
  lines.push(`- 기준 커밋: \`${input.base.commit.slice(0, 7)}\`(${input.base.repo})`);
  if (input.roadmap) lines.push(`- 로드맵 판: v${input.roadmap.from} → v${input.roadmap.to}`);
  lines.push('', '바뀐 파일', '');
  for (const file of input.files) lines.push(`- ${VERB[file.action]} \`${file.path}\`${file.from ? ` ← \`${file.from}\`` : ''}`);
  const notable = input.checks.items.filter((item) => item.level !== 'error');
  if (notable.length > 0) {
    lines.push('', '편집기 검사의 경고·알림', '');
    for (const item of notable.slice(0, 30)) lines.push(`- ${item.level === 'warning' ? '경고' : '알림'}${item.rule ? ` [${item.rule}]` : ''} ${item.message}`);
  }
  lines.push('', '합치기는 관리자가 합니다. 저장소 검사 결과는 이 Pull Request의 검사와 댓글에서 확인합니다.');
  return lines.join('\n');
}

/** 반영 zip 이름(정책 12.9): content-<YYYY-MM-DD>-<요약>.zip, 로드맵 묶음은 roadmap-<YYYY-MM-DD>-<요약>-v<판>.zip */
export function bundleFileName(manifest: Pick<ChangeManifest, 'branch' | 'roadmap'>): string {
  return `${manifest.branch.replace('/', '-')}${manifest.roadmap ? `-v${manifest.roadmap.to}` : ''}.zip`;
}

function textOrBinary(bytes: Uint8Array | undefined): string | null | undefined {
  if (bytes === undefined) return null;
  try {
    const text = decodeUtf8(bytes, true);
    return text.includes('\u0000') ? undefined : text;
  } catch {
    return undefined;
  }
}

export async function writeChangeBundle(input: ChangeBundleInput): Promise<WrittenBundle> {
  if (!BRANCH_PATTERN.test(input.branch)) throw new EditorError('bundle.invalid', '브랜치 이름의 모양이 틀립니다.', { details: [input.branch] });
  const changes: FileChange[] = [];
  const entries: ZipInputFile[] = [];
  const diffs: DiffFile[] = [];
  for (const file of input.files) {
    const needsData = file.action !== 'delete';
    const needsBase = file.action !== 'add';
    if (needsData !== (file.data !== undefined) || needsBase !== (file.baseData !== undefined) || (file.action === 'rename') !== (file.from !== undefined)) {
      throw new EditorError('bundle.invalid', `파일의 내용이 동작(${file.action})과 맞지 않습니다.`, { details: [file.path] });
    }
    const sha256 = file.data ? await sha256Hex(file.data) : null;
    const baseSha256 = file.baseData ? await sha256Hex(file.baseData) : null;
    if (file.action === 'add') changes.push({ action: 'add', path: file.path, sha256: sha256! });
    else if (file.action === 'modify') changes.push({ action: 'modify', path: file.path, sha256: sha256!, baseSha256: baseSha256! });
    else if (file.action === 'delete') changes.push({ action: 'delete', path: file.path, baseSha256: baseSha256! });
    else changes.push({ action: 'rename', path: file.path, from: file.from!, sha256: sha256!, baseSha256: baseSha256! });
    if (file.data) entries.push({ path: file.path, data: file.data });
    diffs.push({ path: file.path, from: file.from, oldText: file.action === 'add' ? null : textOrBinary(file.baseData), newText: file.action === 'delete' ? null : textOrBinary(file.data) });
  }
  const candidate = {
    kind: CHANGE_BUNDLE_KIND,
    schemaVersion: CHANGE_BUNDLE_SCHEMA_VERSION,
    applicable: input.applicable,
    editor: input.editor,
    bundle: { id: input.id, name: input.name },
    base: input.base,
    branch: input.branch,
    commit: input.commit,
    pullRequest: input.pullRequest,
    labels: [...input.labels].sort(),
    files: changes,
    checks: input.checks,
    roadmap: input.roadmap ?? null,
    createdAt: input.createdAt.toISOString(),
  };
  const parsed = changeManifestSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new EditorError(
      'bundle.invalid',
      '반영 zip의 머리(manifest)를 만들 수 없습니다. 묶음의 파일과 검사 결과를 확인하세요.',
      { details: parsed.error.issues.slice(0, 10).map((issue) => `${issue.path.join('.') || 'manifest'}: ${issue.message}`) },
    );
  }
  const manifest = parsed.data;
  for (const original of input.originals ?? []) {
    const problem = zipPathProblem(original.path);
    if (problem) throw new EditorError('bundle.invalid', `편집 원문의 경로가 안전하지 않습니다: ${problem}.`, { details: [original.path] });
    entries.push({ path: `${ORIGINALS_DIR}${original.path}`, data: original.data });
  }
  entries.push({ path: MANIFEST_PATH, data: utf8(`${JSON.stringify(manifest, null, 2)}\n`) });
  entries.push({ path: DIFF_PATH, data: utf8(patchText(diffs)) });
  entries.push({ path: README_PATH, data: utf8(bundleReadme(manifest)) });
  if (input.changeReport !== undefined) entries.push({ path: CHANGE_REPORT_PATH, data: utf8(input.changeReport) });
  return { bytes: writeZip(entries), fileName: bundleFileName(manifest), manifest };
}
