import { decodeUtf8 } from '../core/bytes.ts';
import { fileIdOf, kindForPath, siteUrlOf } from '../core/convert/context.ts';
import { reversePage } from '../core/convert/reverse.ts';
import type { PageKind } from '../core/convert/types.ts';
import { fillTemplate, findReferences, hasAddress, movedAssetPath, readProperties, rewriteReferences, writeProperties, type RenameChange } from '../core/edit/page-ops.ts';
import type { AssetInput, DraftInput } from '../core/edit/store.ts';
import { EditorError } from '../core/errors.ts';
import { assetName, assetPath } from '../core/image/image.ts';
import type { KbPage } from '../core/kb/kb-index.ts';
import { newPagePath, TYPE_FOLDER } from '../core/kb/page-schema.ts';
import type { PreparedImage } from './image-import.ts';
import { appStore } from './store.ts';
import { editingSourceOf, readWorkspaceBytes, type Workspace } from './workspace.ts';

// 페이지 작업(데이터베이스 편집기 정책 12.4)과 이미지 넣기(7.3)를 편집 묶음의 초안으로 만듭니다.
// 여러 파일을 바꾸는 작업은 한 트랜잭션으로 저장해, 하나라도 잠겨 있으면 아무것도 바꾸지 않습니다.

function requireBundle(workspace: Workspace): string {
  if (!workspace.bundle) throw new EditorError('edit.blocked', '편집 묶음을 먼저 만드세요. 새 페이지와 이미지는 편집 묶음의 초안으로 저장됩니다.');
  return workspace.bundle.id;
}

function fail(error: unknown, title: string): null {
  appStore.toast('error', error instanceof EditorError ? error.message : title, { details: error instanceof EditorError ? error.details : [] });
  return null;
}

function pageFolder(kind: Exclude<PageKind, 'hub'>, sub: string): string {
  return ['content/kb', TYPE_FOLDER[kind], sub].filter(Boolean).join('/');
}

/** 이 경로에 파일이 이미 있는지(원본 묶음 또는 지금 묶음의 초안) */
export function pathTaken(workspace: Workspace, path: string): boolean {
  return workspace.overlay.paths.includes(path);
}

/** 템플릿으로 새 페이지 초안을 만듭니다(정책 12.4 "만들기"). 만든 경로를 돌려줍니다. */
export async function createPage(workspace: Workspace, input: { kind: Exclude<PageKind, 'hub' | 'step'>; id: string; title: string; sub: string }): Promise<string | null> {
  try {
    const bundleId = requireBundle(workspace);
    const bytes = workspace.files.read(`templates/${input.kind}.mdx`) ?? workspace.files.read(`templates/${input.kind}.md`);
    if (!bytes) throw new EditorError('page.invalid', `템플릿 templates/${input.kind}.mdx가 라이브러리에 없습니다. 라이브러리를 다시 불러오세요.`);
    const filled = fillTemplate(decodeUtf8(bytes, false), { id: input.id, title: input.title, today: workspace.today, kind: input.kind, sub: input.sub });
    const reversed = reversePage(filled, { fileId: input.id, index: workspace.overlay.library.index }).source;
    // 템플릿에 빠진 칸이 있어도 id·제목·유형·상태·만든 날·분야(라이브러리)는 채웁니다(정책 12.4).
    const props = readProperties(reversed).data ?? {};
    const order = workspace.overlay.library.templateOrder[input.kind] ?? [];
    const source = writeProperties(
      reversed,
      {
        id: input.id,
        title: input.title,
        type: input.kind,
        ...(props.status ? {} : { status: 'draft' }),
        ...(props.created && /^\d{4}-\d{2}-\d{2}$/.test(String(props.created)) ? {} : { created: workspace.today }),
        ...(input.kind === 'theory' ? { domain: input.sub } : {}),
        ...(input.kind === 'code' || input.kind === 'error' ? { library: input.sub } : {}),
      },
      order,
    );
    const path = newPagePath(input.kind, input.id, input.kind === 'theory' || input.kind === 'code' || input.kind === 'error' ? input.sub : '');
    if (pathTaken(workspace, path)) throw new EditorError('page.invalid', `${path}에 파일이 이미 있습니다.`);
    const ok = await appStore.applyChanges(bundleId, { replaceDrafts: [{ bundleId, path, source, baseSha256: null, isNew: true, baseSource: source }] }, '새 페이지를 만들지 못했습니다.');
    if (!ok) return null;
    appStore.toast('success', `새 페이지 ${input.id}를 만들었습니다. 편집 묶음 "${workspace.bundle!.name}"의 초안입니다.`);
    return path;
  } catch (error) {
    return fail(error, '새 페이지를 만들지 못했습니다.');
  }
}

