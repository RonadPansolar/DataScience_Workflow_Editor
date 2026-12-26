import { buildRoadmapView as buildLibraryView, feedbackStandsIn, layoutRoadmap, type RoadmapPage } from '@dsl/validate';
import { allowedEdgeTypes as sharedAllowedEdgeTypes, connectReason as sharedConnectReason, edgeEndpointsAllowed, phaseIndexOf } from '@dsl/validate/edges';
import type { RoadmapView as LibraryView } from '@dsl/schema';
import { listProp, stringProp } from '../kb/front-matter.ts';
import type { Catalog } from '@dsl/validate/extension';
import type { KbIndex } from '../kb/kb-index.ts';
import { acceptsExtension, checkExtensionRules, extensionData, type ExtensionInput } from './extension.ts';
import { pagesAffectedByEdges, removedTasks, roadmapChanges, type RoadmapChange } from './changes.ts';
import { PHASES, roadmapSchema, type Phase, type RoadmapFile, type RoadmapFileEdge, type RoadmapFileNode } from './schema.ts';

// 로드맵 편집기 검사(로드맵 편집기 정책안 12.4의 N·E·G·H 규칙과 12.5의 S·M·K·Q 규칙).
// 저장소 검사와 같은 규칙(12.6 대응표)은 라이브러리 공용 부품 @dsl/validate가 내는 결과와 문장을 그대로 쓰고,
// 저장소 검사에 없는 규칙(구조 잠금, 엣지 끝점, 판 등)은 여기서 더합니다. 확장 규칙(S·M·K·Q)은 extension.ts가 공용 부품으로 봅니다.

export type IssueLevel = 'error' | 'warning' | 'notice';

export interface RoadmapIssue {
  readonly rule: string;
  readonly level: IssueLevel;
  /** 노드·엣지 id. 없으면 로드맵 전체 */
  readonly target: string | null;
  readonly message: string;
  /** 빠른 고침 이름(12.4 표). 없으면 null */
  readonly fix: string | null;
  /** 로드맵 파일이 아닌 파일의 문제면 그 경로 */
  readonly file?: string;
  /** 문제가 난 슬롯의 id(target은 그 작업) */
  readonly slot?: string;
  /** 문제가 난 어휘 값 `{묶음}.{값}` */
  readonly term?: string;
  /** 문제가 난 레시피의 파일 */
  readonly recipe?: string;
}

/** 12.4 표의 빠른 고침 이름 */
export const QUICK_FIX: Readonly<Record<string, string>> = {
  'N-1': '그 필드로 이동',
  'N-2': '새 id 제안',
  'N-4': 'main의 값으로 되돌리기',
  'N-5': '데이터베이스 편집기에서 페이지 열기',
  'N-6': '단계 고르기',
  'N-7': '페이지 열기',
  'N-8': '순서 다시 매기기',
  'N-9': '갈래 더하기',
  'N-10': '엣지 잇기',
  'N-11': '표기 지우기',
  'N-12': '형식에 맞는 id 제안',
  'N-13': '개요 페이지 열기',
  'E-1': '엣지 지우기',
  'E-2': '종류 바꾸기',
  'E-3': '겹친 엣지 지우기',
  'E-4': '방향 뒤집기',
  'E-5': '라벨 입력',
  'E-6': '순환을 닫는 엣지를 feedback으로 바꾸기',
  'E-7': '닿지 않는 작업 강조',
  'E-9': '형식에 맞는 id 제안',
  'E-10': '자동 모양으로',
  'G-1': '이 단계 자동 배치',
  'G-2': '이 단계 자동 배치',
  'G-3': '상자 자리 되돌리기',
  'G-4': '자동 배치',
  'G-5': '이 단계 자동 배치',
  'H-1': '판 맞추기',
  'H-2': 'main의 판으로 되돌리기',
  'H-3': '한 줄 초안 다시 만들기',
  'H-4': '그 Pull Request 열기',
  'H-5': '확장 데이터는 초안에 두고 반영에서 빼기',
  'H-7': '미리보기 열기',
  'S-1': '그 필드로 이동',
  'S-2': '값 고르기',
  'S-3': '그 방법 보기',
  'S-4': '기본값(1, 1)으로',
  'S-5': 'single로 바꾸기',
  'S-6': '그 레시피 열기',
  'S-7': '커버리지 표 열기',
  'M-1': '옛 id를 former_ids에 남기기',
  'M-2': '값 고르기',
  'M-3': '방법군 페이지 만들기',
  'M-5': '폐기로 바꾸기',
  'M-6': '빠진 항목 목록',
  'M-7': '빠진 항목 목록',
  'M-8': '목록 뷰 지우기',
  'M-9': '든 방법의 공개 기준 보기',
  'K-1': '그 값으로 이동',
  'K-2': '폐기로 바꾸기',
  'K-3': 'replaced_by 값으로 바꾸기',
  'K-4': 'replaced_by 값으로 바꾸기',
  'K-5': '값 고르기',
  'Q-1': '그 필드로 이동',
  'Q-2': '그 슬롯 열기',
  'Q-3': '그 슬롯 열기',
  'Q-4': '방법 빼기',
  'Q-5': '조합 수 계산 보기',
  'Q-6': 'variants 슬롯 줄이기',
  'Q-7': '순서 되돌리기',
  'Q-8': '사유 입력',
  'Q-9': '다시 검사하고 판 고치기',
  'Q-10': 'replaced_by 방법으로 바꾸기',
};

