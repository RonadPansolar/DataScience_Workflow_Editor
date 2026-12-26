import { useMemo } from 'react';
import { vocabSchema, type Recipe, type Vocab } from '@dsl/schema/extension';
import { decodeUtf8 } from '../core/bytes.ts';
import { siteUrlOf } from '../core/convert/context.ts';
import { reversePage } from '../core/convert/reverse.ts';
import { fillTemplate, findReferences, hasAddress, movedAssetPath, readProperties, rewriteReferences, writeProperties, type RenameChange } from '../core/edit/page-ops.ts';
import type { AssetInput, DraftInput } from '../core/edit/store.ts';
import { draftKey, draftKind, type Draft, type DraftAsset } from '../core/edit/types.ts';
import { EditorError } from '../core/errors.ts';
import { listProp } from '../core/kb/front-matter.ts';
import type { KbIndex, KbPage } from '../core/kb/kb-index.ts';
import { acceptsExtension, VOCAB_PATH, writeRecipe, writeVocab } from '../core/roadmap/extension.ts';
import { parseRecipe } from '../core/roadmap/recipes.ts';
import {
  addMethodsMenu,
  buildTaxonomy,
  childrenOf,
  familyFolderName,
  folderOfParent,
  KB_MENU,
  menuName,
  METHODS_DIR,
  METHODS_HUB,
  newMethodStructure,
  planMoves,
  siblingsOf,
  writeMenu,
  type ExampleProfile,
  type NodeUse,
  type Taxonomy,
  type TaxonomyNode,
} from '../core/roadmap/taxonomy.ts';
import { lockedElsewhere } from './edit-lock.ts';
import { extensionInput } from './extension-input.ts';
import { appStore } from './store.ts';
import { editingSourceOf, readWorkspaceBytes, type Workspace } from './workspace.ts';

// 분류 체계 화면(로드맵 편집기 정책안 8.5, 15.11)의 저장. 데이터베이스 편집기와 같은 편집 묶음의 초안을 고치되,
// 로드맵 편집기가 맡은 것(폴더, 차례, 구조 속성 줄, meta.json)만 바꾸고 본문은 그대로 둡니다(2.2).
// 조작 하나가 바꾸는 파일은 한 트랜잭션으로 저장하고, 앞뒤 상태를 돌려주어 되돌리기 한 번으로 돌아가게 합니다(16.6).

/** 조작이 바꾼 초안의 한 때 모습. null은 초안이 없음 */
export interface DraftState {
  readonly drafts: readonly { readonly path: string; readonly draft: Draft | null }[];
  readonly assets: readonly { readonly path: string; readonly asset: DraftAsset | null }[];
}

export interface TaxonomyResult {
  readonly before: DraftState;
  readonly after: DraftState;
  /** 조작 뒤에 고를 것 */
  readonly select: string | null;
}

export interface TaxonomyWorkspace {
  /** 어느 편집 묶음의 어느 때 초안으로 읽었는지(useDraftsArrived) */
  readonly bundleId: string | null;
  readonly loadedStamp: string | null;
  /** 불러온 라이브러리가 확장을 받지 못하면 그 까닭(H-5) */
  readonly blocked: string | null;
  readonly taxonomy: Taxonomy;
  readonly vocab: Vocab | null;
  /** 불러온 main의 어휘(이 묶음에서 더한 값 가리기, 9.3) */
  readonly baseVocab: Vocab | null;
  /** 어휘 값마다 쓰는 곳 가운데 레시피를 찾을 것 */
  readonly recipes: readonly RecipeEntry[];
  /** 템플릿을 찾을 색인(공개 기준 점검표의 남은 안내 글) */
  readonly templates: KbIndex;
  /** 레시피의 데이터 프로필(적합성 미리보기) */
  readonly profiles: readonly ExampleProfile[];
  /** 이름이 바뀐 방법의 옛 id → 지금 id(former_ids, Q-11) */
  readonly renamed: ReadonlyMap<string, string>;
  /** 방법 id → 쓰는 레시피 이름 */
  readonly recipesOf: ReadonlyMap<string, readonly string[]>;
}

