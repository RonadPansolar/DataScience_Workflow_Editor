import type { CheckItem } from '../bundle/manifest.ts';
import type { KbIndex } from '../kb/kb-index.ts';
import type { Draft } from '../edit/types.ts';
import { changelogLine, decideVersion, roadmapCommitMessage, type RoadmapChange } from './changes.ts';
import { acceptsExtension, extensionChangeLine, isExtensionPath, recipeForVersion, type ExtensionInput } from './extension.ts';
import { appendChangelogRow, appendExtensionRow, CHANGELOG_PATH, changelogEntry, extensionEntry } from './files.ts';
import { checkRoadmapRules, formatIssue, type OpenRoadmapPullRequest, type RoadmapIssue } from './rules.ts';
import { PHASE_INFO, ROADMAP_PATH, roadmapSchema, type RoadmapFile } from './schema.ts';
import { writeRoadmap } from './write.ts';

// 로드맵 묶음의 내보내기 준비(로드맵 편집기 정책안 3절 3·4, 11절, 21.1~21.4).
// 판과 CHANGELOG 한 줄을 정하고, 판을 적은 crisp-dm.json과 CHANGELOG.md를 내보낼 초안으로 만들고,
// 12절 검사(H 규칙 포함)를 돌립니다. 초안을 저장하지는 않습니다(내보낼 때마다 main 기준으로 다시 정함).

/**
 * 로드맵 편집기 판(22.1). 관리자 모드와 작업자 모드(라이브러리 사이트)가 한 번호를 쓰므로 공용 부품의 값을 씁니다(24.7).
 * 1.0.0은 로드맵 묶음을 처음 내보낼 수 있는 판, 1.1.0은 작업자 모드와 작업자 편집 가져오기(구축 5-4)
 */
import { ROADMAP_EDITOR_VERSION } from '@dsl/schema/roadmap-edit-format';

export { ROADMAP_EDITOR_VERSION };

export interface RoadmapPrepareInput {
  readonly drafts: readonly Draft[];
  /** 기준 원본 묶음(main)의 crisp-dm.json 글 */
  readonly baseRoadmap: string;
  /** 기준 원본 묶음의 CHANGELOG.md 글 */
  readonly baseChangelog: string | null;
  /** 기준 원본 묶음의 CHANGELOG.md SHA-256(내보낼 초안의 기준, 정책 12.3) */
  readonly baseChangelogSha256: string | null;
  /** 묶음의 페이지 초안을 얹은 색인 */
  readonly kb: KbIndex;
  /** 커밋할 날(한국 시각 YYYY-MM-DD, 11.2) */
  readonly today: string;
  /** 묶음의 영문 요약(여러 변경일 때 커밋 첫 줄) */
  readonly summary: string;
  readonly converter: string | null;
  /** H-4 확인 결과. undefined면 확인하지 않음(검토용 zip), null이면 확인하지 못함 */
  readonly openPullRequests?: readonly OpenRoadmapPullRequest[] | null;
  /** 어휘·레시피와 main의 지식 베이스(확장 규칙, H-5) */
  readonly extension?: ExtensionInput;
  /** 기준 원본 묶음 파일의 SHA-256(판이 올라 레시피를 함께 고칠 때 초안의 기준) */
  readonly baseSha256?: (path: string) => string | null;
}

export interface RoadmapPrepared {
  /** 판과 CHANGELOG를 적은, 내보낼 초안 목록(나머지 초안은 그대로) */
  readonly drafts: readonly Draft[];
  readonly issues: readonly RoadmapIssue[];
  readonly items: readonly CheckItem[];
  readonly changes: readonly RoadmapChange[];
  readonly from: number;
  readonly to: number;
  /** CHANGELOG 판 표에 더한 줄의 바뀐 점. 판이 그대로면 null */
  readonly changelog: string | null;
  /** CHANGELOG "어휘·레시피 변경" 표에 더한 줄. 바뀐 것이 없으면 null */
  readonly extensionChangelog: string | null;
  /** 자동으로 만든 한 줄 초안(관리자가 고치기 전) */
  readonly suggestedChangelog: string;
  /** "어휘·레시피 변경" 줄의 자동 초안 */
  readonly suggestedExtensionChangelog: string;
  readonly commit: string;
  /** 순서를 바꾼 단계(작업 단계 페이지의 order만 바뀜) */
  readonly reordered: readonly string[];
  /** 변경 보고서(Markdown, 21.4). 라이브러리 변경 보고서의 근사 */
  readonly changeReport: string;
  /** Pull Request 본문에 넣을 로드맵 줄(21.3: 판 변경, CHANGELOG 줄, 바뀐 노드·엣지, 화면이 바뀌는 페이지) */
  readonly pullRequestLines: readonly string[];
}

