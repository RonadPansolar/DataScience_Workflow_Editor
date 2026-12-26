import { useMemo } from 'react';
import { decodeUtf8 } from '../core/bytes.ts';
import type { DraftInput } from '../core/edit/store.ts';
import { draftKind } from '../core/edit/types.ts';
import { describeError } from '../core/errors.ts';
import type { KbIndex } from '../core/kb/kb-index.ts';
import { reorderTasks, RoadmapEditError } from '../core/roadmap/edit.ts';
import { setOrderLine } from '../core/roadmap/files.ts';
import { checkRoadmapRules, type RoadmapIssue } from '../core/roadmap/rules.ts';
import { ROADMAP_PATH, roadmapSchema, type RoadmapFile } from '../core/roadmap/schema.ts';
import { buildRoadmapView, type PageInfo, type RoadmapView } from '../core/roadmap/view.ts';
import type { RoadmapView as SiteView } from '@dsl/schema';
import type { Catalog } from '@dsl/validate/extension';
import { writeRoadmap } from '../core/roadmap/write.ts';
import { pageInfo } from '../core/library/load.ts';
import { extensionInput } from './extension-input.ts';
import { appStore } from './store.ts';
import { readSourceBytes, type Workspace } from './workspace.ts';

// 로드맵 편집기의 편집(관리자 모드, 로드맵 편집기 정책안 3절 2, 21.5). 고친 로드맵은 편집 묶음의 글 초안
// (content/roadmap/crisp-dm.json, 21.2 쓰기 규칙)으로 바로 저장하고, 순서 바꾸기는 작업 단계 페이지의 order 줄만
// 바꾼 글 초안을 같은 묶음에 함께 넣습니다(4.2). main과 같아지면 초안을 지워 "바뀐 파일 없음"이 됩니다(22.4의 1).

export interface RoadmapWorkspace {
  /** 불러온 main의 로드맵 */
  readonly base: RoadmapFile;
  readonly baseText: string;
  /** 지금 보이는 로드맵(초안이 있으면 초안) */
  readonly file: RoadmapFile | null;
  readonly text: string;
  /** 초안을 JSON으로 읽은 값(검사용) */
  readonly raw: unknown;
  readonly view: RoadmapView | null;
  /** main의 화면 데이터(비교 모드) */
  readonly baseView: RoadmapView | null;
  /** 공용 부품(@dsl/validate)이 만든 사이트와 같은 화면 데이터. 초안이 스키마에 맞지 않으면 null */
  readonly siteView: SiteView | null;
  readonly issues: readonly RoadmapIssue[];
  /** 슬롯마다 고를 수 있는 방법(커버리지 표). 라이브러리가 확장을 받지 않으면 null */
  readonly catalog: Catalog | null;
  /** 이 묶음에 로드맵 초안이 있는가 */
  readonly drafted: boolean;
  readonly kb: KbIndex;
}

function parse(text: string): { raw: unknown; file: RoadmapFile | null } {
  try {
    const raw: unknown = JSON.parse(text);
    const parsed = roadmapSchema.safeParse(raw);
    return { raw, file: parsed.success ? parsed.data : null };
  } catch {
    return { raw: null, file: null };
  }
}

/** 편집 묶음의 초안을 얹은 로드맵과 그 검사 결과 */
export function useRoadmapWorkspace(workspace: Workspace | null, base: RoadmapFile | null, baseText: string | null): RoadmapWorkspace | null {
  return useMemo(() => {
    if (!workspace || !base || baseText === null) return null;
    const draft = workspace.drafts.find((item) => item.path === ROADMAP_PATH && draftKind(item) !== 'delete');
    const text = draft?.source ?? baseText;
    const { raw, file } = draft ? parse(text) : { raw: JSON.parse(baseText) as unknown, file: base };
    const kb = workspace.overlay.kb;
    const pageOf = (id: string): PageInfo | null => {
      const page = kb.byId.get(id);
      return page && page.root === 'content/kb' ? pageInfo(page) : null;
    };
    const view = file ? buildRoadmapView(file, pageOf) : null;
    const baseView = buildRoadmapView(base, pageOf);
    const checked = checkRoadmapRules({ raw, base, kb, extension: extensionInput(workspace.source, workspace.files, workspace.drafts) });
    return { base, baseText, file, text, raw, view, baseView, siteView: checked.view, issues: checked.issues, catalog: checked.catalog, drafted: Boolean(draft), kb };
  }, [workspace, base, baseText]);
}