export interface RecipeEntry {
  readonly path: string;
  readonly name: string;
  readonly data: unknown;
}

interface RecipeLike {
  readonly id?: string;
  readonly title?: string;
  readonly dataProfile?: { readonly target?: { readonly kind?: string }; readonly features?: Record<string, number>; readonly missingRate?: number };
  readonly steps?: readonly { readonly choices?: Record<string, { readonly options?: readonly { readonly method?: string }[] }> }[];
}

function json(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** 글 파일(meta.json)의 지금 글: 이 묶음의 초안, 없으면 원본 묶음 */
function textAt(workspace: Workspace, path: string): string | null {
  const draft = workspace.drafts.find((item) => item.path === path);
  if (draft) return draftKind(draft) === 'delete' ? null : draft.source;
  const bytes = workspace.files.read(path);
  return bytes ? decodeUtf8(bytes, false) : null;
}

const menuPath = (folder: string) => `${folder}/meta.json`;

export function useTaxonomy(workspace: Workspace | null): TaxonomyWorkspace | null {
  return useMemo(() => (workspace ? readTaxonomy(workspace) : null), [workspace]);
}

/** 라이브러리가 확장을 받기 전의 기준을 보고 있을 때: 무엇 때문이고 무엇을 하면 되는지 */
function oldBaseReason(workspace: Workspace): string {
  const base = workspace.source.commit ? `main@${workspace.source.commit.slice(0, 7)}` : '커밋을 모르는 zip';
  return workspace.bundle
    ? `지금 연 편집 묶음 "${workspace.bundle.name}"은 방법과 슬롯을 받기 전의 옛 기준(${base})으로 만들었습니다. 최신 main을 불러온 뒤 편집 묶음 화면에서, 이미 반영했거나 필요 없는 묶음이면 버리고 이어서 쓸 묶음이면 "새 기준으로 옮기기"를 누르세요.`
    : `지금 불러온 라이브러리(${base})는 방법과 슬롯을 받기 전의 것입니다. 최신 main을 불러오면 쓸 수 있습니다.`;
}

export function readTaxonomy(workspace: Workspace): TaxonomyWorkspace {
  const extension = extensionInput(workspace.source, workspace.files, workspace.drafts);
  const parsed = vocabSchema.safeParse(json(extension.head.vocab));
  const recipesOf = new Map<string, string[]>();
  const profiles: ExampleProfile[] = [];
  const recipes: RecipeEntry[] = [];
  for (const { path, text } of extension.head.recipes) {
    const recipe = json(text) as RecipeLike | null;
    const name = recipe?.title ?? path.split('/').pop()!;
    recipes.push({ path, name, data: recipe });
    for (const step of recipe?.steps ?? [])
      for (const choice of Object.values(step.choices ?? {}))
        for (const option of choice.options ?? []) {
          if (!option.method) continue;
          const names = recipesOf.get(option.method) ?? [];
          if (!names.includes(name)) recipesOf.set(option.method, [...names, name]);
        }
    const profile = recipe?.dataProfile;
    if (profile?.target?.kind && profile.features) profiles.push({ id: path, label: `레시피: ${name}`, target: { kind: profile.target.kind }, features: profile.features, missingRate: profile.missingRate ?? 0 });
  }
  return {
    bundleId: workspace.bundle?.id ?? null,
    loadedStamp: workspace.loadedStamp,
    blocked: acceptsExtension(extension.base, extension.baseKb) ? null : oldBaseReason(workspace),
    taxonomy: buildTaxonomy(workspace.overlay.kb, (folder) => textAt(workspace, menuPath(folder))),
    vocab: parsed.success ? parsed.data : null,
    baseVocab: vocabSchema.safeParse(json(extension.base.vocab)).data ?? null,
    recipes,
    templates: extension.baseKb,
    profiles,
    recipesOf,
    renamed: new Map(workspace.overlay.kb.pages.filter((page) => page.type === 'method').flatMap((page) => listProp(page.data, 'former_ids').map((old) => [old, page.id] as const))),
  };
}

/** 라이브러리 main에 아직 없는 새 페이지인지 */
export function isNewPage(workspace: Workspace, page: KbPage): boolean {
  return workspace.drafts.find((draft) => draft.path === page.path)?.isNew ?? false;
}

export function nodeUse(workspace: Workspace, taxonomy: TaxonomyWorkspace, node: TaxonomyNode): NodeUse {
  return { references: findReferences(workspace.overlay.kb, node.page).length, recipes: taxonomy.recipesOf.get(node.id) ?? [] };
}

/* ---------------- 바꿀 것 모으기 ---------------- */

/** 경로마다 새 초안(null은 초안 없애기). 같은 경로를 두 번 바꾸면 뒤의 것이 이깁니다. */
class Changes {
  readonly drafts = new Map<string, DraftInput | null>();
  readonly assets = new Map<string, AssetInput | null>();
  private readonly workspace: Workspace;
  private readonly bundleId: string;

  constructor(workspace: Workspace) {
    if (!workspace.bundle) throw new EditorError('edit.blocked', '편집 묶음을 먼저 만드세요.');
    this.workspace = workspace;
    this.bundleId = workspace.bundle.id;
  }

  private sha(path: string): string | null {
    return this.workspace.source.files.find((file) => file.path === path)?.sha256 ?? null;
  }

  text(path: string): string | null {
    if (!this.drafts.has(path)) return textAt(this.workspace, path);
    const input = this.drafts.get(path);
    return input && input.kind !== 'delete' ? input.source : null;
  }

  /** 글 파일. main과 같아지면 초안을 없앱니다. null은 지우기 */
  setText(path: string, text: string | null): void {
    const sha = this.sha(path);
    const original = sha === null ? null : decodeUtf8(this.workspace.files.read(path) ?? new Uint8Array(), false);
    if (text === original) this.drafts.set(path, null);
    else if (text === null) this.drafts.set(path, { bundleId: this.bundleId, path, source: '', baseSha256: sha, isNew: false, kind: 'delete' });
    else this.drafts.set(path, { bundleId: this.bundleId, path, source: text, baseSha256: sha, isNew: sha === null, kind: 'text' });
  }

  setMenu(folder: string, names: readonly string[]): void {
    this.setText(menuPath(folder), writeMenu(this.text(menuPath(folder)), names));
  }

  addPage(path: string, source: string): void {
    this.drafts.set(path, { bundleId: this.bundleId, path, source, baseSha256: null, isNew: true, baseSource: source });
  }

  /**
   * 있는 페이지의 편집 원문을 고칩니다. 처음 모습과 같아지면 초안을 없앱니다.
   * stale은 main에서 옮겨 간 페이지의 옛 주소들입니다. 편집 원문은 주소 대신 id로 적어 글이 그대로여도,
   * 저장소 파일에 옛 주소가 있으면 초안으로 담아 새 주소로 다시 내보냅니다.
   */
  async editPage(page: KbPage, change: (text: string) => string, stale: readonly string[] = []): Promise<void> {
    const pending = this.drafts.get(page.path);
    if (pending) {
      this.drafts.set(page.path, { ...pending, source: change(pending.source) });
      return;
    }
    const editing = await editingSourceOf({ source: this.workspace.source, files: this.workspace.files, bundleId: this.bundleId, path: page.path });
    if (!editing) throw new EditorError('page.invalid', `${page.path}의 편집 원문을 읽지 못했습니다.`);
    const text = change(editing.text);
    const original = stale.length > 0 ? this.workspace.files.read(page.path) : undefined;
    const force = original !== undefined && stale.some((url) => hasAddress(decodeUtf8(original, false), url));
    const drafted = this.workspace.drafts.some((draft) => draft.path === page.path);
    if (text === editing.text && (drafted ? force || text !== editing.baseSource : !force)) return;
    const renamedFrom = this.workspace.drafts.find((draft) => draft.path === page.path)?.renamedFrom;
    if (!force && !editing.isNew && !renamedFrom && text === editing.baseSource) this.drafts.set(page.path, null);
    else this.drafts.set(page.path, { bundleId: this.bundleId, path: page.path, source: text, baseSha256: editing.baseSha256, isNew: editing.isNew, baseSource: editing.baseSource, ...(renamedFrom ? { renamedFrom } : {}) });
  }

  /** 페이지 파일을 옮깁니다. 옮긴 것을 제자리로 돌리면 이름 바꾸기도 없어집니다. */
  async movePage(page: KbPage, toPath: string, change: (text: string) => string): Promise<void> {
    const editing = await editingSourceOf({ source: this.workspace.source, files: this.workspace.files, bundleId: this.bundleId, path: page.path });
    if (!editing) throw new EditorError('page.invalid', `${page.path}의 편집 원문을 읽지 못했습니다.`);
    const text = change(editing.text);
    const existing = this.workspace.drafts.find((draft) => draft.path === page.path);
    const from = existing ? (existing.renamedFrom ?? (existing.isNew ? null : page.path)) : page.path;
    const base = { bundleId: this.bundleId, path: toPath, source: text, baseSource: editing.baseSource };
    if (toPath !== page.path) this.dropPage(page.path);
    if (from === null) this.drafts.set(toPath, { ...base, baseSha256: null, isNew: true });
    else if (from === toPath) this.drafts.set(toPath, text === editing.baseSource ? null : { ...base, baseSha256: editing.baseSha256, isNew: false });
    else this.drafts.set(toPath, { ...base, baseSha256: editing.baseSha256, isNew: false, renamedFrom: from });
  }

  /** 이 경로를 비웁니다: 저장소에 있으면 지우기 초안, 이 묶음에서 만든 것이면 초안을 없앱니다. */
  dropPage(path: string): void {
    const sha = this.sha(path);
    this.drafts.set(path, sha === null ? null : { bundleId: this.bundleId, path, source: '', baseSha256: sha, isNew: false, kind: 'delete' });
  }

  dropAsset(path: string): void {
    const sha = this.sha(path);
    this.assets.set(path, sha === null ? null : { bundleId: this.bundleId, path, data: new Uint8Array(0), type: 'application/octet-stream', baseSha256: sha, deleted: true });
  }

  async moveAsset(path: string, toPath: string): Promise<void> {
    if (path === toPath) return;
    const existing = this.workspace.assets.find((asset) => asset.path === path);
    const data = await readWorkspaceBytes(this.workspace, path);
    if (!data) return;
    const type = existing?.type ?? `image/${(path.split('.').pop() ?? 'webp').replace('jpg', 'jpeg').replace('svg', 'svg+xml')}`;
    const from = existing ? (existing.renamedFrom ?? null) : path;
    this.dropAsset(path);
    if (from === toPath) this.assets.set(toPath, null);
    else this.assets.set(toPath, { bundleId: this.bundleId, path: toPath, data, type, baseSha256: from === null ? null : (existing?.baseSha256 ?? this.sha(path)), ...(from === null ? {} : { renamedFrom: from }) });
  }

  assetsOf(page: Pick<KbPage, 'folder' | 'id'>): string[] {
    return this.workspace.overlay.paths.filter((path) => path.startsWith(`${page.folder}/_assets/${page.id}/`));
  }
}

async function capture(bundleId: string, drafts: Iterable<string>, assets: Iterable<string>): Promise<DraftState> {
  return {
    drafts: await Promise.all([...drafts].map(async (path) => ({ path, draft: (await appStore.readDraft(bundleId, path)) ?? null }))),
    assets: await Promise.all([...assets].map(async (path) => ({ path, asset: (await appStore.readDraftAsset(bundleId, path)) ?? null }))),
  };
}

const present = <T>(values: Iterable<T | null>): T[] => [...values].filter((value): value is T => value !== null);
const absent = (map: ReadonlyMap<string, unknown>): string[] => [...map].filter(([, value]) => value === null).map(([path]) => path);

function fail(error: unknown, label: string): null {
  appStore.toast('error', `${label}: ${error instanceof Error ? error.message : String(error)}`);
  return null;
}

let queue: Promise<unknown> = Promise.resolve();

/** 이어서 누른 조작을 차례로 저장합니다(앞의 저장이 끝난 초안 위에 다음 것을 얹음). */
export function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next;
  return next;
}