const ACTION_WORD = { add: '추가', remove: '삭제', update: '수정', move: '배치', layout: '손잡이' } as const;

function pullRequestLines(input: { from: number; to: number; changelog: string | null; extensionChangelog: string | null; changes: readonly RoadmapChange[]; issues: readonly RoadmapIssue[]; reordered: readonly string[] }): string[] {
  const lines = [`- 로드맵 판: v${input.from}${input.to !== input.from ? ` → v${input.to}` : '(그대로)'}`];
  if (input.changelog) lines.push(`- CHANGELOG: ${input.changelog}`);
  if (input.extensionChangelog) lines.push(`- 어휘·레시피: ${input.extensionChangelog}`);
  if (input.reordered.length > 0) lines.push(`- 작업 순서를 바꾼 단계: ${input.reordered.join(', ')}(작업 단계 페이지의 order)`);
  if (input.changes.length > 0) {
    lines.push('', '바뀐 노드·엣지', '');
    for (const change of input.changes) lines.push(`- ${ACTION_WORD[change.action]} ${change.target === 'node' ? '노드' : '엣지'} \`${change.id}\`(${change.kind})${change.fields.length ? `: ${change.fields.join(', ')}` : ''}`);
  }
  const pages = input.issues.filter((issue) => issue.rule === 'H-7' && issue.target).map((issue) => `\`${issue.target}\``);
  if (pages.length > 0) lines.push('', `화면("선행 조건"·"다음 단계")이 바뀌는 작업 단계 페이지(H-7): ${pages.join(', ')}`);
  return lines;
}

/** 이 묶음이 로드맵을 고치는지(crisp-dm.json이나 CHANGELOG.md 초안이 있음) */
export function touchesRoadmap(drafts: readonly Pick<Draft, 'path'>[]): boolean {
  return drafts.some((draft) => draft.path.startsWith('content/roadmap/'));
}

function parseRoadmap(text: string): { raw: unknown; file: RoadmapFile | null } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { raw: null, file: null };
  }
  const parsed = roadmapSchema.safeParse(raw);
  return { raw, file: parsed.success ? parsed.data : null };
}

/** 문제 한 건 → 반영 zip의 검사 목록 한 줄 */
export function issueItem(issue: RoadmapIssue): CheckItem {
  return { level: issue.level, rule: issue.rule, path: issue.file ?? ROADMAP_PATH, line: null, message: formatIssue(issue).slice(0, 2000) };
}

/** 순서를 바꾼 작업 단계 페이지의 단계(order 줄만 바뀐 글 초안) */
function reorderedPhases(drafts: readonly Draft[], kb: KbIndex): string[] {
  const phases = new Set<string>();
  for (const draft of drafts) {
    if (!/^content\/kb\/steps\/.+\.mdx?$/.test(draft.path) || draft.kind !== 'text') continue;
    const page = kb.pages.find((item) => item.path === draft.path);
    const phase = page?.data?.phase;
    if (typeof phase === 'string') phases.add(phase);
  }
  return [...phases].sort();
}