/** 편집할 수 있는지와 할 수 없으면 그 까닭(13.5: 원인과 다음 행동) */
export function editBlockReason(workspace: Workspace | null, roadmap: RoadmapWorkspace | null): string | null {
  if (!workspace) return '라이브러리를 불러오는 중입니다.';
  if (!roadmap) return '불러온 라이브러리에 로드맵이 없습니다.';
  if (!workspace.bundle) return '편집 묶음이 없습니다. 파일 → 편집 묶음 열기(편집 묶음 화면)에서 묶음을 만들면 고칠 수 있습니다.';
  if (!roadmap.file) return '로드맵 초안을 읽지 못했습니다. 편집 묶음 화면에서 로드맵 초안을 버리고 다시 고치세요.';
  return null;
}

/**
 * 로드맵 하나를 고쳐 초안으로 저장합니다(1초 묶음 없이 바로, 21.5). 고친 결과가 main과 바이트까지 같으면 초안을 지웁니다.
 * 성공하면 저장한 글을 돌려주고(되돌리기 기록), 규칙에 걸린 조작이면 알리고 null을 돌려줍니다.
 */
export async function saveRoadmap(workspace: Workspace, roadmap: RoadmapWorkspace, next: RoadmapFile, label: string): Promise<string | null> {
  const bundle = workspace.bundle;
  if (!bundle || !roadmap.file) return null;
  const text = writeRoadmap(next, roadmap.file);
  return saveRoadmapText(workspace, roadmap, text, label);
}

/** 로드맵 글을 그대로 초안으로 둡니다(되돌리기·다시 하기). */
export async function saveRoadmapText(workspace: Workspace, roadmap: RoadmapWorkspace, text: string, _label: string): Promise<string | null> {
  const bundle = workspace.bundle;
  if (!bundle) return null;
  if (text === roadmap.text) return text;
  try {
    if (text === roadmap.baseText) {
      if (roadmap.drafted) await appStore.discardDraft(bundle.id, ROADMAP_PATH);
    } else {
      const sha = workspace.source.files.find((file) => file.path === ROADMAP_PATH)?.sha256 ?? null;
      await appStore.saveDraft({ bundleId: bundle.id, path: ROADMAP_PATH, source: text, baseSha256: sha, isNew: sha === null, kind: 'text' });
    }
    return text;
  } catch {
    return null;
  }
}

/**
 * 화면이 다시 그려지기 전에 이어서 누른 조작도 앞의 것을 덮지 않게, 저장된 초안을 다시 읽어 그 위에 얹습니다.
 * 달라진 것이 없으면 받은 것을 그대로 돌려줍니다.
 */
export async function latestRoadmap(workspace: Workspace, roadmap: RoadmapWorkspace): Promise<RoadmapWorkspace> {
  if (!workspace.bundle) return roadmap;
  const draft = await appStore.readDraft(workspace.bundle.id, ROADMAP_PATH);
  const text = draft && draftKind(draft) !== 'delete' ? draft.source : roadmap.baseText;
  if (text === roadmap.text) return roadmap;
  const { raw, file } = draft ? parse(text) : { raw: null, file: roadmap.base };
  return { ...roadmap, text, raw, file, drafted: Boolean(draft) };
}

/** 조작을 실행하고 저장합니다. 편집 규칙(구조 잠금 등)에 걸리면 까닭을 알립니다. */
export async function editRoadmap(workspace: Workspace | null, roadmap: RoadmapWorkspace | null, label: string, op: (file: RoadmapFile) => RoadmapFile): Promise<string | null> {
  const reason = editBlockReason(workspace, roadmap);
  if (reason) {
    appStore.toast('info', `${label}: ${reason}`);
    return null;
  }
  let next: RoadmapFile;
  try {
    next = op(roadmap!.file!);
  } catch (error) {
    appStore.toast(error instanceof RoadmapEditError ? 'warning' : 'error', `${label}: ${error instanceof RoadmapEditError ? error.message : describeError(error).title}`);
    return null;
  }
  return saveRoadmap(workspace!, roadmap!, next, label);
}