/** 모은 것을 한 번에 저장합니다. 다른 탭이 그 페이지를 고치고 있으면 아무것도 바꾸지 않습니다. */
async function commit(workspace: Workspace, label: string, changes: Changes, select: string | null): Promise<TaxonomyResult | null> {
  const bundleId = workspace.bundle!.id;
  const busy = await lockedElsewhere([...changes.drafts.keys()].map((path) => draftKey(bundleId, path)));
  if (busy.length > 0) throw new EditorError('edit.blocked', `다른 탭에서 고치고 있는 페이지가 있습니다(${busy.map((key) => key.split('|')[1]).join(', ')}). 그 탭을 닫고 다시 하세요.`);
  const before = await capture(bundleId, changes.drafts.keys(), changes.assets.keys());
  const ok = await appStore.applyChanges(
    bundleId,
    { replaceDrafts: present(changes.drafts.values()), removeDrafts: absent(changes.drafts), assets: present(changes.assets.values()), removeAssets: absent(changes.assets) },
    `${label}: 저장하지 못했습니다.`,
  );
  if (!ok) return null;
  return { before, after: await capture(bundleId, changes.drafts.keys(), changes.assets.keys()), select };
}

/** 되돌리기·다시 하기. 그 뒤에 다른 곳(데이터베이스 편집기)에서 고쳤으면 잃지 않게 멈춥니다. */
export async function restoreState(workspace: Workspace, target: DraftState, expected: DraftState, label: string): Promise<boolean> {
  if (!workspace.bundle) return false;
  const bundleId = workspace.bundle.id;
  const now = await capture(bundleId, expected.drafts.map((item) => item.path), []);
  const changed = now.drafts.find((item, index) => {
    const then = expected.drafts[index]!.draft;
    return (item.draft?.source ?? null) !== (then?.source ?? null) || item.draft?.kind !== then?.kind;
  });
  if (changed) {
    appStore.toast('warning', `${label}: ${changed.path}를 그 뒤에 다른 화면에서 고쳐 되돌리지 않았습니다.`);
    return false;
  }
  return appStore.applyChanges(
    bundleId,
    {
      replaceDrafts: present(target.drafts.map((item) => item.draft)),
      removeDrafts: target.drafts.filter((item) => item.draft === null).map((item) => item.path),
      assets: present(target.assets.map((item) => item.asset)),
      removeAssets: target.assets.filter((item) => item.asset === null).map((item) => item.path),
    },
    `${label}: 되돌리지 못했습니다.`,
  );
}