/** 12.7의 모양: `[규칙 번호] 위치 내용 — 빠른 고침` */
export function formatIssue(issue: RoadmapIssue): string {
  const where = issue.target ?? issue.file ?? 'content/roadmap/crisp-dm.json';
  return `[${issue.rule}] ${where} ${issue.message}${issue.fix ? ` — ${issue.fix}` : ''}`;
}

export interface OpenRoadmapPullRequest {
  readonly number: number;
  readonly url: string;
  readonly title: string;
}

export interface RoadmapCheckInput {
  /** 초안 crisp-dm.json을 JSON으로 읽은 값 */
  readonly raw: unknown;
  /** 불러온 main의 로드맵(구조 잠금, 새 id, 판 비교의 기준). 없으면 그 규칙을 건너뜀 */
  readonly base: RoadmapFile | null;
  /** 편집 묶음의 페이지 초안을 얹은 지식 베이스 색인 */
  readonly kb: KbIndex;
  /** 판을 정한 뒤의 검사인지(H-1·H-3을 봄). 편집하는 동안은 false */
  readonly prepared?: boolean;
  /** 내보낼 CHANGELOG.md 글(H-3) */
  readonly changelog?: string | null;
  /** 열린 로드맵 Pull Request(H-4). undefined면 확인하지 않음, null이면 확인하지 못함(인터넷 없음 등) */
  readonly openPullRequests?: readonly OpenRoadmapPullRequest[] | null;
  /** 어휘·레시피와 main의 지식 베이스(확장 규칙과 H-5). 없으면 라이브러리가 확장을 받지 않는 것으로 봄 */
  readonly extension?: ExtensionInput;
}

export interface RoadmapCheckResult {
  readonly file: RoadmapFile | null;
  readonly issues: readonly RoadmapIssue[];
  readonly changes: readonly RoadmapChange[];
  readonly view: LibraryView | null;
  /** 방법·방법군·슬롯을 합친 색인(커버리지 표). 라이브러리가 확장을 받지 않으면 null */
  readonly catalog: Catalog | null;
}

