import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronsDownUp,
  Command as CommandIcon,
  Files,
  FolderTree,
  House,
  Link2,
  ListTree,
  Lock,
  Package,
  PanelLeft,
  Pencil,
  PanelRight,
  Plus,
  Search,
  Workflow,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { shortSha } from '../../app/format.ts';
import { useMathCheck, useSourceFiles } from '../../app/convert-library.ts';
import { useLibraryData } from '../../app/library-data.ts';
import { href, navigate } from '../../app/router.ts';
import { appStore, useActiveSource, useAppState, type AppState } from '../../app/store.ts';
import { BundleCreateForm } from '../../components/BundleCreateForm.tsx';
import type { SourceBundle } from '../../core/source/types.ts';
import { useSaveStatus } from '../../app/use-save-status.ts';
import type { KbPage } from '../../core/kb/kb-index.ts';
import { helpDocs } from '../../help/index.ts';
import { isEnabled, type Command } from '../shared/commands.ts';
import { CommandPalette, commandItems, type PaletteItem } from '../shared/CommandPalette.tsx';
import { formatKeys, isTypingTarget, matchesKeys } from '../shared/keys.ts';
import { Tooltip } from '../shared/Tooltip.tsx';
import { usePersistentState } from '../shared/use-persistent-state.ts';
import { HelpDialog } from './HelpDialog.tsx';
import { NoteView } from './NoteView.tsx';
import { PageEditor } from './PageEditor.tsx';
import { FileExplorer, LinksPane, OutlinePane, SearchPane } from './panes.tsx';

// 데이터베이스 편집기(데이터베이스 편집기 정책 3절, Obsidian 기능 반영 검토).
// 화면은 Obsidian처럼 왼쪽 리본, 파일 탐색기, 가운데 탭과 노트, 오른쪽 개요·연결, 아래 상태 표시줄입니다.
// 읽기 보기는 저장소 원문(MDX)이고, 편집(Mod+E)은 편집 원문(Obsidian 표기)을 원문 모드로 고칩니다(3단계).
// 새 페이지, id 바꾸기, 속성 편집, 실시간 미리보기는 4단계 뒤쪽(데이터베이스 편집기 1차)에서 더해집니다.

const STAGE4_REASON = '4단계 뒤쪽(데이터베이스 편집기 1차)에서 더해집니다. 지금은 있는 페이지를 원문 모드로 고칩니다.';
const LIVE_PREVIEW_REASON = '실시간 미리보기는 4단계 뒤쪽에서 더해집니다. 지금은 원문 모드로 고치고, 출력(MDX)과 검사 결과를 아래에서 봅니다.';

function EditGate({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="obs-note">
      <div className="obs-gate" data-testid="edit-gate">
        <p className="obs-empty-title">{title}</p>
        {children}
      </div>
    </div>
  );
}

