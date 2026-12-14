import { useId, useMemo, useState } from 'react';
import { createPage, deletePage, pathTaken, renamePage } from '../../app/page-actions.ts';
import type { Workspace } from '../../app/workspace.ts';
import { FormDialog } from '../../components/FormDialog.tsx';
import { fileIdOf, kindForPath } from '../../core/convert/context.ts';
import type { PageKind } from '../../core/convert/types.ts';
import { findReferences } from '../../core/edit/page-ops.ts';
import type { KbIndex, KbPage } from '../../core/kb/kb-index.ts';
import {
  defaultSubFolder,
  DOMAIN_LABEL,
  idProblem,
  NEW_PAGE_KINDS,
  newPagePath,
  subFolderProblem,
  THEORY_DOMAINS,
  TYPE_FOLDER,
  TYPE_LABEL,
  type NewPageKind,
} from '../../core/kb/page-schema.ts';

// 페이지 작업 창(데이터베이스 편집기 정책 12.4): 새 페이지, id 바꾸기·폴더 옮기기, 지우기.

function idTaken(kb: KbIndex, workspace: Workspace, except: string | null) {
  return (id: string) =>
    id !== except &&
    (kb.byId.has(id) || kb.pages.some((page) => page.formerIds.includes(id)) || workspace.overlay.paths.some((path) => /\.mdx?$/.test(path) && fileIdOf(path) === id && path.startsWith('content/kb/')));
}

/** 코드·에러의 라이브러리 폴더(지금 있는 것) */
function libraryFolders(kb: KbIndex, kind: PageKind): string[] {
  if (kind !== 'code' && kind !== 'error') return [];
  const root = `content/kb/${TYPE_FOLDER[kind]}/`;
  return [...new Set(kb.pages.filter((page) => page.folder.startsWith(root)).map((page) => page.folder.slice(root.length).split('/')[0]!))].filter(Boolean).sort();
}

function SubField({ kind, value, folders, id, onChange }: { kind: PageKind; value: string; folders: readonly string[]; id: string; onChange: (value: string) => void }) {
  if (kind === 'theory') {
    return (
      <div>
        <label className="block font-medium" htmlFor={id}>
          분야(폴더)
        </label>
        <select id={id} className="input mt-1 w-full" value={value} onChange={(event) => onChange(event.target.value)}>
          {THEORY_DOMAINS.map((domain) => (
            <option key={domain} value={domain}>
              {DOMAIN_LABEL[domain]}({domain})
            </option>
          ))}
        </select>
      </div>
    );
  }
  if (kind === 'code' || kind === 'error') {
    return (
      <div>
        <label className="block font-medium" htmlFor={id}>
          라이브러리(폴더)
        </label>
        <input id={id} className="input mt-1 w-full" value={value} list={`${id}-list`} onChange={(event) => onChange(event.target.value.trim().toLowerCase())} />
        <datalist id={`${id}-list`}>
          {folders.map((folder) => (
            <option key={folder} value={folder} />
          ))}
        </datalist>
        <p className="muted mt-1 text-xs">library 속성도 이 이름이 됩니다.</p>
      </div>
    );
  }
  return null;
}