/** 편집기 색인 → @dsl/validate가 읽는 페이지 모양(라이브러리 색인의 IndexPage와 같은 필드) */
export function validatePages(kb: KbIndex): Record<string, RoadmapPage> {
  const pages: Record<string, RoadmapPage> = {};
  const errorSteps = new Map<string, string[]>();
  for (const page of kb.pages) {
    if (page.root !== 'content/kb' || page.type !== 'error') continue;
    for (const step of listProp(page.data, 'steps')) (errorSteps.get(step) ?? errorSteps.set(step, []).get(step)!).push(page.id);
  }
  for (const page of kb.pages) {
    if (page.root !== 'content/kb' || pages[page.id]) continue;
    const level = stringProp(page.data, 'level');
    pages[page.id] = {
      id: page.id,
      type: page.type ?? '',
      title: page.title,
      description: stringProp(page.data, 'description') ?? '',
      url: '',
      file: page.path,
      status: (page.status ?? 'draft') as RoadmapPage['status'],
      ...(level === 'beginner' || level === 'intermediate' || level === 'advanced' ? { level } : {}),
      aliases: page.aliases,
      props: page.data ?? {},
      relations: { theories: listProp(page.data, 'theories'), code: listProp(page.data, 'code') },
      reverse: { 'error.steps': errorSteps.get(page.id) ?? [] },
    };
  }
  return pages;
}