async function metaDraft(workspace: Workspace, bundleId: string, folder: string, update: (pages: string[]) => string[] | null): Promise<DraftInput | null> {
  const path = `${folder}/meta.json`;
  const draft = workspace.drafts.find((item) => item.path === path && item.kind === 'text');
  const bytes = draft ? null : await readWorkspaceBytes(workspace, path);
  const text = draft ? draft.source : bytes ? decodeUtf8(bytes, false) : null;
  if (text === null) return null;
  let data: { pages?: unknown };
  try {
    data = JSON.parse(text) as { pages?: unknown };
  } catch {
    return null;
  }
  if (!Array.isArray(data.pages)) return null;
  const next = update(data.pages.filter((item): item is string => typeof item === 'string'));
  if (!next) return null;
  const sha = workspace.source.files.find((file) => file.path === path)?.sha256 ?? null;
  return { bundleId, path, source: `${JSON.stringify({ ...data, pages: next }, null, 2)}\n`, baseSha256: draft ? draft.baseSha256 : sha, isNew: draft ? draft.isNew : sha === null, kind: 'text' };
}

function assetsOf(workspace: Workspace, page: Pick<KbPage, 'folder' | 'id'>): string[] {
  const prefix = `${page.folder}/_assets/${page.id}/`;
  return workspace.overlay.paths.filter((path) => path.startsWith(prefix));
}

export interface RenamePlan {
  readonly path: string;
  readonly pages: readonly string[];
  readonly images: readonly string[];
}

/**
 * id 바꾸기(F2)와 폴더 옮기기(정책 12.4): 새 경로의 초안, 옛 경로 지우기, 가리키는 페이지의 링크·관계·카드 주소,
 * 이미지 폴더와 이름 접두어, 두 폴더의 meta.json을 한 번에 바꿉니다. 바뀐 경로를 돌려줍니다.
 */