/**
 * 같은 단계 안 순서 바꾸기(4.2, 16.4): 작업 단계 페이지의 order를 다시 매긴 글 초안과(속성 블록의 order 줄만 바꿈),
 * rewire가 참이면 그 단계의 sequence 엣지를 새 순서로 다시 이은 로드맵 초안을 한 번에 저장합니다.
 * 다른 편집 묶음이 그 페이지를 고치고 있으면 아무것도 바꾸지 않습니다(정책 12.1 잠금).
 */
export async function reorderRoadmap(
  workspace: Workspace | null,
  roadmap: RoadmapWorkspace | null,
  phaseId: string,
  ordered: readonly string[],
  rewire: boolean,
): Promise<boolean> {
  const label = '작업 순서 바꾸기';
  const reason = editBlockReason(workspace, roadmap);
  if (reason) {
    appStore.toast('info', `${label}: ${reason}`);
    return false;
  }
  const kb = roadmap!.kb;
  const orderOf = (id: string) => kb.byId.get(id)?.order ?? null;
  let plan: ReturnType<typeof reorderTasks>;
  try {
    plan = reorderTasks(roadmap!.file!, phaseId, ordered, orderOf);
  } catch (error) {
    appStore.toast('warning', `${label}: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  if (plan.orders.size === 0) return true;
  const bundle = workspace!.bundle!;
  const drafts: DraftInput[] = [];
  const removeDrafts: string[] = [];
  for (const [id, order] of plan.orders) {
    const page = kb.byId.get(id);
    if (!page) {
      appStore.toast('error', `${label}: 작업 ${id}의 작업 단계 페이지를 찾지 못했습니다.`);
      return false;
    }
    const existing = workspace!.drafts.find((draft) => draft.path === page.path && draftKind(draft) !== 'delete');
    const sha = workspace!.source.files.find((file) => file.path === page.path)?.sha256 ?? null;
    const bytes = workspace!.files.read(page.path) ?? (await readSourceBytes(workspace!.source, page.path));
    const repoText = bytes ? decodeUtf8(bytes, false) : null;
    const text = existing ? existing.source : repoText;
    const next = text === null ? null : setOrderLine(text, order);
    if (next === null) {
      appStore.toast('error', `${label}: ${page.path}의 속성 블록에서 order 줄을 찾지 못했습니다. 데이터베이스 편집기에서 order를 적으세요.`);
      return false;
    }
    // 저장소 글과 같아지면(처음 순서로 되돌림) 순서만 바꾼 글 초안은 지웁니다.
    if (next === repoText && (!existing || draftKind(existing) === 'text')) {
      if (existing) removeDrafts.push(page.path);
      continue;
    }
    drafts.push({ bundleId: bundle.id, path: page.path, source: next, baseSha256: existing ? existing.baseSha256 : sha, isNew: existing ? existing.isNew : false, kind: existing ? draftKind(existing) : 'text' });
  }
  if (rewire && plan.rewired) {
    const text = writeRoadmap(plan.rewired, roadmap!.file!);
    const sha = workspace!.source.files.find((file) => file.path === ROADMAP_PATH)?.sha256 ?? null;
    if (text !== roadmap!.baseText) drafts.push({ bundleId: bundle.id, path: ROADMAP_PATH, source: text, baseSha256: sha, isNew: false, kind: 'text' });
    else if (roadmap!.drafted) removeDrafts.push(ROADMAP_PATH);
  }
  const ok = await appStore.applyChanges(bundle.id, { drafts, removeDrafts }, `${label}를 저장하지 못했습니다.`);
  if (ok) appStore.toast('success', `${label}: 작업 단계 페이지 ${plan.orders.size}쪽의 order${rewire && plan.rewired ? '와 sequence 엣지' : ''}를 이 편집 묶음에 담았습니다.`);
  return ok;
}