const NEW_NODE_ID: Partial<Record<RoadmapFileNode['type'], RegExp>> = {
  decision: /^dec-[a-z0-9]+(?:-[a-z0-9]+)*$/,
  deliverable: /^deliv-[a-z0-9]+(?:-[a-z0-9]+)*$/,
};
const MARKDOWN = /\*\*|__|`|\[\[|\]\(|~~|^\s*#{1,6}\s|^\s*[-*+]\s|^\s*>\s/m;

/**
 * 5.1 표의 엣지 규칙은 공용 부품 @dsl/validate/edges(라이브러리 사이트의 작업자 모드와 같은 코드, 정책안 24.3)를 씁니다.
 * 로드맵 파일(RoadmapFile)이 그대로 맞는 모양이라 그대로 넘깁니다.
 */
function endpointsAllowed(edge: RoadmapFileEdge, from: RoadmapFileNode, to: RoadmapFileNode, nodes: ReadonlyMap<string, RoadmapFileNode>): boolean {
  return edgeEndpointsAllowed(edge.type, from, to, nodes);
}

/**
 * 출발·도착 쌍에 만들 수 있는 엣지 종류(5.1 표, E-3 겹침, E-4 feedback 방향). 잇기 도구와 엣지 창이 씁니다(16.3).
 * orderOf는 작업의 순서(페이지 order)입니다.
 */
export function allowedEdgeTypes(file: RoadmapFile, fromId: string, toId: string, orderOf: (id: string) => number | null): RoadmapFileEdge['type'][] {
  return sharedAllowedEdgeTypes(file, fromId, toId, orderOf);
}

/** 잇지 못하는 까닭(16.3 "만들 수 없는 쌍"). 이을 수 있으면 null */
export function connectReason(file: RoadmapFile, fromId: string, toId: string, orderOf: (id: string) => number | null): string | null {
  return sharedConnectReason(file, fromId, toId, orderOf);
}

function edgeIdPattern(edge: RoadmapFileEdge, from: RoadmapFileNode | undefined, to: RoadmapFileNode | undefined): RegExp {
  if (edge.type === 'feedback') return /^f-[a-z0-9]+(?:-[a-z0-9]+)*$/;
  if (edge.type === 'branch') return /^b-[a-z0-9]+(?:-[a-z0-9]+)*$/;
  if (from?.type === 'phase' && to?.type === 'phase') return /^p-(?:bu|du|dp|mo|ev|de)-(?:bu|du|dp|mo|ev|de)$/;
  if (to?.type === 'deliverable') return /^d-[a-z0-9]+(?:-[a-z0-9]+)*$/;
  return /^s-(?:bu|du|dp|mo|ev|de)-\d+$/;
}

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** 로드맵 편집기 검사(12.1의 편집기 검사, prepared면 내보내기 전 검사의 H 규칙까지) */
export function checkRoadmapRules(input: RoadmapCheckInput): RoadmapCheckResult {
  const issues: RoadmapIssue[] = [];
  const add = (rule: string, level: IssueLevel, target: string | null, message: string, file?: string, place: Pick<RoadmapIssue, 'slot' | 'term'> = {}) =>
    issues.push({ rule, level, target, message, fix: level === 'notice' && rule === 'N-9' ? null : (QUICK_FIX[rule] ?? null), ...(file ? { file } : {}), ...place });

  // H-5: 라이브러리가 아직 받지 않는 확장 데이터(슬롯)
  const accepts = input.extension ? acceptsExtension(input.extension.base, input.extension.baseKb) : false;
  const rawNodes = (input.raw as { nodes?: unknown } | null)?.nodes;
  if (!accepts && Array.isArray(rawNodes)) {
    for (const node of rawNodes) {
      if (node && typeof node === 'object' && 'slots' in node) {
        add('H-5', 'error', String((node as { id?: unknown }).id ?? '') || null, '라이브러리 main이 아직 슬롯(확장 스키마)을 받지 않아 반영할 수 없습니다');
      }
    }
  }

  if (!accepts && input.extension) {
    for (const item of extensionData(input.extension.head, input.kb)) {
      add('H-5', 'error', null, `라이브러리 main이 아직 ${item.what}(확장 스키마)를 받지 않아 반영할 수 없습니다`, item.file);
    }
  }

  // 저장소 검사와 같은 규칙: @dsl/validate의 결과와 문장을 그대로 씁니다(12.6).
  const pages = validatePages(input.kb);
  const library = buildLibraryView(input.raw, pages);
  for (const finding of library.findings) add(finding.rule, finding.level, finding.target ?? null, finding.message, finding.file);
  const parsed = roadmapSchema.safeParse(input.raw);
  if (!parsed.success) return { file: null, issues, changes: [], view: null, catalog: null };
  const file = parsed.data;
  const nodes = new Map(file.nodes.map((node) => [node.id, node]));
  const base = input.base;
  const baseNodes = new Map((base?.nodes ?? []).map((node) => [node.id, node]));
  const baseEdges = new Set((base?.edges ?? []).map((edge) => edge.id));

  let catalog: Catalog | null = null;
  // S·M·K·Q: 확장 규칙(12.5). 라이브러리가 확장을 받을 때만 봅니다(그 전에는 H-5가 막음).
  if (accepts && input.extension) {
    const extension = checkExtensionRules({ ...input.extension, roadmap: file, baseRoadmap: base, kb: input.kb });
    catalog = extension.catalog;
    for (const issue of extension.issues) add(issue.rule, issue.level, issue.target, issue.message, issue.file, { ...(issue.slot ? { slot: issue.slot } : {}), ...(issue.term ? { term: issue.term } : {}), ...(issue.recipe ? { recipe: issue.recipe } : {}) });
  }

  // N-2: 노드와 엣지를 합쳐 id가 겹침(저장소 검사는 따로 봄)
  for (const edge of file.edges) if (nodes.has(edge.id)) add('N-2', 'error', edge.id, `엣지 id "${edge.id}"가 노드 id와 겹칩니다`);

  // N-4: 구조 잠금(2.3)
  if (base) {
    for (const before of base.nodes) {
      if (before.type !== 'phase' && before.type !== 'task') continue;
      const now = nodes.get(before.id);
      if (!now) add('N-4', 'error', before.id, `${before.type === 'phase' ? '단계' : '작업'} 노드를 지울 수 없습니다(구조 잠금)`);
      else if (now.type !== before.type) add('N-4', 'error', before.id, '단계·작업 노드의 종류를 바꿀 수 없습니다(구조 잠금)');
      else if (now.type === 'phase' && before.type === 'phase' && (now.phase !== before.phase || now.title !== before.title)) {
        add('N-4', 'error', before.id, '단계의 phase와 title(CRISP-DM 이름)은 바꿀 수 없습니다(구조 잠금)');
      } else if (now.type === 'task' && before.type === 'task' && now.parent !== before.parent) add('N-4', 'error', before.id, '작업의 parent는 바꿀 수 없습니다(구조 잠금)');
    }
    for (const node of file.nodes) {
      if ((node.type === 'phase' || node.type === 'task') && !baseNodes.has(node.id)) {
        add('N-4', 'error', node.id, `${node.type === 'phase' ? '단계' : '작업'} 노드를 더할 수 없습니다(구조 잠금)`);
      }
    }
  }

  // N-6: 판단 노드의 parent(저장소 검사는 작업만 봄)
  for (const node of file.nodes) {
    if (node.type === 'decision' && nodes.get(node.parent)?.type !== 'phase') add('N-6', 'error', node.id, `판단 노드 "${node.id}"의 parent "${node.parent}"가 phase 노드가 아닙니다`);
  }

  // N-9: 한 판단 안에서 라벨이 겹침
  for (const node of file.nodes) {
    if (node.type !== 'decision') continue;
    const labels = file.edges.filter((edge) => edge.from === node.id && edge.type === 'branch' && edge.label).map((edge) => edge.label!.trim());
    const dup = labels.filter((label, i) => labels.indexOf(label) !== i);
    if (dup.length > 0) add('N-9', 'error', node.id, `판단 "${node.id}"의 갈래 라벨 "${dup[0]}"가 겹칩니다`);
    if (labels.length === 1 && feedbackStandsIn(file, node.id)) {
      add('N-9', 'notice', node.id, `판단 "${node.id}"의 갈래가 하나뿐이라, 그 단계의 되돌아가기 화살표가 나머지 답(아니오)을 대신합니다. 이대로 두어도 되고, 고칠 것은 없습니다`);
    }
  }

  // N-10: 최종 산출물로 들어오는 배포 단계의 sequence
  for (const node of file.nodes) {
    if (node.type !== 'deliverable') continue;
    const fed = file.edges.some((edge) => edge.to === node.id && edge.type === 'sequence' && phaseIndexOf(edge.from, nodes) === PHASES.indexOf('de'));
    if (!fed) add('N-10', 'warning', node.id, '배포 단계에서 들어오는 sequence 엣지가 없습니다');
  }

  // N-11: 글자 필드의 여러 줄 제목, 마크다운 표기
  for (const node of file.nodes) {
    const title = 'title' in node ? node.title : undefined;
    const description = 'description' in node ? node.description : undefined;
    if (title && /\n/.test(title)) add('N-11', 'warning', node.id, '제목이 여러 줄입니다. 한 줄로 씁니다');
    if ((title && MARKDOWN.test(title)) || (description && MARKDOWN.test(description))) add('N-11', 'warning', node.id, '글자 필드에 마크다운 표기가 있습니다. 사이트는 글자를 그대로 보입니다');
  }

  // N-12, E-9: 새로 만든 노드·엣지의 id 형식(4.1, 5.2)
  for (const node of file.nodes) {
    const pattern = NEW_NODE_ID[node.type];
    if (pattern && !baseNodes.has(node.id) && !pattern.test(node.id)) {
      add('N-12', 'warning', node.id, `새 ${node.type === 'decision' ? '판단' : '최종 산출물'} 노드의 id가 ${node.type === 'decision' ? 'dec-' : 'deliv-'}{이름} 모양이 아닙니다`);
    }
  }
  for (const edge of file.edges) {
    if (baseEdges.has(edge.id)) continue;
    if (!edgeIdPattern(edge, nodes.get(edge.from), nodes.get(edge.to)).test(edge.id)) add('E-9', 'warning', edge.id, '새 엣지의 id가 5.2의 형식이 아닙니다');
  }

  // N-13: 단계 노드와 단계 개요 페이지의 설명
  for (const node of file.nodes) {
    if (node.type !== 'phase' || !node.description) continue;
    const hub = input.kb.byId.get(node.id);
    const hubDescription = hub ? stringProp(hub.data, 'description') : null;
    if (hubDescription && hubDescription.trim() !== node.description.trim()) add('N-13', 'notice', node.id, '단계 노드의 설명이 단계 개요 페이지의 설명과 다릅니다');
  }

  // E-2~E-5, E-8: 엣지 끝점, 겹침, 방향, 라벨
  const seen = new Set<string>();
  const orderOf = (id: string) => (pages[id]?.props.order as number | undefined) ?? null;
  for (const edge of file.edges) {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (edge.from === edge.to) add('E-3', 'error', edge.id, '출발과 도착이 같은 엣지입니다');
    const key = `${edge.type}|${edge.from}|${edge.to}`;
    if (seen.has(key)) add('E-3', 'error', edge.id, `종류·출발·도착이 같은 엣지가 이미 있습니다(${edge.from} → ${edge.to})`);
    seen.add(key);
    if (!from || !to || edge.from === edge.to) continue;
    if (!endpointsAllowed(edge, from, to, nodes)) add('E-2', 'error', edge.id, `${edge.type} 엣지는 ${from.type}에서 ${to.type}으로 이을 수 없습니다(5.1)`);
    if (edge.type === 'feedback') {
      let backward: boolean | null = null;
      if (from.type === 'phase' && to.type === 'phase') backward = PHASES.indexOf(to.phase) < PHASES.indexOf(from.phase);
      else if (from.type === 'task' && to.type === 'task' && from.parent === to.parent) {
        const a = orderOf(from.id);
        const b = orderOf(to.id);
        backward = a !== null && b !== null ? b < a : null;
      }
      if (backward === false) add('E-4', 'error', edge.id, 'feedback의 도착이 출발보다 앞이 아닙니다');
      if (!edge.label?.trim()) add('E-8', 'warning', edge.id, 'feedback에 되돌아가는 이유를 라벨로 적는 것을 권합니다');
    }
    if (edge.type === 'branch' && !edge.label?.trim()) add('E-5', 'error', edge.id, 'branch 엣지에 라벨이 없습니다');
    if (edge.type === 'sequence' && edge.label) add('E-8', 'warning', edge.id, 'sequence 엣지에는 라벨을 쓰지 않습니다');
    if (edge.label && [...edge.label].length > 15) add('E-8', 'warning', edge.id, '라벨이 15자를 넘습니다. 선 위에 보이므로 짧게 씁니다');
  }

  // G-3~G-5: 배치(저장소 검사와 같은 배치 계산)
  const pos = layoutRoadmap(file, (id) => (pages[id]?.props.order as number | undefined) ?? undefined);
  const phaseNodes = file.nodes.filter((node) => node.type === 'phase');
  for (let i = 0; i < phaseNodes.length; i++) {
    for (let j = i + 1; j < phaseNodes.length; j++) {
      const a = pos.get(phaseNodes[i]!.id);
      const b = pos.get(phaseNodes[j]!.id);
      if (a && b && overlaps(a, b)) add('G-3', 'error', phaseNodes[j]!.id, `단계 상자 "${phaseNodes[i]!.id}"와 "${phaseNodes[j]!.id}"가 겹칩니다`);
    }
  }
  const deploy = file.nodes.find((node): node is Extract<RoadmapFileNode, { type: 'phase' }> => node.type === 'phase' && node.phase === 'de');
  const deployRect = deploy ? pos.get(deploy.id) : undefined;
  const deliverables = file.nodes.filter((node) => node.type === 'deliverable');
  for (const [i, node] of deliverables.entries()) {
    const r = pos.get(node.id);
    if (!r) continue;
    if (deployRect && r.y < deployRect.y + deployRect.height) add('G-4', 'error', node.id, '최종 산출물이 배포 단계 상자 바닥보다 위에 있습니다');
    for (const other of deliverables.slice(i + 1)) {
      const o = pos.get(other.id);
      if (o && overlaps(r, o)) add('G-4', 'error', other.id, `최종 산출물 "${node.id}"와 "${other.id}"가 겹칩니다`);
    }
  }
  for (const phase of phaseNodes) {
    const tasks = file.nodes.filter((node): node is Extract<RoadmapFileNode, { type: 'task' }> => node.type === 'task' && node.parent === phase.id);
    if (!tasks.some((task) => task.x !== undefined || task.y !== undefined)) continue;
    const byOrder = [...tasks].sort((a, b) => (orderOf(a.id) ?? 0) - (orderOf(b.id) ?? 0)).map((task) => task.id);
    const byScreen = [...tasks].sort((a, b) => pos.get(a.id)!.y - pos.get(b.id)!.y).map((task) => task.id);
    if (byOrder.join() !== byScreen.join()) add('G-5', 'warning', phase.id, '좌표를 적은 작업이 있어 화면의 위아래 순서와 작업 단계 페이지의 order가 어긋납니다');
  }

  // H 규칙: 판, CHANGELOG, 열린 로드맵 Pull Request(3절, 11절)
  const changes = base ? roadmapChanges(base, file) : [];
  if (base) {
    const bumps = changes.some((change) => change.bumps);
    if (input.prepared) {
      if (bumps && file.version !== base.version + 1) add('H-1', 'error', null, `판을 올리는 변경이 있어 판은 v${base.version + 1}이어야 합니다(지금 v${file.version})`);
      if (bumps && file.version === base.version + 1 && input.changelog !== undefined) {
        const row = new RegExp(`^\\|\\s*${file.version}\\s*\\|`, 'm');
        if (!input.changelog || !row.test(input.changelog)) add('H-3', 'error', null, `CHANGELOG 판 표에 v${file.version} 줄이 없습니다`);
      }
      if (input.openPullRequests === null) add('H-4', 'notice', null, '열린 로드맵 Pull Request를 확인하지 못했습니다(인터넷 연결). 적용하는 쪽이 적용 직전에 다시 확인합니다');
      for (const pr of input.openPullRequests ?? []) add('H-4', 'error', null, `로드맵을 바꾸는 Pull Request #${pr.number}("${pr.title}")가 열려 있습니다. 그 Pull Request가 닫힐 때까지 내보낼 수 없습니다`);
    }
    if (!bumps && file.version !== base.version) add('H-2', 'warning', null, `판을 올리는 변경이 없는데 판이 v${base.version}에서 v${file.version}로 바뀌었습니다`);
    if (bumps) {
      const removed = removedTasks(base, file);
      add('H-6', 'notice', null, `판이 오릅니다. 방문자 탭의 임시 편집이 초기화됩니다${removed.length ? `. 지운 작업(${removed.join(', ')})의 완료 기록이 사라집니다` : ''}`);
    }
    for (const id of pagesAffectedByEdges(base, file, changes)) add('H-7', 'notice', id, '엣지가 바뀌어 이 작업 단계 페이지의 "선행 조건"·"다음 단계"가 달라집니다');
  }

  return { file, issues, changes, view: library.view ?? null, catalog };
}