export async function renamePage(workspace: Workspace, page: KbPage, input: { id: string; sub: string }): Promise<RenamePlan | null> {
  try {
    const bundleId = requireBundle(workspace);
    const kind = kindForPath(page.path);
    if (kind === 'family') throw new EditorError('page.invalid', '방법군은 데이터베이스 편집기에서 id를 바꾸거나 옮기지 않습니다. 로드맵 편집기의 분류 체계 화면이 맡습니다.');
    if (!kind || kind === 'hub') throw new EditorError('page.invalid', '개요 페이지는 id를 바꾸지 않습니다.');
    const oldId = fileIdOf(page.path);
    const ext = page.path.endsWith('.mdx') ? '.mdx' : '.md';
    const withSub = kind === 'theory' || kind === 'code' || kind === 'error' || kind === 'step';
    const newFolder = withSub ? pageFolder(kind, input.sub) : page.folder;
    const newPath = `${newFolder}/${input.id}${ext}`;
    if (newPath === page.path) return { path: page.path, pages: [], images: [] };
    if (pathTaken(workspace, newPath)) throw new EditorError('page.invalid', `${newPath}에 파일이 이미 있습니다.`);
    const change: RenameChange = { from: oldId, to: input.id, fromUrl: siteUrlOf(page.path), toUrl: siteUrlOf(newPath) };
    const replaceDrafts: DraftInput[] = [];
    const drafts: DraftInput[] = [];
    const removeDrafts: string[] = [];
    const assets: AssetInput[] = [];
    const removeAssets: string[] = [];

    // 1. 이 페이지
    const own = await editingSourceOf({ source: workspace.source, files: workspace.files, bundleId, path: page.path });
    if (!own) throw new EditorError('page.invalid', '이 페이지의 편집 원문을 읽지 못했습니다.');
    let text = rewriteReferences(own.text, { ...change, self: input.id !== oldId }).text;
    if (newFolder !== page.folder && kind === 'theory') text = writeProperties(text, { domain: input.sub });
    if (newFolder !== page.folder && (kind === 'code' || kind === 'error')) text = writeProperties(text, { library: input.sub });
    const original = workspace.source.files.find((file) => file.path === page.path);
    if (original) {
      replaceDrafts.push({ bundleId, path: newPath, source: text, baseSha256: original.sha256, isNew: false, renamedFrom: page.path, baseSource: own.baseSource });
      replaceDrafts.push({ bundleId, path: page.path, source: '', baseSha256: original.sha256, isNew: false, kind: 'delete' });
    } else {
      const previous = workspace.drafts.find((item) => item.path === page.path);
      replaceDrafts.push({
        bundleId,
        path: newPath,
        source: text,
        baseSha256: previous?.baseSha256 ?? null,
        isNew: previous?.isNew ?? true,
        ...(previous?.renamedFrom ? { renamedFrom: previous.renamedFrom } : {}),
        baseSource: previous?.baseSource ?? text,
      });
      removeDrafts.push(page.path);
    }

    // 2. 이 페이지를 가리키는 다른 페이지. 편집 원문은 주소 대신 id로 적으므로(카드의 page, [[id|글자]]), 폴더만 옮기면 글이 그대로여도
    //    저장소 파일에는 옛 주소가 남습니다. 그런 페이지는 초안으로 담아 새 주소로 다시 내보냅니다.
    const originUrl = siteUrlOf(workspace.drafts.find((item) => item.path === page.path)?.renamedFrom ?? page.path);
    const touched = new Set<string>();
    for (const reference of findReferences(workspace.overlay.kb, page)) {
      if (touched.has(reference.page.path) || reference.page.path === page.path) continue;
      touched.add(reference.page.path);
      const editing = await editingSourceOf({ source: workspace.source, files: workspace.files, bundleId, path: reference.page.path });
      if (!editing) continue;
      const rewritten = rewriteReferences(editing.text, change);
      if (!rewritten.changed && !(originUrl !== change.toUrl && hasAddress(decodeUtf8(workspace.files.read(reference.page.path) ?? new Uint8Array(), false), originUrl))) continue;
      drafts.push({ bundleId, path: reference.page.path, source: rewritten.text, baseSha256: editing.baseSha256, isNew: editing.isNew, baseSource: editing.baseSource });
    }

    // 3. 이미지 폴더와 이름 접두어
    const images: string[] = [];
    for (const path of assetsOf(workspace, { folder: page.folder, id: oldId })) {
      const target = movedAssetPath(path, { from: oldId, to: input.id, fromFolder: page.folder, toFolder: newFolder });
      if (target === path) continue;
      const asset = workspace.assets.find((item) => item.path === path);
      const file = workspace.source.files.find((item) => item.path === path);
      const bytes = asset ? asset.data : await readWorkspaceBytes(workspace, path);
      if (!bytes) continue;
      const type = asset?.type ?? `image/${(path.split('.').pop() ?? 'webp').replace('jpg', 'jpeg').replace('svg', 'svg+xml')}`;
      if (file && !asset) {
        assets.push({ bundleId, path: target, data: bytes, type, baseSha256: file.sha256, renamedFrom: path });
        assets.push({ bundleId, path, data: new Uint8Array(0), type, baseSha256: file.sha256, deleted: true });
      } else if (asset) {
        assets.push({ bundleId, path: target, data: asset.data, type: asset.type, baseSha256: asset.renamedFrom ? asset.baseSha256 : null, ...(asset.renamedFrom ? { renamedFrom: asset.renamedFrom } : {}) });
        if (file) assets.push({ bundleId, path, data: new Uint8Array(0), type, baseSha256: file.sha256, deleted: true });
        else removeAssets.push(path);
      }
      images.push(target);
    }

    // 4. meta.json: 옛 폴더의 목록에 있으면 새 id로 바꾸거나(같은 폴더) 뺍니다(다른 폴더). 새 폴더는 "..."가 넣습니다.
    const meta = await metaDraft(workspace, bundleId, page.folder, (pages) => {
      if (!pages.includes(oldId)) return null;
      return newFolder === page.folder ? pages.map((item) => (item === oldId ? input.id : item)) : pages.filter((item) => item !== oldId);
    });
    if (meta) drafts.push(meta);

    const ok = await appStore.applyChanges(bundleId, { drafts, replaceDrafts, removeDrafts, assets, removeAssets }, 'id를 바꾸지 못했습니다.');
    if (!ok) return null;
    appStore.toast('success', `${oldId} → ${input.id}${newFolder !== page.folder ? `(${newFolder.replace('content/kb/', '')})` : ''}로 바꿨습니다.`, {
      details: [`가리키는 페이지 ${drafts.filter((item) => item.kind !== 'text').length}쪽을 함께 고쳤습니다.`, `이미지 ${images.length}개를 옮겼습니다.`, ...(meta ? [`${meta.path}를 고쳤습니다.`] : [])],
    });
    return { path: newPath, pages: drafts.map((item) => item.path), images };
  } catch (error) {
    return fail(error, 'id를 바꾸지 못했습니다.');
  }
}