/* ---------------- 조작 ---------------- */

function fromTemplate(workspace: Workspace, kind: 'method' | 'family', input: { id: string; title: string; description: string }, patch: Record<string, unknown>): string {
  const bytes = workspace.files.read(`templates/${kind}.mdx`);
  if (!bytes) throw new EditorError('page.invalid', `템플릿 templates/${kind}.mdx가 라이브러리에 없습니다. 라이브러리를 다시 불러오세요.`);
  const filled = fillTemplate(decodeUtf8(bytes, false), { id: input.id, title: input.title, today: workspace.today, kind, sub: '' });
  const source = reversePage(filled, { fileId: input.id, index: workspace.overlay.library.index }).source;
  const order = workspace.overlay.library.templateOrder[kind] ?? [];
  return writeProperties(source, { id: input.id, title: input.title, type: kind, description: input.description, status: 'draft', created: workspace.today, ...patch }, order);
}

const HUB = `---
type: hub
title: 방법
description: 작업마다 고를 수 있는 방법을 이론별로 묶어 정리합니다
---

작업에서 무엇을 고를지 정할 때 봅니다. 방법마다 언제 쓰는지, 어떤 데이터를 받는지, 주요 파라미터와 결과 해석을 같은 차례로 적습니다.
`;

const names = (nodes: readonly TaxonomyNode[]) => nodes.map(menuName);
const lastOrder = (nodes: readonly TaxonomyNode[]) => Math.max(0, ...nodes.filter((node) => node.kind === 'family').map((node) => node.page.order ?? 0));