/** 로드맵을 고치지 않고 방법·방법군 페이지만 고친 묶음의 검사: 확장 규칙(S·M·K·Q)과 H-5 */
export function checkMethodPages(input: { readonly extension: ExtensionInput; readonly roadmap: RoadmapFile | null; readonly kb: KbIndex }): RoadmapIssue[] {
  const { extension, roadmap, kb } = input;
  const issue = (rule: string, level: IssueLevel, target: string | null, message: string, file: string): RoadmapIssue => ({ rule, level, target, message, fix: QUICK_FIX[rule] ?? null, file });
  if (!acceptsExtension(extension.base, extension.baseKb)) {
    return extensionData(extension.head, kb).map((item) => issue('H-5', 'error', null, `라이브러리 main이 아직 ${item.what}(확장 스키마)를 받지 않아 반영할 수 없습니다`, item.file));
  }
  return checkExtensionRules({ ...extension, roadmap, baseRoadmap: roadmap, kb }).issues.map((item) => issue(item.rule, item.level, item.target, item.message, item.file));
}

/** 단계 id → 단계 기호(phase-du → du) */
export function phaseOfNode(file: RoadmapFile, id: string): Phase | null {
  const nodes = new Map(file.nodes.map((node) => [node.id, node]));
  const index = phaseIndexOf(id, nodes);
  return index === null ? null : PHASES[index]!;
}