/** 완전 삭제(정책 12.4): 파일과 _assets/<id>/를 지웁니다. 가리키는 곳은 화면이 먼저 확인합니다. */
export async function deletePage(workspace: Workspace, page: KbPage): Promise<boolean> {
  try {
    const bundleId = requireBundle(workspace);
    const replaceDrafts: DraftInput[] = [];
    const removeDrafts: string[] = [];
    const assets: AssetInput[] = [];
    const removeAssets: string[] = [];
    const original = workspace.source.files.find((file) => file.path === page.path);
    if (original) replaceDrafts.push({ bundleId, path: page.path, source: '', baseSha256: original.sha256, isNew: false, kind: 'delete' });
    else removeDrafts.push(page.path);
    for (const path of assetsOf(workspace, page)) {
      const file = workspace.source.files.find((item) => item.path === path);
      if (file) assets.push({ bundleId, path, data: new Uint8Array(0), type: 'application/octet-stream', baseSha256: file.sha256, deleted: true });
      else removeAssets.push(path);
    }
    const meta = await metaDraft(workspace, bundleId, page.folder, (pages) => (pages.includes(page.id) ? pages.filter((item) => item !== page.id) : null));
    const ok = await appStore.applyChanges(bundleId, { replaceDrafts, removeDrafts, assets, removeAssets, ...(meta ? { drafts: [meta] } : {}) }, '페이지를 지우지 못했습니다.');
    if (ok) appStore.toast('info', `${page.id}를 지웠습니다(이미지 ${assets.length + removeAssets.length}개 포함). 편집 묶음 화면에서 지우기 초안을 버리면 되돌립니다.`);
    return ok;
  } catch (error) {
    fail(error, '페이지를 지우지 못했습니다.');
    return false;
  }
}