/** 방법군은 방법 앞에 둡니다. */
function withNew(nodes: readonly TaxonomyNode[], kind: TaxonomyNode['kind'], name: string): string[] {
  const families = names(nodes.filter((node) => node.kind === 'family'));
  const methods = names(nodes.filter((node) => node.kind === 'method'));
  return kind === 'family' ? [...families, name, ...methods] : [...families, ...methods, name];
}

export interface NewNodeInput {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly parent: string | null;
  /** 방법만 */
  readonly role?: string;
  readonly problem?: string | null;
}

export async function createFamily(workspace: Workspace, taxonomy: Taxonomy, input: NewNodeInput): Promise<TaxonomyResult | null> {
  const label = '방법군 더하기';
  try {
    const changes = new Changes(workspace);
    const parent = folderOfParent(taxonomy, input.parent);
    const siblings = childrenOf(taxonomy, input.parent);
    const name = familyFolderName(input.id);
    const path = `${parent}/${name}/index.mdx`;
    if (workspace.overlay.paths.includes(path)) throw new EditorError('page.invalid', `${path}에 파일이 이미 있습니다.`);
    changes.addPage(path, fromTemplate(workspace, 'family', input, { order: lastOrder(siblings) + 1 }));
    // 첫 방법군: 컬렉션 개요와 메뉴(다른 컬렉션처럼 아이콘이 있음), 지식 베이스 메뉴도 함께 만듭니다.
    if (!workspace.overlay.paths.includes(METHODS_HUB)) {
      changes.addPage(METHODS_HUB, HUB);
      if (changes.text(menuPath(METHODS_DIR)) === null) changes.setText(menuPath(METHODS_DIR), '{ "icon": "Shapes" }');
    }
    changes.setMenu(parent, withNew(siblings, 'family', name));
    const menu = changes.text(KB_MENU);
    if (menu !== null) changes.setText(KB_MENU, addMethodsMenu(menu));
    return await commit(workspace, label, changes, input.id);
  } catch (error) {
    return fail(error, label);
  }
}