export function NewPageDialog({ open, workspace, initialId, onCreated, onClose }: { open: boolean; workspace: Workspace; initialId: string; onCreated: (path: string) => void; onClose: () => void }) {
  const base = useId();
  const kb = workspace.overlay.kb;
  const [kind, setKind] = useState<NewPageKind>(initialId.startsWith('term-') ? 'term' : initialId.startsWith('guide-') ? 'guide' : 'theory');
  const [id, setId] = useState(initialId);
  const [title, setTitle] = useState('');
  const [sub, setSub] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const subValue = sub ?? defaultSubFolder(kind, id);
  const path = id ? newPagePath(kind, id, kind === 'theory' || kind === 'code' || kind === 'error' ? subValue : '') : '';
  const reason = !workspace.bundle
    ? '편집 묶음을 먼저 만드세요.'
    : !title.trim()
      ? '제목을 쓰세요.'
      : (idProblem(id, kind, idTaken(kb, workspace, null)) ?? subFolderProblem(kind, subValue) ?? (pathTaken(workspace, path) ? `${path}에 파일이 이미 있습니다.` : busy ? '만드는 중입니다.' : null));
  return (
    <FormDialog
      open={open}
      title="새 페이지"
      confirmLabel="만들기"
      disabledReason={reason}
      testId="new-page-dialog"
      onConfirm={() => {
        setBusy(true);
        void createPage(workspace, { kind, id, title: title.trim(), sub: subValue }).then((created) => {
          setBusy(false);
          if (created) onCreated(created);
        });
      }}
      onCancel={onClose}
    >
      <p className="muted text-xs">templates/&lt;유형&gt;.mdx를 편집 원문으로 바꿔 시작합니다. 파일은 .md이고 status는 draft입니다. 작업 단계는 로드맵 작업 노드와 짝이라 여기서 만들지 않습니다.</p>
      <div>
        <label className="block font-medium" htmlFor={`${base}-kind`}>
          유형
        </label>
        <select
          id={`${base}-kind`}
          className="input mt-1 w-full"
          value={kind}
          data-testid="new-page-kind"
          onChange={(event) => {
            const next = event.target.value as NewPageKind;
            setKind(next);
            setSub(null);
            if (next === 'term' && !id.startsWith('term-')) setId(`term-${id.replace(/^guide-/, '')}`);
            if (next === 'guide' && !id.startsWith('guide-')) setId(`guide-${id.replace(/^term-/, '')}`);
          }}
        >
          {NEW_PAGE_KINDS.map((item) => (
            <option key={item} value={item}>
              {TYPE_LABEL[item]}({item})
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block font-medium" htmlFor={`${base}-title`}>
          제목
        </label>
        <input id={`${base}-title`} className="input mt-1 w-full" value={title} onChange={(event) => setTitle(event.target.value)} data-testid="new-page-title" />
      </div>
      <div>
        <label className="block font-medium" htmlFor={`${base}-id`}>
          id(영문 소문자·숫자·하이픈, 3~60자)
        </label>
        <input id={`${base}-id`} className="input mt-1 w-full" value={id} onChange={(event) => setId(event.target.value.trim().toLowerCase())} data-testid="new-page-id" />
      </div>
      <SubField kind={kind} value={subValue} folders={libraryFolders(kb, kind)} id={`${base}-sub`} onChange={setSub} />
      {path ? (
        <p className="text-xs">
          만들 파일: <code data-testid="new-page-path">{path}</code>
        </p>
      ) : null}
    </FormDialog>
  );
}

export function RenameDialog({
  open,
  page,
  workspace,
  onBeforeRename,
  onDone,
  onClose,
}: {
  open: boolean;
  page: KbPage;
  workspace: Workspace;
  onBeforeRename: () => Promise<void>;
  onDone: (path: string) => void;
  onClose: () => void;
}) {
  const base = useId();
  const kb = workspace.overlay.kb;
  const kind = kindForPath(page.path) ?? 'hub';
  const currentId = fileIdOf(page.path);
  const currentSub = page.folder.split('/').slice(3).join('/');
  const [id, setId] = useState(currentId);
  const [sub, setSub] = useState(currentSub);
  const [busy, setBusy] = useState(false);
  const references = useMemo(() => findReferences(kb, page), [kb, page]);
  const referringPages = new Set(references.map((item) => item.page.path)).size;
  const images = workspace.overlay.paths.filter((path) => path.startsWith(`${page.folder}/_assets/${currentId}/`)).length;
  const movable = kind === 'theory' || kind === 'code' || kind === 'error';
  const folderChanged = movable && sub !== currentSub;
  const reason = !workspace.bundle
    ? '편집 묶음을 먼저 만드세요.'
    : kind === 'hub'
      ? '개요 페이지는 id를 바꾸지 않습니다.'
      : kind === 'step' && id !== currentId
        ? '작업 단계는 로드맵 작업 노드와 짝이라 id를 바꾸지 않습니다(정책 12.4, 14절).'
        : id === currentId && !folderChanged
          ? '새 id나 새 폴더를 고르세요.'
          : (idProblem(id, kind, idTaken(kb, workspace, currentId)) ?? (movable ? subFolderProblem(kind, sub) : null) ?? (busy ? '바꾸는 중입니다.' : null));
  return (
    <FormDialog
      open={open}
      title="id 바꾸기·폴더 옮기기"
      confirmLabel="바꾸기"
      tone="danger"
      disabledReason={reason}
      testId="rename-dialog"
      onConfirm={() => {
        setBusy(true);
        void onBeforeRename()
          .then(() => renamePage(workspace, page, { id, sub: movable ? sub : currentSub }))
          .then((plan) => {
            setBusy(false);
            if (plan) onDone(plan.path);
          });
      }}
      onCancel={onClose}
    >
      <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100" role="note">
        바꾸면 이 편집 묶음에서 함께 고칩니다: 새 id의 파일과 <code>former_ids</code>, 이 페이지를 가리키는 링크·삽입·관계·카드 주소({references.length}곳, 페이지 {referringPages}쪽), 이미지 폴더와 이름 접두어({images}개), meta.json 목록, 옛 파일 지우기. 옛 id로 쓴 링크도 former_ids로 이어집니다.
      </p>
      <div>
        <label className="block font-medium" htmlFor={`${base}-id`}>
          새 id
        </label>
        <input id={`${base}-id`} className="input mt-1 w-full" value={id} onChange={(event) => setId(event.target.value.trim().toLowerCase())} data-testid="rename-id" />
      </div>
      {movable ? <SubField kind={kind} value={sub} folders={libraryFolders(kb, kind)} id={`${base}-sub`} onChange={setSub} /> : null}
    </FormDialog>
  );
}

export function DeleteDialog({
  open,
  page,
  workspace,
  onOpen,
  onDeprecate,
  onDeleted,
  onClose,
}: {
  open: boolean;
  page: KbPage;
  workspace: Workspace;
  onOpen: (page: KbPage, line: number | null) => void;
  onDeprecate: () => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const references = useMemo(() => findReferences(workspace.overlay.kb, page), [workspace.overlay.kb, page]);
  const [busy, setBusy] = useState(false);
  const reason = !workspace.bundle
    ? '편집 묶음을 먼저 만드세요.'
    : page.type === 'step'
      ? '작업 단계는 로드맵 작업 노드와 짝이라 여기서 지우지 않습니다(정책 12.4, 14.2). 로드맵 편집기에서 노드와 함께 지웁니다.'
      : references.length > 0
        ? `이 페이지를 가리키는 곳 ${references.length}곳을 먼저 고치세요(정책 12.4). 아니면 폐기로 표시하세요.`
        : busy
          ? '지우는 중입니다.'
          : null;
  return (
    <FormDialog
      open={open}
      title={`${page.title} 지우기`}
      confirmLabel="완전히 지우기"
      tone="danger"
      wide
      disabledReason={reason}
      testId="delete-dialog"
      extra={
        <button type="button" className="btn btn-secondary" onClick={onDeprecate}>
          폐기로 표시하기
        </button>
      }
      onConfirm={() => {
        setBusy(true);
        void deletePage(workspace, page).then((ok) => {
          setBusy(false);
          if (ok) onDeleted();
        });
      }}
      onCancel={onClose}
    >
      <p>
        완전히 지우면 <code>{page.path}</code>와 <code>_assets/{page.id}/</code>의 이미지가 반영 zip에서 지워집니다. 남겨 두고 다른 페이지로 안내하려면 폐기(<code>status: deprecated</code>와 <code>replaced_by</code>)를 쓰세요.
      </p>
      {references.length > 0 ? (
        <div>
          <p className="font-medium">이 페이지를 가리키는 곳</p>
          <ul className="mt-1 max-h-56 space-y-1 overflow-auto text-xs" data-testid="delete-references">
            {references.map((item, index) => (
              <li key={index}>
                <button type="button" className="link" onClick={() => onOpen(item.page, item.line)}>
                  {item.page.title}
                </button>{' '}
                <span className="muted">
                  {item.kind === 'property' ? '속성' : item.kind === 'card' ? '카드 주소' : item.kind === 'embed' ? '삽입' : '링크'}
                  {item.line ? ` · ${item.line}줄` : ''} · <code>{item.detail}</code>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="muted text-xs">이 페이지를 가리키는 다른 페이지가 없습니다.</p>
      )}
    </FormDialog>
  );
}

export type DbSettings = {
  readonly theme: 'system' | 'light' | 'dark';
  readonly mode: 'live' | 'source';
  readonly split: boolean;
  readonly previewDark: boolean;
  readonly previewWidth: 'desktop' | 'mobile';
};

export function SettingsDialog({ open, settings, onChange, onClose }: { open: boolean; settings: DbSettings; onChange: (next: DbSettings) => void; onClose: () => void }) {
  const base = useId();
  const radio = <K extends keyof DbSettings>(key: K, value: DbSettings[K], label: string) => (
    <label className="mr-4 inline-flex items-center gap-1.5">
      <input type="radio" name={`${base}-${String(key)}`} checked={settings[key] === value} onChange={() => onChange({ ...settings, [key]: value })} />
      {label}
    </label>
  );
  return (
    <FormDialog open={open} title="편집기 설정" confirmLabel="닫기" cancelLabel="취소" testId="db-settings" onConfirm={onClose} onCancel={onClose}>
      <p className="muted text-xs">이 브라우저에만 남는 설정입니다. 고정 설정(엄격한 줄바꿈, 위키링크, 첨부 위치, 링크 자동 갱신, 속성 보이기)은 사이트 규칙이라 바꾸지 않습니다(정책 3.4).</p>
      <fieldset>
        <legend className="font-medium">화면 밝기</legend>
        {radio('theme', 'system', '시스템 따라')}
        {radio('theme', 'light', '밝게')}
        {radio('theme', 'dark', '어둡게')}
      </fieldset>
      <fieldset>
        <legend className="font-medium">처음 여는 편집 보기</legend>
        {radio('mode', 'live', '실시간 미리보기')}
        {radio('mode', 'source', '원문 모드')}
      </fieldset>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={settings.split} onChange={(event) => onChange({ ...settings, split: event.target.checked })} />
        편집할 때 빠른 미리보기를 나란히 열기
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={settings.previewDark} onChange={(event) => onChange({ ...settings, previewDark: event.target.checked })} />
        미리보기를 어두운 화면으로
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={settings.previewWidth === 'mobile'} onChange={(event) => onChange({ ...settings, previewWidth: event.target.checked ? 'mobile' : 'desktop' })} />
        미리보기를 휴대폰 폭으로
      </label>
    </FormDialog>
  );
}