/** 편집 보기: 편집 묶음·기준·잠금을 확인한 뒤 편집 화면을 엽니다(정책 12.1). */
function EditPane({ page, active, state, onOpen }: { page: KbPage; active: SourceBundle; state: AppState; onOpen: (path: string) => void }) {
  const files = useSourceFiles(active);
  const checkMath = useMathCheck(true);
  const bundle = state.bundles.find((item) => item.id === state.activeBundleId) ?? null;
  const open = state.bundles.filter((item) => item.status !== 'merged');
  const owner = state.drafts
    .filter((draft) => draft.path === page.path && draft.bundleId !== bundle?.id)
    .map((draft) => state.bundles.find((item) => item.id === draft.bundleId))
    .find((item) => item && item.status !== 'merged');
  if (!bundle || bundle.status === 'merged') {
    return (
      <EditGate title={bundle ? `이미 main에 합쳐진 편집 묶음입니다("${bundle.name}")` : '편집 묶음을 먼저 만드세요'}>
        <p className="obs-hint">고친 페이지는 편집 묶음의 초안으로 저장되고, 묶음 하나가 반영 zip 하나가 됩니다(Pull Request 하나).</p>
        <BundleCreateForm variant="obs" />
        {open.length > 0 ? (
          <div>
            <p className="obs-field-label">열린 편집 묶음으로 바꾸기</p>
            <ul className="obs-quick-list">
              {open.map((item) => (
                <li key={item.id}>
                  <button type="button" className="obs-link-button" onClick={() => void appStore.selectBundle(item.id)}>
                    {item.name}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </EditGate>
    );
  }
  if (bundle.sourceId !== active.id) {
    const base = state.sources.find((item) => item.id === bundle.sourceId);
    return (
      <EditGate title={`지금 편집 묶음("${bundle.name}")은 다른 기준에서 만들었습니다`}>
        <p className="obs-hint">
          이 묶음의 기준은 <code>{shortSha(bundle.baseCommit)}</code>이고 지금 보는 기준은 <code>{shortSha(active.commit)}</code>입니다. 기준이 같아야 고칠 수 있습니다.
        </p>
        <div className="flex flex-wrap gap-2">
          {base ? (
            <button type="button" className="obs-button" onClick={() => void appStore.setActive(base.id)}>
              묶음의 기준으로 바꾸기
            </button>
          ) : null}
          <a className="obs-button" href={href('/bundle')}>
            편집 묶음 화면에서 기준 옮기기
          </a>
        </div>
      </EditGate>
    );
  }
  if (owner) {
    return (
      <EditGate title={`이 페이지는 편집 묶음 "${owner.name}"에서 고치고 있습니다`}>
        <p className="obs-hint">한 페이지는 열린 편집 묶음 하나에만 들어갑니다. 그 묶음을 내보내 합치거나 버린 뒤 다른 묶음에서 고칠 수 있습니다.</p>
        <button type="button" className="obs-button" onClick={() => void appStore.selectBundle(owner.id).then(() => onOpen(page.path))}>
          그 묶음으로 바꾸기
        </button>
      </EditGate>
    );
  }
  if (!files) return <p className="obs-hint p-4">변환기를 준비하는 중…</p>;
  return <PageEditor key={`${bundle.id}:${active.id}:${page.path}`} page={page} source={active} bundle={bundle} files={files} checkMath={checkMath} />;
}

interface NoteTab {
  readonly key: number;
  readonly history: readonly (string | null)[];
  readonly index: number;
}

const DEFAULT_LAYOUT = { left: true, right: true, leftView: 'files', rightView: 'outline' };

function ancestors(path: string): string[] {
  const parts = path.split('/');
  const result: string[] = [];
  for (let i = 2; i < parts.length; i++) result.push(parts.slice(0, i).join('/'));
  return result;
}

function RibbonButton({ label, keys, description, reason, onClick, children }: { label: string; keys?: string; description?: string; reason?: string | null; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label} keys={keys} description={description} reason={reason} side="right">
      {(trigger) => (
        <button {...trigger} type="button" className="obs-ribbon-button" aria-label={label} aria-disabled={reason ? true : undefined} onClick={onClick}>
          {children}
        </button>
      )}
    </Tooltip>
  );
}

export function DbEditor({ open, edit = false }: { open: string | null; edit?: boolean }) {
  const saveStatus = useSaveStatus();
  const appState = useAppState();
  const active = useActiveSource();
  const data = useLibraryData(active);
  const kb = data.status === 'ready' ? data.data.kb : null;

  const [layout, setLayout] = usePersistentState('dsl-editor:db-layout', DEFAULT_LAYOUT);
  const [tabs, setTabs] = useState<readonly NoteTab[]>([]);
  const [activeTab, setActiveTab] = useState(0);
  const [nextKey, setNextKey] = useState(1);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set(['content/kb', 'templates']));
  const [scrollTo, setScrollTo] = useState<{ line: number; nonce: number } | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpTopic, setHelpTopic] = useState('writing');
  const [handledOpen, setHandledOpen] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [editing, setEditing] = useState(false);

  const tab = tabs[activeTab] ?? null;
  const activePath = tab ? (tab.history[tab.index] ?? null) : null;
  const page = activePath && kb ? (kb.byPath.get(activePath) ?? null) : null;

  const openPage = useCallback(
    (target: KbPage, newTab = false, line: number | null = null) => {
      setExpanded((current) => new Set([...current, ...ancestors(target.path)]));
      const at = tabs[activeTab];
      if (newTab || !at) {
        setTabs([...tabs, { key: nextKey, history: [target.path], index: 0 }]);
        setActiveTab(tabs.length);
        setNextKey(nextKey + 1);
      } else if (at.history[at.index] !== target.path) {
        const history = [...at.history.slice(0, at.index + 1), target.path];
        setTabs(tabs.map((item, i) => (i === activeTab ? { ...item, history, index: history.length - 1 } : item)));
      }
      setScrollTo(line ? { line, nonce: Date.now() } : null);
    },
    [activeTab, nextKey, tabs],
  );

  // 로드맵 편집기의 "데이터베이스 편집기에서 열기"(#/db?open=<id>)
  const openKey = open && kb ? `${data.status === 'ready' ? data.data.bundleId : ''}:${open}` : null;
  if (openKey && openKey !== handledOpen && kb && open) {
    setHandledOpen(openKey);
    const target = kb.byId.get(open) ?? kb.resolve(open);
    // 편집 묶음 화면의 "편집기에서 고치기"(#/db?open=<id>&edit=1)
    if (target && edit) setEditing(true);
    if (target) {
      const existing = tabs.findIndex((item) => item.history[item.index] === target.path);
      if (existing >= 0) setActiveTab(existing);
      else {
        setExpanded((current) => new Set([...current, ...ancestors(target.path)]));
        setTabs([...tabs, { key: nextKey, history: [target.path], index: 0 }]);
        setActiveTab(tabs.length);
        setNextKey(nextKey + 1);
      }
    }
  }

  const closeTab = (index: number) => {
    setTabs((current) => current.filter((_, i) => i !== index));
    setActiveTab((current) => (index < current || current >= tabs.length - 1 ? Math.max(0, current - 1) : current));
  };

  const go = (delta: -1 | 1) => {
    if (!tab) return;
    const index = tab.index + delta;
    if (index < 0 || index >= tab.history.length) return;
    setTabs((current) => current.map((item, i) => (i === activeTab ? { ...item, index } : item)));
  };

  const newTab = () => {
    setTabs((current) => [...current, { key: nextKey, history: [null], index: 0 }]);
    setActiveTab(tabs.length);
    setNextKey(nextKey + 1);
  };

  const setLeftView = (view: 'files' | 'search') => {
    setLayout({ ...layout, left: true, leftView: view });
    // 찾기 칸이 그려진 다음에 포커스를 옮깁니다.
    if (view === 'search') window.setTimeout(() => document.getElementById('obs-search-input')?.focus(), 30);
  };

  const openHelp = (topic?: string) => {
    if (topic) setHelpTopic(topic);
    setHelpOpen(true);
  };

  const announce = (text: string) => {
    setAnnouncement('');
    window.setTimeout(() => setAnnouncement(text), 30);
  };

  const onDisabled = (label: string, reason: string) => {
    appStore.toast('info', `${label}: ${reason}`);
    announce(`${label}: ${reason}`);
  };

  const noKb = kb ? null : '먼저 라이브러리를 불러오세요.';
  const editReason = !page ? '열린 페이지가 없습니다.' : page.root !== 'content/kb' ? '지식 베이스(content/kb) 페이지만 고칩니다. 템플릿은 저장소에서 고칩니다.' : null;
  const isEditing = editing && editReason === null;
  const activeBundle = appState.bundles.find((item) => item.id === appState.activeBundleId) ?? null;
  const draftHere = page && activeBundle ? appState.drafts.some((draft) => draft.bundleId === activeBundle.id && draft.path === page.path) : false;
  const toggleEdit = () => {
    if (editReason) onDisabled('편집', editReason);
    else {
      setEditing(!isEditing);
      announce(isEditing ? '읽기 보기로 바꿨습니다.' : '편집(원문 모드)으로 바꿨습니다.');
    }
  };
  const commands: Command[] = [
    { id: 'switcher', group: '탐색', label: '빠른 전환(페이지 찾아 열기)', keys: 'Mod+O', disabledReason: noKb, run: () => setSwitcherOpen(true) },
    { id: 'palette', group: '탐색', label: '명령 팔레트', keys: 'Mod+P', run: () => setPaletteOpen(true) },
    { id: 'search', group: '탐색', label: '모든 페이지에서 찾기', keys: 'Mod+Shift+F', disabledReason: noKb, run: () => setLeftView('search') },
    { id: 'back', group: '탐색', label: '뒤로', keys: 'Mod+Alt+ArrowLeft', disabledReason: tab && tab.index > 0 ? null : '뒤로 갈 페이지가 없습니다.', run: () => go(-1) },
    {
      id: 'forward',
      group: '탐색',
      label: '앞으로',
      keys: 'Mod+Alt+ArrowRight',
      disabledReason: tab && tab.index < tab.history.length - 1 ? null : '앞으로 갈 페이지가 없습니다.',
      run: () => go(1),
    },
    { id: 'tab.new', group: '탭', label: '새 탭', run: newTab },
    { id: 'tab.close', group: '탭', label: '지금 탭 닫기', disabledReason: tab ? null : '열린 탭이 없습니다.', run: () => closeTab(activeTab) },
    { id: 'left', group: '화면', label: '왼쪽 사이드바 보이기', checked: layout.left, run: () => setLayout({ ...layout, left: !layout.left }) },
    { id: 'right', group: '화면', label: '오른쪽 사이드바 보이기', checked: layout.right, run: () => setLayout({ ...layout, right: !layout.right }) },
    { id: 'outline', group: '화면', label: '개요 보기', run: () => setLayout({ ...layout, right: true, rightView: 'outline' }) },
    { id: 'links', group: '화면', label: '연결(백링크) 보기', run: () => setLayout({ ...layout, right: true, rightView: 'links' }) },
    { id: 'collapse', group: '화면', label: '탐색기 폴더 모두 접기', run: () => setExpanded(new Set()) },
    { id: 'page.new', group: '페이지', label: '새 페이지', disabledReason: STAGE4_REASON, run: () => undefined },
    { id: 'page.rename', group: '페이지', label: 'id 바꾸기', disabledReason: STAGE4_REASON, run: () => undefined },
    { id: 'page.delete', group: '페이지', label: '페이지 지우기', disabledReason: STAGE4_REASON, run: () => undefined },
    { id: 'page.property', group: '페이지', label: '속성 더하기', disabledReason: STAGE4_REASON, run: () => undefined },
    { id: 'page.edit', group: '페이지', label: '편집과 읽기 바꾸기', keys: 'Mod+E', checked: isEditing, disabledReason: editReason, run: toggleEdit },
    { id: 'page.livePreview', group: '페이지', label: '실시간 미리보기', disabledReason: LIVE_PREVIEW_REASON, run: () => undefined },
    { id: 'page.insertTable', group: '페이지', label: '표 넣기', disabledReason: STAGE4_REASON, run: () => undefined },
    ...helpDocs('db-editor').map((doc) => ({ id: `help.${doc.id}`, group: '도움말', label: `도움말: ${doc.title}`, description: doc.summary, run: () => openHelp(doc.id) })),
    { id: 'bundle.open', group: '편집 묶음', label: '편집 묶음 화면 열기(내보내기, 검사 보고서)', run: () => navigate('/bundle') },
    { id: 'go.roadmap', group: '편집기', label: '로드맵 편집기로 바꾸기', run: () => navigate('/roadmap') },
    { id: 'go.home', group: '편집기', label: '첫 화면으로', run: () => navigate('/') },
    { id: 'go.load', group: '편집기', label: '라이브러리 불러오기', run: () => navigate('/load') },
    { id: 'archive', group: '편집기', label: '작업 보관 파일 내보내기', disabledReason: appState.ready ? null : '원문 보관소를 여는 중입니다.', run: () => void appStore.exportArchive() },
  ];

  const commandsRef = useRef(commands);
  useEffect(() => {
    commandsRef.current = commands;
  });
  const dialogsOpen = switcherOpen || paletteOpen || helpOpen;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || dialogsOpen) return;
      const typing = isTypingTarget(event.target);
      for (const command of commandsRef.current) {
        if (!command.keys || (typing && !command.keys.startsWith('Mod+'))) continue;
        if (!matchesKeys(event, command.keys)) continue;
        event.preventDefault();
        if (isEnabled(command)) command.run();
        else {
          appStore.toast('info', `${command.label}: ${command.disabledReason ?? ''}`);
        }
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialogsOpen]);

  const switcherItems = useMemo(
    (): PaletteItem[] =>
      (kb?.pages ?? []).map((item) => ({
        id: item.path,
        label: item.title,
        group: item.folder.replace(/^content\/kb/, '지식 베이스').replace(/^templates/, '템플릿'),
        detail: [item.id, ...item.aliases].join(' · '),
        run: () => openPage(item),
      })),
    [kb, openPage],
  );

  const emptyText = !appState.ready ? '원문 보관소를 여는 중…' : !active ? '불러온 라이브러리가 없습니다.' : data.status === 'loading' ? '페이지를 읽는 중…' : '페이지가 없습니다.';
  const base = active ? `${active.ref ?? 'zip'}@${shortSha(active.commit)}` : null;
  const libraryName = active ? `${active.repo.name}` : '라이브러리 없음';
  const breadcrumb = page
    ? (() => {
        const parts: string[] = [];
        const root = kb?.roots.find((candidate) => candidate.path === page.root);
        if (root) parts.push(root.title);
        let node = root;
        for (const segment of page.folder.slice(page.root.length).split('/').filter(Boolean)) {
          node = node?.folders.find((child) => child.name === segment);
          if (node) parts.push(node.title);
        }
        return parts;
      })()
    : [];

  const helpButton = (
    <Tooltip label="도움말" description="글·표·코드·수식 쓰는 법" side="right">
      {(trigger) => (
        <button {...trigger} type="button" className="obs-help-button" aria-label="도움말 보기" data-testid="db-help-button" onClick={() => openHelp()}>
          ?
        </button>
      )}
    </Tooltip>
  );

  const center = (() => {
    if (!active || !kb) {
      return (
        <div className="obs-empty-state">
          <p className="obs-empty-title">{!active ? '아직 불러온 라이브러리가 없습니다.' : emptyText}</p>
          {!active ? (
            <>
              <p>라이브러리를 불러오면 지식 베이스 페이지가 왼쪽 탐색기에 나옵니다. 리본과 명령 팔레트는 지금도 둘러볼 수 있습니다.</p>
              <a className="obs-button" href={href('/load')}>
                라이브러리 불러오기
              </a>
            </>
          ) : null}
          {data.status === 'error' ? <p className="obs-error">{data.message}</p> : null}
        </div>
      );
    }
    if (!page) {
      const shortcuts = kb.roots[0]?.folders.filter((folder) => folder.index) ?? [];
      return (
        <div className="obs-empty-state">
          <p className="obs-empty-title">열린 페이지가 없습니다</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" className="obs-button" onClick={() => setSwitcherOpen(true)}>
              페이지 찾아 열기 <kbd>{formatKeys('Mod+O')}</kbd>
            </button>
            <button type="button" className="obs-button" onClick={() => setLeftView('search')}>
              모든 페이지에서 찾기 <kbd>{formatKeys('Mod+Shift+F')}</kbd>
            </button>
            <button type="button" className="obs-button" onClick={() => openHelp()}>
              도움말 보기
            </button>
          </div>
          {shortcuts.length ? (
            <>
              <p className="obs-empty-sub">자주 여는 곳</p>
              <ul className="obs-quick-list">
                {shortcuts.map((folder) => (
                  <li key={folder.path}>
                    <button type="button" className="obs-link-button" onClick={() => folder.index && openPage(folder.index)}>
                      {folder.title}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      );
    }
    if (isEditing) {
      return <EditPane page={page} active={active} state={appState} onOpen={() => setEditing(true)} />;
    }
    return (
      <>
        {draftHere && activeBundle ? (
          <p className="obs-draft-note" data-testid="draft-note">
            이 페이지에는 편집 묶음 "{activeBundle.name}"의 초안이 있습니다. 아래는 저장소 파일입니다.{' '}
            <button type="button" className="obs-link-button" onClick={toggleEdit}>
              편집에서 이어 고치기
            </button>
          </p>
        ) : null}
        <NoteView key={page.path} page={page} kb={kb} onOpen={(target, inNewTab) => openPage(target, inNewTab)} scrollTo={scrollTo} />
      </>
    );
  })();

  return (
    <div className="obs-root" data-testid="db-editor">
      <h1 id="main-heading" tabIndex={-1} className="sr-only">
        데이터베이스 편집기
      </h1>
      <div className="obs-workspace">
        <nav aria-label="리본" className="obs-ribbon">
          <RibbonButton label={layout.left ? '왼쪽 사이드바 접기' : '왼쪽 사이드바 펴기'} onClick={() => setLayout({ ...layout, left: !layout.left })}>
            <PanelLeft className="size-[18px]" aria-hidden="true" />
          </RibbonButton>
          <RibbonButton label="빠른 전환" keys="Mod+O" description="페이지 제목·별칭·초성으로 찾아 엽니다." reason={noKb} onClick={() => (kb ? setSwitcherOpen(true) : onDisabled('빠른 전환', noKb!))}>
            <Files className="size-[18px]" aria-hidden="true" />
          </RibbonButton>
          <RibbonButton label="명령 팔레트" keys="Mod+P" description="이 편집기의 모든 명령을 찾아 실행합니다." onClick={() => setPaletteOpen(true)}>
            <CommandIcon className="size-[18px]" aria-hidden="true" />
          </RibbonButton>
          <RibbonButton label="새 페이지" description="템플릿으로 새 페이지를 만듭니다." reason={STAGE4_REASON} onClick={() => onDisabled('새 페이지', STAGE4_REASON)}>
            <Plus className="size-[18px]" aria-hidden="true" />
          </RibbonButton>
          <RibbonButton label="편집 묶음" description="고친 페이지를 반영 zip으로 내보내고 검사 보고서를 넣습니다." onClick={() => navigate('/bundle')}>
            <Package className="size-[18px]" aria-hidden="true" />
          </RibbonButton>
          <RibbonButton label="로드맵 편집기로" onClick={() => navigate('/roadmap')}>
            <Workflow className="size-[18px]" aria-hidden="true" />
          </RibbonButton>
          <RibbonButton label="첫 화면으로" onClick={() => navigate('/')}>
            <House className="size-[18px]" aria-hidden="true" />
          </RibbonButton>
          <div className="flex-1" />
          {!layout.left ? helpButton : null}
        </nav>
        {layout.left ? (
          <aside aria-label="왼쪽 사이드바" className="obs-sidebar obs-sidebar-left">
            <div className="obs-sidebar-head" role="group" aria-label="왼쪽 사이드바 보기">
              <button type="button" className="obs-icon-tab" aria-pressed={layout.leftView === 'files'} aria-label="파일 탐색기" title="파일 탐색기" onClick={() => setLeftView('files')}>
                <FolderTree className="size-4" aria-hidden="true" />
              </button>
              <button type="button" className="obs-icon-tab" aria-pressed={layout.leftView === 'search'} aria-label="찾기" title="찾기" onClick={() => setLeftView('search')}>
                <Search className="size-4" aria-hidden="true" />
              </button>
              <div className="flex-1" />
              {layout.leftView === 'files' ? (
                <button type="button" className="obs-icon-tab" aria-label="폴더 모두 접기" title="폴더 모두 접기" onClick={() => setExpanded(new Set())}>
                  <ChevronsDownUp className="size-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <div className="obs-sidebar-body">
              {layout.leftView === 'search' ? (
                <SearchPane kb={kb} onOpen={(target, line) => openPage(target, false, line)} />
              ) : (
                <FileExplorer
                  kb={kb}
                  activePath={activePath}
                  expanded={expanded}
                  onToggle={(path) =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(path)) next.delete(path);
                      else next.add(path);
                      return next;
                    })
                  }
                  onOpen={(target, inNewTab) => openPage(target, inNewTab)}
                  emptyText={emptyText}
                />
              )}
            </div>
            <div className="obs-vault">
              <span className="obs-vault-name" title={base ?? undefined}>
                {libraryName}
              </span>
              {helpButton}
            </div>
          </aside>
        ) : null}
        <main className="obs-center" aria-label="노트">
          <div className="obs-tabbar">
            <nav aria-label="열린 페이지" className="min-w-0 flex-1">
              <ul className="obs-tabs">
                {tabs.map((item, index) => {
                  const path = item.history[item.index];
                  const title = path ? (kb?.byPath.get(path)?.title ?? path) : '새 탭';
                  return (
                    <li key={item.key} className={`obs-tab ${index === activeTab ? 'is-active' : ''}`}>
                      <button type="button" className="obs-tab-title" aria-current={index === activeTab ? 'page' : undefined} onClick={() => setActiveTab(index)}>
                        {title}
                      </button>
                      <button type="button" className="obs-tab-close" aria-label={`${title} 탭 닫기`} onClick={() => closeTab(index)}>
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
                <li>
                  <button type="button" className="obs-tab-new" aria-label="새 탭" title="새 탭" onClick={newTab}>
                    <Plus className="size-4" aria-hidden="true" />
                  </button>
                </li>
              </ul>
            </nav>
            <button
              type="button"
              className="obs-icon-tab"
              aria-label={layout.right ? '오른쪽 사이드바 접기' : '오른쪽 사이드바 펴기'}
              title="오른쪽 사이드바"
              onClick={() => setLayout({ ...layout, right: !layout.right })}
            >
              <PanelRight className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div className="obs-view-header">
            <button type="button" className="obs-icon-tab" aria-label="뒤로" aria-disabled={!tab || tab.index === 0 ? true : undefined} onClick={() => go(-1)}>
              <ArrowLeft className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="obs-icon-tab"
              aria-label="앞으로"
              aria-disabled={!tab || tab.index >= tab.history.length - 1 ? true : undefined}
              onClick={() => go(1)}
            >
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
            <p className="obs-breadcrumb">
              {breadcrumb.map((part) => (
                <span key={part}>{part} / </span>
              ))}
              <span className="font-medium">{page?.title ?? ''}</span>
            </p>
            {page ? (
              <Tooltip label={isEditing ? '읽기 보기로' : '편집(원문 모드)으로'} keys="Mod+E" reason={editReason}>
                {(trigger) => (
                  <button
                    {...trigger}
                    type="button"
                    className={`obs-mode-badge ${isEditing ? 'is-editing' : ''}`}
                    aria-disabled={editReason ? true : undefined}
                    aria-pressed={isEditing}
                    data-testid="db-mode"
                    onClick={toggleEdit}
                  >
                    {editReason ? (
                      <>
                        <Lock className="size-3.5" aria-hidden="true" /> 읽기 전용
                      </>
                    ) : isEditing ? (
                      <>
                        <Pencil className="size-3.5" aria-hidden="true" /> 편집 · 원문 모드
                      </>
                    ) : (
                      <>
                        <BookOpen className="size-3.5" aria-hidden="true" /> 읽기 · 저장소 원문
                      </>
                    )}
                  </button>
                )}
              </Tooltip>
            ) : null}
          </div>
          <div className="obs-view" data-testid="db-note">
            {center}
          </div>
        </main>
        {layout.right ? (
          <aside aria-label="오른쪽 사이드바" className="obs-sidebar obs-sidebar-right">
            <div className="obs-sidebar-head" role="group" aria-label="오른쪽 사이드바 보기">
              <button type="button" className="obs-icon-tab" aria-pressed={layout.rightView === 'outline'} aria-label="개요" title="개요" onClick={() => setLayout({ ...layout, rightView: 'outline' })}>
                <ListTree className="size-4" aria-hidden="true" />
              </button>
              <button type="button" className="obs-icon-tab" aria-pressed={layout.rightView === 'links'} aria-label="연결" title="연결" onClick={() => setLayout({ ...layout, rightView: 'links' })}>
                <Link2 className="size-4" aria-hidden="true" />
              </button>
              <p className="obs-side-title">{layout.rightView === 'links' ? '연결' : '개요'}</p>
            </div>
            <div className="obs-sidebar-body">
              {layout.rightView === 'links' ? (
                <LinksPane page={page} kb={kb} onOpen={(target, line) => openPage(target, false, line)} />
              ) : (
                <OutlinePane page={page} onLine={(line) => setScrollTo({ line, nonce: Date.now() })} />
              )}
            </div>
          </aside>
        ) : null}
      </div>
      <footer className="obs-statusbar" aria-label="상태 표시줄">
        <span>{kb ? `지식 베이스 ${kb.pages.filter((item) => item.root === 'content/kb').length}쪽` : '페이지 없음'}</span>
        {page ? (
          <>
            <span>들어오는 링크 {kb?.backlinks.get(page.id)?.length ?? 0}</span>
            <span>낱말 {page.scan.words.toLocaleString('ko-KR')}</span>
            <span>글자 {page.scan.characters.toLocaleString('ko-KR')}</span>
            <span>{isEditing ? '편집 중' : editReason ? '읽기 전용' : '읽기'}</span>
          </>
        ) : null}
        <span>기준 {base ?? '없음'}</span>
        <a className="obs-status-link" href={href('/bundle')} data-testid="db-bundle-status">
          {activeBundle
            ? `편집 묶음 ${activeBundle.name} · 초안 ${appState.drafts.filter((draft) => draft.bundleId === activeBundle.id).length}`
            : '편집 묶음 없음'}
        </a>
        <span title={saveStatus.detail} data-testid="db-save-status">
          <span aria-hidden="true">{saveStatus.icon} </span>저장: {saveStatus.label}
          {saveStatus.reminder.due && saveStatus.label !== '작업 보관 파일을 내보낼 때' ? ' · ▲ 작업 보관 파일을 내보낼 때' : ''}
        </span>
      </footer>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <CommandPalette
        open={switcherOpen}
        title="빠른 전환"
        placeholder="페이지 제목, id, 초성으로 찾기"
        items={switcherItems}
        emptyText="맞는 페이지가 없습니다."
        onClose={() => setSwitcherOpen(false)}
        theme="auto"
        limit={60}
      />
      <CommandPalette
        open={paletteOpen}
        title="명령 팔레트"
        placeholder="명령 이름이나 초성으로 찾기"
        items={commandItems(commands)}
        emptyText="맞는 명령이 없습니다."
        onClose={() => setPaletteOpen(false)}
        theme="auto"
      />
      <HelpDialog open={helpOpen} topic={helpTopic} onTopic={setHelpTopic} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