export async function createMethod(workspace: Workspace, taxonomy: Taxonomy, input: NewNodeInput): Promise<TaxonomyResult | null> {
  const label = '방법 더하기';
  try {
    if (input.parent === null || !input.role) throw new EditorError('page.invalid', '방법군과 역할을 고르세요.');
    const changes = new Changes(workspace);
    const folder = folderOfParent(taxonomy, input.parent);
    const path = `${folder}/${input.id}.mdx`;
    if (workspace.overlay.paths.includes(path)) throw new EditorError('page.invalid', `${path}에 파일이 이미 있습니다.`);
    changes.addPage(path, fromTemplate(workspace, 'method', input, newMethodStructure(input.role, input.problem ?? null)));
    changes.setMenu(folder, withNew(childrenOf(taxonomy, input.parent), 'method', input.id));
    return await commit(workspace, label, changes, input.id);
  } catch (error) {
    return fail(error, label);
  }
}

/** 같은 자리 안에서 index번째로 옮깁니다. 방법군은 order를 1부터 다시 매기고 meta.json을 그에 맞춥니다. */
export async function reorderNode(workspace: Workspace, taxonomy: Taxonomy, node: TaxonomyNode, index: number): Promise<TaxonomyResult | null> {
  const label = '차례 바꾸기';
  try {
    const changes = new Changes(workspace);
    const siblings = siblingsOf(taxonomy, node).filter((item) => item.id !== node.id);
    siblings.splice(Math.max(0, Math.min(index, siblings.length)), 0, node);
    if (node.kind === 'family') {
      for (const [at, item] of siblings.entries()) if (item.page.order !== at + 1) await changes.editPage(item.page, (text) => writeProperties(text, { order: at + 1 }));
    }
    const all = childrenOf(taxonomy, node.parent);
    const other = all.filter((item) => item.kind !== node.kind);
    changes.setMenu(folderOfParent(taxonomy, node.parent), names(node.kind === 'family' ? [...siblings, ...other] : [...other, ...siblings]));
    return await commit(workspace, label, changes, node.id);
  } catch (error) {
    return fail(error, label);
  }
}