/** 이미지를 이 페이지의 _assets/<id>/에 넣고 이름을 돌려줍니다(정책 7.3, A-1, A-14). */
export async function addImage(workspace: Workspace, pagePath: string, image: PreparedImage, desc: string): Promise<string | null> {
  try {
    const bundleId = requireBundle(workspace);
    const id = fileIdOf(pagePath);
    const name = assetName(id, desc, image.ext);
    if (workspace.overlay.library.index.assets.has(name)) throw new EditorError('page.invalid', `이미지 이름 ${name}이 이미 있습니다(A-14). 설명을 바꾸세요.`);
    const path = assetPath(pagePath, id, name);
    const ok = await appStore.applyChanges(bundleId, { assets: [{ bundleId, path, data: image.data, type: image.type, baseSha256: null }] }, '이미지를 넣지 못했습니다.');
    return ok ? name : null;
  } catch (error) {
    return fail(error, '이미지를 넣지 못했습니다.');
  }
}

/** 다른 페이지의 그 줄 끝에 블록 id를 답니다(정책 6.1 블록 자동완성). 그 페이지도 같은 편집 묶음에 들어갑니다. */
export async function addBlockId(workspace: Workspace, pagePath: string, line: number, blockId: string): Promise<boolean> {
  try {
    const bundleId = requireBundle(workspace);
    const editing = await editingSourceOf({ source: workspace.source, files: workspace.files, bundleId, path: pagePath });
    if (!editing) return false;
    const lines = editing.text.split('\n');
    if (line < 1 || line > lines.length) return false;
    lines[line - 1] = `${lines[line - 1]!.replace(/\s+$/, '')} ^${blockId}`;
    return appStore.applyChanges(
      bundleId,
      { drafts: [{ bundleId, path: pagePath, source: lines.join('\n'), baseSha256: editing.baseSha256, isNew: editing.isNew, baseSource: editing.baseSource }] },
      '블록 id를 달지 못했습니다.',
    );
  } catch (error) {
    fail(error, '블록 id를 달지 못했습니다.');
    return false;
  }
}

export interface BlockLine {
  readonly line: number;
  readonly text: string;
  readonly id: string | null;
}

/** 편집 원문의 블록(문단과 블록 id): 블록 자동완성의 후보 */
export function blockLines(source: string): BlockLine[] {
  const lines = source.split('\n');
  const out: BlockLine[] = [];
  let fence = false;
  let start = 0;
  let inFront = lines[0]?.trim() === '---';
  let paragraph: { first: number; last: number } | null = null;
  const flush = () => {
    if (!paragraph) return;
    const last = lines[paragraph.last - 1]!;
    const id = /\s\^([A-Za-z0-9-]+)\s*$/.exec(last)?.[1] ?? null;
    out.push({ line: paragraph.last, text: lines[paragraph.first - 1]!.replace(/\s\^[A-Za-z0-9-]+\s*$/, '').trim(), id });
    paragraph = null;
  };
  lines.forEach((text, index) => {
    const no = index + 1;
    if (inFront) {
      if (index > 0 && text.trim() === '---') inFront = false;
      return;
    }
    if (/^\s*(`{3,}|~{3,})/.test(text)) {
      flush();
      fence = !fence;
      start = no;
      return;
    }
    if (fence) return;
    const standalone = /^\^([A-Za-z0-9-]+)\s*$/.exec(text.trim());
    if (standalone) {
      flush();
      out.push({ line: no, text: lines[Math.max(0, start - 1)]?.trim() ?? '', id: standalone[1]! });
      return;
    }
    const region = /^%%\s*block\s+(\S+)\s*%%/.exec(text.trim());
    if (region) {
      flush();
      out.push({ line: no, text: '여러 블록', id: region[1]! });
      return;
    }
    if (!text.trim() || /^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||\$\$)/.test(text)) {
      flush();
      return;
    }
    if (!paragraph) paragraph = { first: no, last: no };
    else paragraph.last = no;
  });
  flush();
  return out;
}