function changeReport(input: { from: number; to: number; changelog: string | null; extensionChangelog: string | null; changes: readonly RoadmapChange[]; issues: readonly RoadmapIssue[]; reordered: readonly string[] }): string {
  const lines = ['# 로드맵 변경 보고서(편집기, 근사)', ''];
  lines.push('> 편집기가 브라우저에서 만든 근사 보고서입니다. 기준은 Pull Request 댓글의 저장소 변경 보고서입니다(로드맵 편집기 정책안 21.4).', '');
  lines.push(`- 판: v${input.from}${input.to !== input.from ? ` → v${input.to}` : '(그대로)'}`);
  if (input.changelog) lines.push(`- CHANGELOG: ${input.changelog}`);
  if (input.extensionChangelog) lines.push(`- 어휘·레시피: ${input.extensionChangelog}`);
  if (input.reordered.length > 0) lines.push(`- 작업 순서를 바꾼 단계: ${input.reordered.map((phase) => PHASE_INFO[phase as keyof typeof PHASE_INFO]?.title ?? phase).join(', ')}`);
  lines.push('');
  if (input.changes.length > 0) {
    lines.push('| 동작 | 대상 | 종류 | 바뀐 필드 | 판 |', '| --- | --- | --- | --- | --- |');
    const word = { add: '추가', remove: '삭제', update: '수정', move: '배치', layout: '손잡이' } as const;
    for (const change of input.changes) {
      lines.push(`| ${word[change.action]} | \`${change.id}\` | ${change.kind} | ${change.fields.join(', ') || '-'} | ${change.bumps ? '+1' : '그대로'} |`);
    }
    lines.push('');
  }
  const notable = input.issues.filter((issue) => issue.level !== 'error');
  if (notable.length > 0) {
    lines.push('## 경고·알림', '');
    for (const issue of notable) lines.push(`- ${formatIssue(issue)}`);
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * 판과 CHANGELOG를 정하고 검사합니다. 판은 main의 판 + 1(판을 올리는 변경이 있을 때)이고 편집 묶음 안에 변경이 여럿이어도 하나만 오릅니다(11.1).
 * CHANGELOG 한 줄은 이 묶음의 CHANGELOG.md 초안에 적힌 그 판의 줄을 쓰고, 없으면 자동 초안을 씁니다.
 */
export function prepareRoadmapExport(input: RoadmapPrepareInput): RoadmapPrepared {
  const base = parseRoadmap(input.baseRoadmap);
  const roadmapDraft = input.drafts.find((draft) => draft.path === ROADMAP_PATH && draft.kind !== 'delete');
  const changelogDraft = input.drafts.find((draft) => draft.path === CHANGELOG_PATH && draft.kind !== 'delete');
  const reordered = reorderedPhases(input.drafts, input.kb);
  const current = roadmapDraft ? parseRoadmap(roadmapDraft.source) : base;
  const baseFile = base.file;
  if (!current.file || !baseFile) {
    const checked = checkRoadmapRules({ raw: current.raw, base: baseFile, kb: input.kb, ...(input.extension ? { extension: input.extension } : {}) });
    const issues = checked.issues.length > 0 ? checked.issues : [{ rule: 'N-1', level: 'error' as const, target: null, message: 'crisp-dm.json을 JSON으로 읽지 못했습니다', fix: '그 필드로 이동' }];
    const commit = roadmapCommitMessage({ version: null, changes: [], reordered, summary: input.summary, roadmapEditor: ROADMAP_EDITOR_VERSION, converter: input.converter });
    return { drafts: input.drafts, issues, items: issues.map(issueItem), changes: [], from: baseFile?.version ?? 1, to: baseFile?.version ?? 1, changelog: null, extensionChangelog: null, suggestedChangelog: '', suggestedExtensionChangelog: '', commit, reordered, changeReport: '', pullRequestLines: [] };
  }
  const editing = checkRoadmapRules({ raw: current.raw, base: baseFile, kb: input.kb, ...(input.extension ? { extension: input.extension } : {}) });
  const changes = editing.changes;
  const from = baseFile.version;
  const to = decideVersion(baseFile, changes);
  const suggested = changelogLine(baseFile, current.file, changes);
  const drafts = [...input.drafts];
  const replace = (path: string, source: string) => {
    const at = drafts.findIndex((draft) => draft.path === path);
    if (at >= 0) drafts[at] = { ...drafts[at]!, source };
  };
  let changelog: string | null = null;
  let changelogText: string | null = input.baseChangelog;
  if (roadmapDraft) {
    const prepared = { ...current.file, version: to };
    replace(ROADMAP_PATH, writeRoadmap(prepared, current.file));
  }
  const upsert = (path: string, source: string, baseSha256: string | null) => {
    if (drafts.some((draft) => draft.path === path)) {
      replace(path, source);
      return;
    }
    const bundleId = input.drafts[0]!.bundleId;
    drafts.push({ key: `${bundleId}|${path}`, bundleId, path, source, baseSha256, isNew: baseSha256 === null, updatedAt: new Date().toISOString(), kind: 'text' });
  };
  // 판이 오르면 레시피를 새 판으로 다시 검사하고, basedOn.roadmapVersion을 새 판으로 고칩니다(10.1, Q-9).
  let extension = input.extension;
  if (extension && to !== from) {
    const recipes = extension.head.recipes.map((recipe) => {
      const text = recipeForVersion(recipe.text, from, to);
      if (text === null) return recipe;
      upsert(recipe.path, text, input.baseSha256?.(recipe.path) ?? null);
      return { path: recipe.path, text };
    });
    extension = { ...extension, head: { ...extension.head, recipes } };
  }
  // CHANGELOG(11.2): 판 표의 줄과 "어휘·레시피 변경" 표의 줄. 판만 맞춘 레시피는 적지 않습니다.
  const extensionLine = input.extension && acceptsExtension(input.extension.base, input.extension.baseKb) ? extensionChangeLine(input.extension.base, input.extension.head) : '';
  const written = extensionLine && changelogDraft && input.baseChangelog !== null ? extensionEntry(changelogDraft.source, input.baseChangelog) : null;
  const extensionChangelog = extensionLine ? (written || extensionLine).slice(0, 400) : null;
  if (input.baseChangelog !== null) {
    if (to !== from) {
      changelog = ((changelogDraft ? changelogEntry(changelogDraft.source, to) : null) || suggested || '로드맵 변경').slice(0, 400);
      changelogText = appendChangelogRow(input.baseChangelog, to, input.today, changelog);
    }
    if (extensionChangelog && changelogText !== null) changelogText = appendExtensionRow(changelogText, input.today, extensionChangelog);
    if (changelogText !== null && changelogText !== input.baseChangelog) upsert(CHANGELOG_PATH, changelogText, input.baseChangelogSha256);
    // 판이 그대로이고 어휘·레시피도 그대로면 CHANGELOG는 바꾸지 않습니다(11.2).
    else if (changelogDraft && changelogText === input.baseChangelog) replace(CHANGELOG_PATH, input.baseChangelog);
  }
  const checked = checkRoadmapRules({
    raw: roadmapDraft ? JSON.parse(drafts.find((draft) => draft.path === ROADMAP_PATH)!.source) : base.raw,
    base: baseFile,
    kb: input.kb,
    prepared: true,
    changelog: to !== from ? changelogText : null,
    ...(extension ? { extension } : {}),
    ...(input.openPullRequests !== undefined ? { openPullRequests: input.openPullRequests } : {}),
  });
  const commit = roadmapCommitMessage({
    version: to !== from ? to : null,
    changes,
    reordered,
    summary: input.summary,
    roadmapEditor: ROADMAP_EDITOR_VERSION,
    converter: input.converter,
    otherFiles: input.drafts.filter((draft) => isExtensionPath(draft.path)).map((draft) => `${draft.kind === 'delete' ? 'remove' : draft.isNew ? 'add' : 'update'} ${draft.path.split('/').pop()!}`),
  });
  return {
    drafts,
    issues: checked.issues,
    items: checked.issues.map(issueItem),
    changes,
    from,
    to,
    changelog,
    extensionChangelog,
    suggestedChangelog: suggested,
    suggestedExtensionChangelog: extensionLine,
    commit,
    reordered,
    changeReport: changeReport({ from, to, changelog, extensionChangelog, changes, issues: checked.issues, reordered }),
    pullRequestLines: pullRequestLines({ from, to, changelog, extensionChangelog, changes, issues: checked.issues, reordered }),
  };
}