/** 다른 방법군으로 옮기거나(8.5) 새로 만든 것의 id를 바꿉니다(F2). 방법군이면 그 아래 페이지와 이미지, 메뉴 파일이 함께 갑니다. */
export async function relocateNode(workspace: Workspace, taxonomy: Taxonomy, node: TaxonomyNode, to: { readonly parent: string | null; readonly id: string }): Promise<TaxonomyResult | null> {
  const label = to.id === node.id ? '다른 방법군으로 옮기기' : 'id 바꾸기';
  try {
    const changes = new Changes(workspace);
    const plan = planMoves(taxonomy, node, to);
    const taken = plan.pages.find((move) => move.toPath !== move.page.path && workspace.overlay.paths.includes(move.toPath));
    if (taken) throw new EditorError('page.invalid', `${taken.toPath}에 파일이 이미 있습니다.`);
    const renames: RenameChange[] = plan.pages.map((move) => ({ from: move.fromId, to: move.toId, fromUrl: siteUrlOf(move.page.path), toUrl: siteUrlOf(move.toPath) }));
    const rewrite = (text: string, own: string | null) => renames.reduce((current, change) => rewriteReferences(current, { ...change, self: own === change.from && change.from !== change.to }).text, text);
    const moved = new Set(plan.pages.map((move) => move.page.path));
    const others = new Map<string, KbPage>();
    for (const move of plan.pages) {
      // 새로 만든 것의 id라 옛 id를 남기지 않습니다(former_ids는 공개된 적이 있는 id만).
      const isNew = isNewPage(workspace, move.page);
      const change = (text: string) => {
        const next = rewrite(text, move.page.id);
        return isNew && move.fromId !== move.toId ? writeProperties(next, { former_ids: undefined }) : next;
      };
      await changes.movePage(move.page, move.toPath, change);
      const toFolder = move.toPath.slice(0, move.toPath.lastIndexOf('/'));
      for (const path of changes.assetsOf(move.page)) await changes.moveAsset(path, movedAssetPath(path, { from: move.fromId, to: move.toId, fromFolder: move.page.folder, toFolder }));
      for (const reference of findReferences(workspace.overlay.kb, move.page)) if (!moved.has(reference.page.path)) others.set(reference.page.path, reference.page);
    }
    const stale = plan.pages.flatMap((move) => {
      const draft = workspace.drafts.find((item) => item.path === move.page.path);
      const origin = draft ? (draft.renamedFrom ?? (draft.isNew ? null : draft.path)) : move.page.path;
      return origin === null || origin === move.toPath ? [] : [siteUrlOf(origin)];
    });
    for (const page of others.values()) await changes.editPage(page, (text) => rewrite(text, null), stale);
    for (const folder of plan.folders) {
      const text = changes.text(menuPath(folder.from));
      if (folder.from === folder.to || text === null) continue;
      changes.setText(menuPath(folder.from), null);
      changes.setText(menuPath(folder.to), text);
    }
    const name = node.kind === 'method' ? to.id : plan.folders[0]!.to.split('/').pop()!;
    if (to.parent === node.parent) {
      changes.setMenu(folderOfParent(taxonomy, node.parent), childrenOf(taxonomy, node.parent).map((item) => (item.id === node.id ? name : menuName(item))));
    } else {
      const siblings = childrenOf(taxonomy, to.parent);
      if (node.kind === 'family') {
        const input = changes.drafts.get(plan.pages[0]!.toPath);
        const order = lastOrder(siblings) + 1;
        if (input) changes.drafts.set(input.path, { ...input, source: writeProperties(input.source, { order }) });
        else await changes.editPage({ ...node.page, path: plan.pages[0]!.toPath }, (text) => writeProperties(text, { order }));
      }
      changes.setMenu(folderOfParent(taxonomy, node.parent), names(childrenOf(taxonomy, node.parent).filter((item) => item.id !== node.id)));
      changes.setMenu(folderOfParent(taxonomy, to.parent), withNew(siblings, node.kind, name));
    }
    return await commit(workspace, label, changes, to.id);
  } catch (error) {
    return fail(error, label);
  }
}

export async function deleteNode(workspace: Workspace, taxonomy: Taxonomy, node: TaxonomyNode): Promise<TaxonomyResult | null> {
  const label = node.kind === 'family' ? '방법군 지우기' : '방법 지우기';
  try {
    const changes = new Changes(workspace);
    changes.dropPage(node.page.path);
    for (const path of changes.assetsOf(node.page)) changes.dropAsset(path);
    if (node.kind === 'family') changes.setText(menuPath(node.folder), null);
    const rest = childrenOf(taxonomy, node.parent).filter((item) => item.id !== node.id);
    changes.setMenu(folderOfParent(taxonomy, node.parent), names(rest));
    // 이 묶음에서 만든 컬렉션이 비면, 함께 만든 개요와 메뉴도 거둡니다.
    if (node.parent === null && rest.length === 0 && workspace.drafts.some((draft) => draft.path === METHODS_HUB && draft.isNew)) {
      changes.dropPage(METHODS_HUB);
      changes.setText(menuPath(METHODS_DIR), null);
      const bytes = workspace.files.read(KB_MENU);
      if (bytes) changes.setText(KB_MENU, decodeUtf8(bytes, false));
    }
    return await commit(workspace, label, changes, node.parent);
  } catch (error) {
    return fail(error, label);
  }
}

/** 지금 속성에서 바꿀 줄을 계산합니다. undefined는 그 줄 지우기 */
export type StructurePatch = (data: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>;

/** 구조 속성 줄만 고칩니다(2.2). 이어진 입력이 겹쳐도 앞의 것을 잃지 않게 저장된 초안의 값에서 계산합니다. */
export async function saveStructure(workspace: Workspace, node: TaxonomyNode, patch: StructurePatch, label: string): Promise<TaxonomyResult | null> {
  try {
    const changes = new Changes(workspace);
    await changes.editPage(node.page, (text) => writeProperties(text, patch(readProperties(text).data ?? {}), workspace.overlay.library.templateOrder[node.kind] ?? []));
    return changes.drafts.size === 0 ? null : await commit(workspace, label, changes, node.id);
  } catch (error) {
    return fail(error, label);
  }
}

/** 통제 어휘를 고칩니다(9절). 저장된 초안 위에 얹고, main과 같아지면 초안을 없앱니다. */
export async function saveVocab(workspace: Workspace, change: (vocab: Vocab) => Vocab, label: string): Promise<TaxonomyResult | null> {
  try {
    const changes = new Changes(workspace);
    const draft = await appStore.readDraft(workspace.bundle!.id, VOCAB_PATH);
    const parsed = vocabSchema.safeParse(json(draft ? draft.source : textAt(workspace, VOCAB_PATH)));
    if (!parsed.success) throw new EditorError('page.invalid', '통제 어휘(content/roadmap/vocab.json)를 읽지 못했습니다. 문제 목록의 K-1을 보세요.');
    changes.setText(VOCAB_PATH, writeVocab(change(parsed.data)));
    return await commit(workspace, label, changes, null);
  } catch (error) {
    return fail(error, label);
  }
}

/**
 * 레시피 하나를 만들거나(지금 것이 null) 고치거나 지웁니다(결과가 null). 저장된 초안 위에 얹고, main과 같아지면 초안을 없앱니다.
 */
export async function saveRecipe(workspace: Workspace, path: string, change: (recipe: Recipe | null) => Recipe | null, label: string): Promise<TaxonomyResult | null> {
  try {
    const changes = new Changes(workspace);
    const draft = await appStore.readDraft(workspace.bundle!.id, path);
    const text = draft ? (draft.kind === 'delete' ? null : draft.source) : textAt(workspace, path);
    const now = text === null ? null : parseRecipe(json(text));
    if (now && 'problem' in now) throw new EditorError('page.invalid', `${path}를 읽지 못했습니다: ${now.problem}`);
    const next = change(now?.recipe ?? null);
    changes.setText(path, next === null ? null : writeRecipe(next));
    return await commit(workspace, label, changes, null);
  } catch (error) {
    return fail(error, label);
  }
}
