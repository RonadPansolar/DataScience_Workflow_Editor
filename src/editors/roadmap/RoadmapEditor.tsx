import { Database, House } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { shortSha } from '../../app/format.ts';
import { useLibraryData } from '../../app/library-data.ts';
import { href, navigate } from '../../app/router.ts';
import { appStore, useActiveSource, useAppState } from '../../app/store.ts';
import { useSaveStatus } from '../../app/use-save-status.ts';
import { editBlockReason, editRoadmap, latestRoadmap, reorderRoadmap, saveRoadmapText, useRoadmapWorkspace } from '../../app/roadmap-actions.ts';
import { createFamily, createMethod, deleteNode, enqueue, isNewPage, nodeUse, relocateNode, reorderNode as reorderTaxonomy, restoreState, saveRecipe, saveStructure, saveVocab, useTaxonomy, type RecipeEntry, type TaxonomyResult } from '../../app/taxonomy-actions.ts';
import { draftsLoading, readSourceBytes, useWorkspace } from '../../app/workspace.ts';
import { decodeUtf8 } from '../../core/bytes.ts';
import type { RoadmapSlot, VocabGroup } from '@dsl/schema/extension';
import type { RoadmapProblem } from '../../core/roadmap/checks.ts';
import { addSlot, coverageRows, recipesUsingSlot, removeSlot } from '../../core/roadmap/slots.ts';
import { adoptRecipe, copyRecipe, methodInfos, newRecipe, parseRecipe, recipePath, recipeTasks, type RecipeSave } from '../../core/roadmap/recipes.ts';
import { groupOfTerm, termUses } from '../../core/roadmap/vocab-edit.ts';
import { decideVersion, roadmapChanges } from '../../core/roadmap/changes.ts';
import { addDecision, addDeliverable, addEdge, clearLayout, moveNode, removeEdge, removeNode, resizePhase, reverseEdge, setEdgeShape, snap, tasksOf, updateEdge, updateNode } from '../../core/roadmap/edit.ts';
import { allowedEdgeTypes, connectReason as connectReasonOf, formatIssue, validatePages } from '../../core/roadmap/rules.ts';
import { hasEdgeShape, type EdgeShape } from '@dsl/schema/edge-shape';
import { buildRoadmapView as buildSiteView } from '@dsl/validate';
import { shapeOf } from '@dsl/validate/edge-shape';
import { CHANGELOG_PATH } from '../../core/roadmap/files.ts';
import { ROADMAP_PATH, type RoadmapFile } from '../../core/roadmap/schema.ts';
import { deleteProblem, moveProblem, renameProblem, siblingsOf, type TaxonomyNode } from '../../core/roadmap/taxonomy.ts';
import { flowFrom, type RoadmapView } from '../../core/roadmap/view.ts';
import { DeleteDialog, EdgeDialog, NodeDialog, ReorderDialog, type EdgeDraft, type NodeDraft } from './EditDialogs.tsx';
import { cmd, isEnabled, menuLabel, SEPARATOR, type Command, type MenuDef } from '../shared/commands.ts';
import { CommandPalette, commandItems } from '../shared/CommandPalette.tsx';
import { isTypingTarget, matchesKeys } from '../shared/keys.ts';
import { Menubar } from '../shared/Menubar.tsx';
import { ShortcutsDialog } from '../shared/ShortcutsDialog.tsx';
import { usePersistentState } from '../shared/use-persistent-state.ts';
import { type ViewMode, type Viewport } from './Canvas.tsx';
import { FlowCanvas, type CompareInfo, type InlineEdit } from './FlowCanvas.tsx';
import { TaxonomyForm } from './MethodForm.tsx';
import { PropsEditor } from './PropsEditor.tsx';
import { MoveNodeDialog, NewNodeDialog, RenameNodeDialog } from './TaxonomyDialogs.tsx';
import { NewSlotDialog, SlotPanel } from './SlotPanel.tsx';
import { TaxonomyPanel } from './TaxonomyPanel.tsx';
import { RecipePanel } from './RecipePanel.tsx';
import { problemsOf, RecipeComposer, RecipeDialog, RecipeList, type NewRecipe, type RecipeDialogKind } from './RecipeView.tsx';
import { VocabView } from './VocabView.tsx';
import { useEditLock } from '../../app/edit-lock.ts';
import { draftKey } from '../../core/edit/types.ts';
import { useEditHistory, type HistorySnapshot } from './edit-history.ts';
import { copySelection, pasteClip, readClip } from '../../core/roadmap/clip.ts';
import { EDITOR_VERSION } from '../../app/build-info.ts';
import { HelpDialog } from '../db/HelpDialog.tsx';
import { OptionsBar, PanelToggles, Toolbox, type ScreenId } from './chrome.tsx';
import { CoverageView } from './CoverageView.tsx';
import { BottomPanel, LeftPanel, RightPanel } from './panels.tsx';
import { acceptEdge, acceptMove, acceptNode, type WorkerImport } from '../../core/roadmap/worker-import.ts';
import { proposalGhosts, WorkerFileDialog, WorkerImportPanel, type WorkerImportState } from './WorkerImport.tsx';
import { clampZoom, DEFAULT_TOOL, nextZoom, TOOLS, type ToolId } from './tools.ts';

// 로드맵 편집기(정책안 14~17절). 화면은 포토샵처럼 메뉴 막대, 옵션 막대, 왼쪽 도구 상자,
// 가운데 캔버스, 옆과 아래의 패널, 상태 표시줄로 나뉩니다. 편집 묶음이 있으면 로드맵을 고쳐 그 묶음의 초안으로 저장합니다(5-3).

type Region = 'canvas' | 'left' | 'right' | 'bottom' | 'toolbox' | 'topbar' | 'help';

const REGION_NAME: Record<Region, string> = {
  canvas: '캔버스',
  left: '왼쪽 패널',
  right: '오른쪽 패널',
  bottom: '아래 패널',
  toolbox: '도구 상자',
  topbar: '옵션 막대',
  help: '도움말 패널',
};

/** 작업 공간 색(정책안 14.3, 19.1): 포토샵처럼 어두운 색이 기본이고, 밝게나 시스템 설정 따르기로 바꿉니다. */
type WorkspaceTheme = 'dark' | 'light' | 'system';
const THEMES: readonly WorkspaceTheme[] = ['dark', 'light', 'system'];

/**
 * 작업 공간(정책안 14.2): 화면마다 지금 하는 일에 쓰는 패널만 엽니다. 캔버스는 왼쪽·오른쪽, 표 화면은 표만으로 시작하고,
 * 문제 목록(아래)은 "문제 N"을 누를 때 엽니다. 격자와 미니맵은 캔버스 왼쪽 아래에서 켭니다.
 */
const DEFAULT_LAYOUT = {
  left: true,
  right: true,
  bottomPanel: false,
  tableLeft: false,
  tableRight: false,
  tableBottom: false,
  expanded: false,
  gridOn: false,
  minimapOn: false,
  codes: false,
  theme: 'dark' as WorkspaceTheme,
};
type Panel = 'left' | 'right' | 'bottom';
const PANEL_KEY = {
  canvas: { left: 'left', right: 'right', bottom: 'bottomPanel' },
  table: { left: 'tableLeft', right: 'tableRight', bottom: 'tableBottom' },
} as const;

const DARK_QUERY = '(prefers-color-scheme: dark)';

function subscribeColorScheme(onChange: () => void): () => void {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function prefersDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

/** 단계 블록에서 들어올 때의 확대 비율(정책안 19.6: 단계 블록 수준에서 노드를 누르면 60%로 확대해 그 자리로 감) */
const FOCUS_ZOOM = 0.6;

/** 화면 영역 요소(data-region). 편집기는 한 번에 하나만 열리므로 문서에서 찾습니다. */
function regionElement(region: Exclude<Region, 'help'>): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="roadmap-editor"] [data-region="${region}"]`);
}

function fitViewport(bounds: { x: number; y: number; width: number; height: number }, size: { width: number; height: number }, padding = 48): Viewport {
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);
  const zoom = clampZoom(Math.min((size.width - padding * 2) / width, (size.height - padding * 2) / height));
  return { zoom, x: (size.width - width * zoom) / 2 - bounds.x * zoom, y: (size.height - height * zoom) / 2 - bounds.y * zoom };
}

export function RoadmapEditor({ focus = null }: { readonly focus?: string | null } = {}) {
  const appState = useAppState();
  const active = useActiveSource();
  const data = useLibraryData(active);
  const libraryKb = data.status === 'ready' ? data.data.kb : null;
  const workspace = useWorkspace(active, libraryKb);
  const baseFile = data.status === 'ready' ? (data.data.roadmap?.file ?? null) : null;
  // main의 crisp-dm.json 글(쓰기 규칙의 기준, 21.2). 원본 묶음마다 한 번 읽습니다.
  const [baseText, setBaseText] = useState<{ id: string; text: string | null } | null>(null);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void readSourceBytes(active, ROADMAP_PATH).then((bytes) => {
      if (!cancelled) setBaseText({ id: active.id, text: bytes ? decodeUtf8(bytes, false) : null });
    });
    return () => {
      cancelled = true;
    };
  }, [active]);
  const roadmap = useRoadmapWorkspace(workspace, baseFile, baseText && active && baseText.id === active.id ? baseText.text : null);
  const view: RoadmapView | null = roadmap?.view ?? (data.status === 'ready' ? (data.data.roadmap?.view ?? null) : null);
  // 캔버스는 사이트와 같은 화면 데이터(@dsl/validate)를 공용 노드 부품으로 그립니다(정책안 14.3, 24.2).
  const siteView = useMemo(() => {
    if (roadmap) return roadmap.siteView;
    if (data.status !== 'ready' || !data.data.roadmap) return null;
    return buildSiteView(data.data.roadmap.file, validatePages(data.data.kb)).view ?? null;
  }, [roadmap, data]);
  const problems = useMemo(
    (): readonly RoadmapProblem[] =>
      roadmap
        ? roadmap.issues.map((issue): RoadmapProblem => ({ level: issue.level, message: formatIssue(issue), target: issue.target, rule: issue.rule, ...(issue.slot ? { slot: issue.slot } : {}), ...(issue.term ? { term: issue.term } : {}), ...(issue.recipe ? { recipe: issue.recipe } : {}) }))
        : data.status === 'ready'
          ? (data.data.roadmap?.problems ?? [])
          : [],
    [roadmap, data],
  );
  const bundle = workspace?.bundle ?? null;
  const planned = useMemo(() => (roadmap?.file ? decideVersion(roadmap.base, roadmapChanges(roadmap.base, roadmap.file)) : null), [roadmap]);

  // 판이 오르면 내보낼 때 CHANGELOG 한 줄이 저절로 더해지므로, 편집 묶음 화면과 같은 수가 되게 함께 셉니다.
  const changelogToo = roadmap && planned !== null && planned !== roadmap.base.version && !workspace?.drafts.some((draft) => draft.path === CHANGELOG_PATH) ? 1 : 0;

  const [tool, setTool] = useState<ToolId>('select');
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [layout, setLayout] = usePersistentState('dsl-editor:roadmap-layout', DEFAULT_LAYOUT);
  const [mode, setMode] = useState<ViewMode>('edit');
  const [leftTab, setLeftTab] = useState('outline');
  const [rightTab, setRightTab] = useState('props');
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [flowStart, setFlowStart] = useState<string | null>(null);
  const [flowDirection, setFlowDirection] = useState<'both' | 'forward' | 'backward'>('both');
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 80, zoom: 0.67 });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [fittedFor, setFittedFor] = useState<string | null>(null);
  const [focusedFor, setFocusedFor] = useState<string | null>(null);
  const systemDark = useSyncExternalStore(subscribeColorScheme, prefersDark, () => true);
  const theme: WorkspaceTheme = THEMES.includes(layout.theme) ? layout.theme : 'dark';
  const light = theme === 'light' || (theme === 'system' && !systemDark);
  const saveStatus = useSaveStatus();
  // 되돌리기 기록(16.6)
  const { history, past, future } = useEditHistory(bundle?.id ?? null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  // 작업자 편집 가져오기(24.6): 받은 제안. 받아들인 것은 초안에서 세므로 되돌리기와 어긋나지 않습니다.
  const [worker, setWorker] = useState<WorkerImportState | null>(null);
  const [workerFileOpen, setWorkerFileOpen] = useState(false);
  // 속성 패널의 글자 자리 막대를 미는 동안의 화살표 모양(저장하지 않음)
  const [shapePreview, setShapePreview] = useState<{ readonly id: string; readonly shape: EdgeShape } | null>(null);
  const [help, setHelp] = useState<{ topic: string; anchor: string | null } | null>(null);
  const [inline, setInline] = useState<InlineEdit | null>(null);
  // 분류 체계(8절, 15.11): 고른 방법·방법군. 캔버스에서 무언가를 고르면 속성 탭은 그것을 보입니다.
  const taxonomy = useTaxonomy(workspace);
  const [taxonomyId, setTaxonomyId] = useState<string | null>(null);
  const taxonomyNode = (selection.size === 0 && taxonomyId ? taxonomy?.taxonomy.byId.get(taxonomyId) : null) ?? null;
  const [taxonomyDialog, setTaxonomyDialog] = useState<
    null | { readonly kind: 'new'; readonly what: TaxonomyNode['kind']; readonly parent: string | null } | { readonly kind: 'move' | 'rename' | 'delete'; readonly node: TaxonomyNode }
  >(null);
  const [dialog, setDialog] = useState<
    | null
    | { readonly kind: 'node'; readonly draft: NodeDraft }
    | { readonly kind: 'edge'; readonly draft: EdgeDraft }
    | { readonly kind: 'reorder'; readonly phaseId: string; readonly ordered: readonly string[] }
    | { readonly kind: 'delete'; readonly items: readonly string[]; readonly ids: readonly string[] }
  >(null);


  // 캔버스 자리의 화면(14.5)과 슬롯(7절). 라이브러리가 확장을 받지 않으면 늘 캔버스입니다.
  const [wantedScreen, setWantedScreen] = useState<ScreenId>('canvas');
  const extended = Boolean(taxonomy && taxonomy.blocked === null);
  const screen: ScreenId = extended ? wantedScreen : 'canvas';
  const panels = PANEL_KEY[screen === 'canvas' ? 'canvas' : 'table'];
  const shown = { left: layout[panels.left], right: layout[panels.right], bottom: layout[panels.bottom] };
  /** 패널을 열거나 닫습니다. at은 바꿀 화면(기본은 지금 화면) */
  const showPanels = useCallback(
    (next: Partial<Record<Panel, boolean>>, at: ScreenId = screen) => {
      const keys = PANEL_KEY[at === 'canvas' ? 'canvas' : 'table'];
      const changes = Object.fromEntries((Object.keys(next) as Panel[]).map((panel) => [keys[panel], next[panel]!]));
      if (Object.entries(changes).some(([key, value]) => layout[key as keyof typeof layout] !== value)) setLayout({ ...layout, ...changes });
    },
    [layout, screen, setLayout],
  );
  /** 표 화면은 늘 표만으로 시작합니다. 줄을 누르면 오른쪽 패널이 열립니다. */
  const setScreen = (next: ScreenId, panelsOpen: Partial<Record<Panel, boolean>> = {}) => {
    if (next !== screen) showPanels(next === 'canvas' ? panelsOpen : { left: false, right: false, ...panelsOpen }, next);
    setWantedScreen(next);
  };
  const [slotId, setSlotId] = useState<string | null>(null);
  const [slotDialog, setSlotDialog] = useState<null | { readonly kind: 'new'; readonly task: string } | { readonly kind: 'delete'; readonly task: string; readonly slot: RoadmapSlot }>(null);
  const [vocabGroup, setVocabGroup] = useState<VocabGroup>('var_types');
  const [markedTerm, setMarkedTerm] = useState<string | null>(null);
  // 레시피(10절): 연 것의 파일 경로. null이면 목록
  const [recipeFile, setRecipeFile] = useState<string | null>(null);
  const [recipeDialog, setRecipeDialog] = useState<RecipeDialogKind | null>(null);
  const [recipeDelete, setRecipeDelete] = useState<RecipeEntry | null>(null);

  const toolDef = TOOLS.find((candidate) => candidate.id === tool) ?? DEFAULT_TOOL;
  // 캔버스의 배지와 분류 체계 나무에는 알림(M-10 "실행 불가" 등)을 뺀 문제만 셉니다.
  const problemCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const problem of problems) if (problem.target && problem.level !== 'notice') map.set(problem.target, (map.get(problem.target) ?? 0) + 1);
    return map;
  }, [problems]);
  const flow = useMemo(() => (view && flowStart ? flowFrom(view, flowStart, flowDirection) : null), [view, flowStart, flowDirection]);
  const errorTargets = useMemo(() => new Set(problems.filter((problem) => problem.level === 'error' && problem.target).map((problem) => problem.target!)), [problems]);

  // 로드맵을 처음 그릴 때 전체가 보이게 맞춥니다.
  const fitKey = view && size.width > 0 ? `${data.status === 'ready' ? data.data.bundleId : ''}:${view.id}` : null;
  if (fitKey && fitKey !== fittedFor) {
    setFittedFor(fitKey);
    setViewport(fitViewport(view!.bounds, size));
  }
  // 첫 화면의 로드맵 개요에서 단계를 누르고 들어오면(#/roadmap?focus=<노드 id>) 그 노드를 60%로 가운데에 둡니다.
  // 방법이나 방법군의 id면(데이터베이스 편집기의 "로드맵 편집기에서 고치기") 분류 체계 탭과 속성 폼을 엽니다.
  const focusKey = fitKey && focus && taxonomy && !draftsLoading(workspace) ? `${fitKey}:${focus}` : null;
  if (focusKey && focusKey !== focusedFor) {
    setFocusedFor(focusKey);
    const target = view!.nodes.find((node) => node.id === focus);
    if (focus && taxonomy?.taxonomy.byId.has(focus)) {
      setSelection(new Set());
      setTaxonomyId(focus);
      setLeftTab('taxonomy');
      setRightTab('props');
      showPanels({ left: true, right: true });
      setAnnouncement(`분류 체계의 ${taxonomy.taxonomy.byId.get(focus)!.title}(으)로 왔습니다.`);
    } else if (target) {
      setSelection(new Set([target.id]));
      setViewport({
        zoom: FOCUS_ZOOM,
        x: size.width / 2 - (target.x + target.width / 2) * FOCUS_ZOOM,
        y: size.height / 2 - (target.y + Math.min(target.height, size.height / FOCUS_ZOOM - 80) / 2) * FOCUS_ZOOM,
      });
      setAnnouncement(`${target.title}(으)로 왔습니다. 확대 60%`);
    } else {
      setAnnouncement(`"${focus}" 노드는 지금 로드맵에 없습니다.`);
    }
  }

  const announce = useCallback((text: string) => {
    setAnnouncement('');
    window.setTimeout(() => setAnnouncement(text), 30);
  }, []);

  const onDisabled = useCallback(
    (label: string, reason: string) => {
      appStore.toast('info', `${label}: ${reason}`);
      announce(`${label}: ${reason}`);
    },
    [announce],
  );

  const centerOn = useCallback(
    (id: string) => {
      const node = view?.nodes.find((candidate) => candidate.id === id);
      if (!node || size.width === 0) return;
      setViewport((current) => ({
        ...current,
        x: size.width / 2 - (node.x + node.width / 2) * current.zoom,
        y: size.height / 2 - (node.y + node.height / 2) * current.zoom,
      }));
    },
    [view, size],
  );

  const pickTaxonomy = useCallback(
    (id: string) => {
      setSelection(new Set());
      setTaxonomyId(id);
      setRightTab('props');
      // 표 화면은 오른쪽 패널이 닫힌 채 시작하므로, 고르면 엽니다. 캔버스에서 일부러 닫은 것은 그대로 둡니다.
      if (screen !== 'canvas') showPanels({ right: true });
    },
    [screen, showPanels],
  );

  const pick = useCallback(
    (id: string) => {
      // 문제 목록의 M 규칙은 방법·방법군 페이지를 가리킵니다.
      if (taxonomy?.taxonomy.byId.has(id)) {
        setLeftTab('taxonomy');
        // 표 화면에서는 표를 가리지 않게 속성만 엽니다.
        if (screen === 'canvas') showPanels({ left: true, right: true });
        pickTaxonomy(id);
        return;
      }
      setSelection(new Set([id]));
      if (screen !== 'canvas') showPanels({ right: true });
      if (view?.nodes.some((node) => node.id === id)) centerOn(id);
      const edge = view?.edges.find((candidate) => candidate.id === id);
      if (edge) centerOn(edge.from);
    },
    [view, centerOn, taxonomy, screen, showPanels, pickTaxonomy],
  );


  /** 작업의 슬롯을 오른쪽 "슬롯" 탭에 엽니다. slot이 null이면 목록만 */
  const openSlot = (task: string, slot: string | null) => {
    setTaxonomyId(null);
    setSelection(new Set([task]));
    setSlotId(slot);
    setRightTab('slots');
    showPanels({ right: true });
    centerOn(task);
  };
  /** 레시피를 열거나(경로) 목록으로 돌아갑니다(null). 연 동안만 오른쪽에 요약이 보입니다. */
  const openRecipe = (path: string | null) => {
    setWantedScreen('recipe');
    setRecipeFile(path);
    setSelection(new Set());
    setTaxonomyId(null);
    setRightTab('recipe');
    showPanels({ ...(screen === 'recipe' ? {} : { left: false }), right: path !== null }, 'recipe');
  };
  /** 문제 목록의 "보기": 문제가 난 화면의 그 자리를 엽니다(12.7). */
  const openProblem = (problem: RoadmapProblem) => {
    const group = problem.term ? groupOfTerm(problem.term) : null;
    if (problem.recipe) openRecipe(problem.recipe);
    else if (group) {
      setScreen('vocab');
      setVocabGroup(group);
      setMarkedTerm(problem.term!);
    } else if (problem.target && problem.slot) openSlot(problem.target, problem.slot);
    else if (problem.target) {
      if (!taxonomy?.taxonomy.byId.has(problem.target)) setScreen('canvas');
      pick(problem.target);
    }
  };

  const focusRegion = useCallback(
    (region: Region) => {
      const target = region === 'help' ? 'right' : region;
      const panelKey = target === 'left' || target === 'right' || target === 'bottom' ? target : null;
      const current = regionElement(target);
      if (current && current.contains(document.activeElement) && region !== 'help') {
        regionElement('canvas')?.focus();
        announce(REGION_NAME.canvas);
        return;
      }
      if (region === 'help') setRightTab('help');
      if (panelKey) showPanels({ [panelKey]: true });
      window.setTimeout(() => {
        const element = regionElement(target);
        const focusable = element?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], [tabindex="0"], button, input');
        (target === 'canvas' ? element : (focusable ?? element))?.focus();
      }, 0);
      announce(REGION_NAME[region]);
    },
    [announce, showPanels],
  );

  const zoomBy = useCallback(
    (direction: 1 | -1) => {
      setViewport((current) => {
        const zoom = nextZoom(current.zoom, direction);
        const cx = size.width / 2;
        const cy = size.height / 2;
        const scale = zoom / current.zoom;
        return { zoom, x: cx - (cx - current.x) * scale, y: cy - (cy - current.y) * scale };
      });
    },
    [size],
  );

  const zoomTo = useCallback(
    (zoom: number) => {
      setViewport((current) => {
        const cx = size.width / 2;
        const cy = size.height / 2;
        const scale = zoom / current.zoom;
        return { zoom, x: cx - (cx - current.x) * scale, y: cy - (cy - current.y) * scale };
      });
    },
    [size],
  );

  const fitAll = useCallback(() => {
    if (view && size.width) setViewport(fitViewport(view.bounds, size));
  }, [view, size]);

  const selectedNodes = view ? view.nodes.filter((node) => selection.has(node.id)) : [];
  const selectedEdges = view ? view.edges.filter((edge) => selection.has(edge.id)) : [];
  const fitSelection = () => {
    if (!selectedNodes.length) return;
    const minX = Math.min(...selectedNodes.map((node) => node.x));
    const minY = Math.min(...selectedNodes.map((node) => node.y));
    const maxX = Math.max(...selectedNodes.map((node) => node.x + node.width));
    const maxY = Math.max(...selectedNodes.map((node) => node.y + node.height));
    setViewport(fitViewport({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, size, 80));
  };

  const activate = (id: string) => {
    setSelection(new Set([id]));
    setRightTab('props');
    focusRegion('right');
  };

  const openInDb = (id: string) => navigate(`/db?open=${encodeURIComponent(id)}`);
  const togglePanel = (panel: Panel) => showPanels({ [panel]: !shown[panel] });
  const noRoadmap = view ? null : '먼저 라이브러리를 불러오세요.';
  const singleTaskOrPhase = selectedNodes.length === 1 && selectedNodes[0]!.page ? selectedNodes[0]! : null;
  const singleEdge = selectedEdges.length === 1 && selection.size === 1 ? selectedEdges[0]! : null;
  const selectionText = [selectedNodes.length ? `노드 ${selectedNodes.length}개` : '', selectedEdges.length ? `엣지 ${selectedEdges.length}개` : ''].filter(Boolean).join(', ');

  const nextProblem = () => {
    const targets = problems.map((problem) => problem.target).filter((target): target is string => Boolean(target));
    if (!targets.length) return;
    const current = [...selection][0];
    const index = current ? targets.indexOf(current) : -1;
    pick(targets[(index + 1) % targets.length]!);
    showPanels({ bottom: true });
  };

  // ---------- 편집(관리자 모드, 정책안 16절) ----------
  // 같은 브라우저의 여러 탭에서 같은 편집 묶음의 로드맵은 한 탭만 고칩니다(16.8, Web Locks). 넘겨받으면 초안을 다시 읽습니다.
  const lock = useEditLock(bundle ? draftKey(bundle.id, ROADMAP_PATH) : ROADMAP_PATH, Boolean(bundle && roadmap), () => undefined);
  const [lockGeneration, setLockGeneration] = useState(0);
  if (lock.generation !== lockGeneration) {
    setLockGeneration(lock.generation);
    if (lock.generation > 1) void appStore.reload();
  }
  const lockReason =
    lock.state === 'other' ? '다른 탭에서 이 편집 묶음의 로드맵을 고치고 있습니다. 캔버스 위 띠의 "여기서 편집"으로 넘겨받습니다.' : lock.state === 'acquiring' && bundle ? '이 탭에서 고칠 수 있는지 확인하는 중입니다.' : null;
  const editReason = mode !== 'edit' ? '편집 모드에서 고칩니다(Ctrl/⌘+Alt+1).' : (editBlockReason(workspace, roadmap) ?? lockReason);
  const file: RoadmapFile | null = roadmap?.file ?? null;
  const orderOf = (id: string) => roadmap?.kb.byId.get(id)?.order ?? null;
  const titleOf = (id: string) => view?.nodes.find((node) => node.id === id)?.title ?? id;
  const phaseIdOf = (id: string): string | null => {
    const node = file?.nodes.find((item) => item.id === id);
    if (!node) return null;
    if (node.type === 'phase') return node.id;
    if (node.type === 'task' || node.type === 'decision') return node.parent;
    return file?.nodes.find((item) => item.type === 'phase' && item.phase === 'de')?.id ?? null;
  };
  const snapshot = (orders: Readonly<Record<string, readonly string[]>> = {}): HistorySnapshot => ({ text: roadmap?.text ?? '', orders });
  /** group이 같은 이어진 입력(패널 입력란 하나)은 되돌리기 한 번으로 셉니다(15.10, 16.6). */
  const record = (label: string, before: HistorySnapshot, after: HistorySnapshot, group?: string) => {
    history.record(bundle?.id ?? null, { label, before, after, ...(group ? { group } : {}) });
    announce(`${label}: 저장했습니다`);
  };
  /** anyMode: 비교 보기에서도 고침(작업자 제안 받아들이기, 24.6). 편집 묶음·탭 잠금 규칙은 그대로 */
  const runEdit = async (label: string, op: (current: RoadmapFile) => RoadmapFile, group?: string, anyMode = false): Promise<boolean> => {
    const reason = anyMode ? (editBlockReason(workspace, roadmap) ?? lockReason) : editReason;
    if (reason) {
      onDisabled(label, reason);
      return false;
    }
    return enqueue(async () => {
      const current = await latestRoadmap(workspace!, roadmap!);
      const saved = await editRoadmap(workspace, current, label, op);
      if (saved === null) return false;
      if (saved !== current.text) record(label, { text: current.text, orders: {} }, { text: saved, orders: {} }, group);
      return true;
    });
  };
  const restore = async (target: HistorySnapshot) => {
    if (!workspace || !roadmap) return;
    for (const [phaseId, ordered] of Object.entries(target.orders)) await reorderRoadmap(workspace, roadmap, phaseId, ordered, false);
    await saveRoadmapText(workspace, await latestRoadmap(workspace, roadmap), target.text, '되돌리기');
  };
  /** 분류 체계의 조작이면 초안들을, 아니면 로드맵을 되돌립니다. 되돌리지 못했으면 false */
  const apply = async (label: string, target: HistorySnapshot, from: HistorySnapshot): Promise<boolean> => {
    if (!target.files || !from.files) {
      await restore(target);
      return true;
    }
    return workspace !== null && restoreState(workspace, target.files, from.files, label);
  };
  // 앞의 저장이 끝난 뒤의 기록을 읽습니다(enqueue).
  const undo = () =>
    enqueue(async () => {
      const id = bundle?.id ?? null;
      const entry = history.of(id).past.at(-1);
      if (!entry || !(await apply(`되돌리기(${entry.label})`, entry.before, entry.after))) return;
      history.undone(id, entry);
      announce(`되돌림: ${entry.label}`);
    });
  const redo = () =>
    enqueue(async () => {
      const id = bundle?.id ?? null;
      const entry = history.of(id).future.at(-1);
      if (!entry || !(await apply(`다시 하기(${entry.label})`, entry.after, entry.before))) return;
      history.redone(id, entry);
      announce(`다시 함: ${entry.label}`);
    });
  // ---------- 분류 체계(8.5, 15.11) ----------
  const taxonomyReason = editBlockReason(workspace, roadmap) ?? taxonomy?.blocked ?? lockReason;
  /** 저장했으면 true */
  const runTaxonomy = async (label: string, op: () => Promise<TaxonomyResult | null>, group?: string): Promise<boolean> => {
    if (taxonomyReason) {
      onDisabled(label, taxonomyReason);
      return false;
    }
    return enqueue(async () => {
      const result = await op();
      if (!result) return false;
      record(label, { ...snapshot(), files: result.before }, { ...snapshot(), files: result.after }, group);
      if (result.select && result.select !== taxonomyId) pickTaxonomy(result.select);
      return true;
    });
  };
  const onTaxonomy = (label: string, run: (node: TaxonomyNode) => void) => () => {
    if (!taxonomyNode) return onDisabled(label, '왼쪽 "분류 체계" 탭에서 방법군이나 방법을 고르세요.');
    run(taxonomyNode);
  };
  const addTaxonomy = (what: TaxonomyNode['kind']) => {
    if (taxonomyReason) return onDisabled(what === 'family' ? '방법군 더하기' : '방법 더하기', taxonomyReason);
    if (!taxonomy?.vocab) return onDisabled('더하기', '통제 어휘(content/roadmap/vocab.json)를 읽지 못했습니다. 문제 목록의 K-1을 보세요.');
    setLeftTab('taxonomy');
    setTaxonomyDialog({ kind: 'new', what, parent: taxonomyNode ? (taxonomyNode.kind === 'family' ? taxonomyNode.id : taxonomyNode.parent) : null });
  };
  const moveTaxonomy = (node: TaxonomyNode, parent: string | null) => {
    const problem = moveProblem(taxonomy!.taxonomy, file, node, parent);
    if (problem) return onDisabled('다른 방법군으로 옮기기', problem);
    void runTaxonomy(`${node.title} 옮기기`, () => relocateNode(workspace!, taxonomy!.taxonomy, node, { parent, id: node.id }));
  };
  const placeTaxonomy = (node: TaxonomyNode, index: number) => {
    const siblings = siblingsOf(taxonomy!.taxonomy, node);
    if (index < 0 || index >= siblings.length) return onDisabled('차례 바꾸기', index < 0 ? '이미 첫째입니다.' : '이미 마지막입니다.');
    if (siblings[index]?.id === node.id) return;
    void runTaxonomy(`${node.title} 차례 바꾸기`, () => reorderTaxonomy(workspace!, taxonomy!.taxonomy, node, index));
  };
  const stepTaxonomy = (direction: -1 | 1) =>
    onTaxonomy('차례 바꾸기', (node) => placeTaxonomy(node, siblingsOf(taxonomy!.taxonomy, node).findIndex((item) => item.id === node.id) + direction))();
  const renameTaxonomy = onTaxonomy('id 바꾸기', (node) => {
    const problem = taxonomyReason ?? renameProblem(taxonomy!.taxonomy, file, node, isNewPage(workspace!, node.page));
    if (problem) return onDisabled('id 바꾸기', problem);
    setTaxonomyDialog({ kind: 'rename', node });
  });
  const deleteTaxonomy = onTaxonomy('지우기', (node) => {
    const problem = taxonomyReason ?? deleteProblem(taxonomy!.taxonomy, file, node, nodeUse(workspace!, taxonomy!, node), isNewPage(workspace!, node.page));
    if (problem) return onDisabled('지우기', problem);
    setTaxonomyDialog({ kind: 'delete', node });
  });
  const moveTaxonomyDialog = onTaxonomy('다른 방법군으로 옮기기', (node) => (taxonomyReason ? onDisabled('옮기기', taxonomyReason) : setTaxonomyDialog({ kind: 'move', node })));
  const openTaxonomyBody = onTaxonomy('본문 열기', (node) => navigate(`/db?open=${encodeURIComponent(node.id)}${bundle ? '&edit=1' : ''}`));
  // ---------- 슬롯, 커버리지, 어휘(7절, 9절, 15.11) ----------
  const slotReason = editReason ?? taxonomy?.blocked ?? null;
  const addSlotTo = (task: string | null) => {
    if (slotReason) return onDisabled('슬롯 더하기', slotReason);
    if (!task || !file?.nodes.some((node) => node.id === task && node.type === 'task')) return onDisabled('슬롯 더하기', '작업 노드를 하나 고르세요. 슬롯은 작업에만 둡니다.');
    if (!taxonomy?.vocab) return onDisabled('슬롯 더하기', '통제 어휘(content/roadmap/vocab.json)를 읽지 못했습니다. 문제 목록의 K-1을 보세요.');
    if (taxonomy.taxonomy.roots.length === 0) return onDisabled('슬롯 더하기', '슬롯이 받을 방법군이 아직 없습니다. 왼쪽 "분류 체계" 탭에서 방법군을 먼저 만드세요.');
    setSlotDialog({ kind: 'new', task });
  };
  const deleteSlot = (task: string, slot: RoadmapSlot) => {
    if (slotReason) return onDisabled('슬롯 지우기', slotReason);
    const used = recipesUsingSlot(taxonomy?.recipes ?? [], task, slot.id);
    if (used.length > 0) return onDisabled('슬롯 지우기', `레시피 ${used.join(', ')}가 쓰는 슬롯입니다. 먼저 레시피를 고치세요(S-6).`);
    setSlotDialog({ kind: 'delete', task, slot });
  };
  const uses = useMemo(() => (taxonomy && screen === 'vocab' ? termUses(taxonomy.taxonomy, file, taxonomy.recipes) : null), [taxonomy, file, screen]);
  // ---------- 레시피(10절, 15.11) ----------
  const recipeTaskList = useMemo(() => (file && view ? recipeTasks(file, view) : []), [file, view]);
  const recipeMethods = useMemo(() => (taxonomy ? methodInfos(taxonomy.taxonomy) : new Map()), [taxonomy]);
  const recipeEntry = screen === 'recipe' && recipeFile ? (taxonomy?.recipes.find((entry) => entry.path === recipeFile) ?? null) : null;
  const recipeRead = useMemo(() => (recipeEntry ? parseRecipe(recipeEntry.data) : null), [recipeEntry]);
  const openedRecipe = recipeRead && 'recipe' in recipeRead ? recipeRead.recipe : null;
  const saveOpenRecipe: RecipeSave = (label, change, group) => runTaxonomy(`${openedRecipe?.title ?? '레시피'}: ${label}`, () => saveRecipe(workspace!, recipeFile!, (now) => now && change(now), label), group);
  const askRecipe = (kind: RecipeDialogKind) => (taxonomyReason ? onDisabled('레시피 만들기', taxonomyReason) : setRecipeDialog(kind));
  const createRecipe = (input: NewRecipe) => {
    setRecipeDialog(null);
    if (!file || !workspace || !taxonomy) return;
    const { id, title } = input;
    const recipe =
      input.from === 'profile'
        ? newRecipe({ id, title, roadmap: file, profile: input.profile, tasks: recipeTaskList })
        : input.from === 'copy'
          ? copyRecipe(input.recipe, id, title)
          : adoptRecipe(input.recipe, { id, title, roadmap: file, renamed: taxonomy.renamed });
    const path = recipePath(id);
    void runTaxonomy(`레시피 만들기: ${title}`, () => saveRecipe(workspace, path, () => recipe, '레시피 만들기')).then((ok) => ok && openRecipe(path));
  };
  const askDeleteRecipe = (entry: RecipeEntry) => (taxonomyReason ? onDisabled('레시피 지우기', taxonomyReason) : setRecipeDelete(entry));
  const taxonomyPanel = (
    <TaxonomyPanel
      data={taxonomy}
      roadmap={file}
      selected={taxonomyNode?.id ?? null}
      onSelect={pickTaxonomy}
      editReason={taxonomyReason}
      problemsByTarget={problemCounts}
      onDisabled={onDisabled}
      onAddFamily={() => addTaxonomy('family')}
      onAddMethod={() => addTaxonomy('method')}
      onMoveDialog={moveTaxonomyDialog}
      onMoveTo={moveTaxonomy}
      onReorder={placeTaxonomy}
      onStep={stepTaxonomy}
      onRename={renameTaxonomy}
      onDelete={deleteTaxonomy}
      onOpenBody={openTaxonomyBody}
      onOpenForm={(id) => {
        pickTaxonomy(id);
        focusRegion('right');
      }}
    />
  );
  const taxonomyForm =
    taxonomyNode && taxonomy ? (
      <TaxonomyForm
        key={taxonomyNode.id}
        node={taxonomyNode}
        data={taxonomy}
        roadmap={file}
        lockKey={bundle ? draftKey(bundle.id, taxonomyNode.page.path) : null}
        editReason={taxonomyReason}
        onEdit={(label, patch, group) => runTaxonomy(label, () => saveStructure(workspace!, taxonomyNode, patch, label), group)}
        onOpenBody={openTaxonomyBody}
        onStep={stepTaxonomy}
        onPick={pickTaxonomy}
      />
    ) : null;
  // 비교 모드(14.3, 19.5): main에 견줘 더한 것·고친 것·옮긴 것을 표시하고, 지운 노드는 main의 자리에 흐린 테두리로
  const compare = useMemo((): CompareInfo | null => {
    if (!roadmap?.file) return null;
    const marks = new Map<string, 'added' | 'changed' | 'moved'>();
    const removedNodes: { id: string; title: string; x: number; y: number; width: number; height: number }[] = [];
    const removedEdges: string[] = [];
    for (const change of roadmapChanges(roadmap.base, roadmap.file)) {
      if (change.action === 'add') marks.set(change.id, 'added');
      else if (change.action === 'update') marks.set(change.id, 'changed');
      else if (change.action === 'move' || change.action === 'layout') marks.set(change.id, 'moved');
      else if (change.target === 'node') {
        const old = roadmap.baseView?.nodes.find((node) => node.id === change.id);
        if (old) removedNodes.push({ id: old.id, title: old.title, x: old.x, y: old.y, width: old.width, height: old.height });
      } else removedEdges.push(change.id);
    }
    return { marks, removedNodes, removedEdges, proposals: worker ? proposalGhosts(worker, roadmap.file, roadmap.siteView, roadmap.view) : null };
  }, [roadmap, worker]);
  const movable = mode === 'edit' && !editReason && selectedNodes.length > 0 && selectedEdges.length === 0;
  const moveSelection = (dx: number, dy: number) => {
    if (!file || !view) return;
    const label = '노드 옮기기';
    void runEdit(label, (current) => {
      let next = current;
      for (const node of selectedNodes) {
        const parentId = node.type === 'task' || node.type === 'decision' ? node.parent : null;
        const parent = parentId ? view.nodes.find((item) => item.id === parentId) : null;
        const x = node.x - (parent?.x ?? 0) + dx;
        const y = node.y - (parent?.y ?? 0) + dy;
        next = moveNode(next, node.id, x, y);
      }
      return next;
    });
  };
  const singleNode = selectedNodes.length === 1 && selection.size === 1 ? selectedNodes[0]! : null;
  const deleteTargets = () => {
    if (!file) return;
    const ids = [...selection];
    const locked = ids.filter((id) => file.nodes.some((node) => node.id === id && (node.type === 'phase' || node.type === 'task')));
    if (locked.length > 0) {
      onDisabled('지우기', `단계·작업 노드(${locked.join(', ')})는 지울 수 없습니다(구조 잠금). 판단·최종 산출물·엣지만 지웁니다.`);
      return;
    }
    const items: string[] = [];
    let next = file;
    for (const id of ids) {
      if (next.nodes.some((node) => node.id === id)) {
        const result = removeNode(next, id);
        next = result.file;
        items.push(`노드 ${id}를 지웁니다${result.removedEdges.length ? `(닿은 엣지 ${result.removedEdges.join(', ')}도 함께)` : ''}.`);
      } else if (next.edges.some((edge) => edge.id === id)) {
        next = removeEdge(next, id);
        items.push(`엣지 ${id}를 지웁니다.`);
      }
    }
    const baseFlow = ids.filter((id) => /^[spdb]-/.test(id) && roadmap?.base.edges.some((edge) => edge.id === id));
    if (baseFlow.length > 0) items.push(`기본 흐름 엣지(${baseFlow.join(', ')})입니다. 닿지 않게 되는 작업은 문제 목록의 E-7로 보입니다.`);
    if (items.length === 0) return;
    if (baseFlow.length > 0 || items.some((item) => item.includes('닿은 엣지'))) setDialog({ kind: 'delete', items, ids });
    else void runEdit('지우기', () => next).then((ok) => ok && setSelection(new Set()));
  };
  const reorder = (direction: -1 | 1) => reorderNode(focusedNode() ?? singleNode?.id ?? null, direction);
  const reorderNode = (id: string | null, direction: -1 | 1) => {
    const target = view?.nodes.find((node) => node.id === id);
    if (!file || !target || target.type !== 'task') return onDisabled('작업 순서 바꾸기', '작업 노드에 포커스를 두거나 작업 노드를 하나 고르세요.');
    const phaseId = target.parent!;
    const ordered = tasksOf(file, phaseId, orderOf);
    const at = ordered.indexOf(target.id);
    const to = at + direction;
    if (to < 0 || to >= ordered.length) {
      onDisabled('작업 순서 바꾸기', direction < 0 ? '이미 그 단계의 첫 작업입니다.' : '이미 그 단계의 마지막 작업입니다.');
      return;
    }
    const next = [...ordered];
    next.splice(at, 1);
    next.splice(to, 0, target.id);
    setDialog({ kind: 'reorder', phaseId, ordered: next });
  };
  /** 키보드 포커스가 있는 노드(정책안 16.3: 노드에 포커스를 두고 E를 누르면 그 노드가 출발) */
  const focusedNode = (): string | null => {
    const element = document.activeElement instanceof HTMLElement ? document.activeElement.closest('[data-node]') : null;
    return element?.getAttribute('data-node') ?? null;
  };
  const openNode = (mode: NodeDraft['mode'], fromToolbox = false) => {
    if (editReason) return onDisabled(mode === 'add-deliverable' ? '최종 산출물 더하기' : '판단 더하기', editReason);
    const focused = focusedNode();
    // 마우스 길(15.1): 포커스가 노드에 없으면 도구를 고르고, 캔버스를 누른 자리에 만듭니다. 키보드 길(17.2, 8-1)은 바로 창.
    if (fromToolbox && !focused) {
      setTool(mode === 'add-deliverable' ? 'deliverable' : 'decision');
      return;
    }
    const parent = [...(focused ? [focused] : []), ...selection].map(phaseIdOf).find((id): id is string => Boolean(id));
    setDialog({ kind: 'node', draft: { mode, id: null, ...(parent ? { parent } : {}) } });
  };
  /** E(16.3): 포커스가 있는 노드가 출발이 되고, Tab으로 도착을 고른 뒤 Enter. 포커스가 없으면 잇기 도구(출발·도착을 차례로 누르기) */
  const startConnect = () => {
    if (editReason) return onDisabled('엣지 잇기', editReason);
    const from = focusedNode();
    if (from && file?.nodes.some((node) => node.id === from)) {
      setConnectFrom(from);
      announce(`엣지 잇기: 출발 ${titleOf(from)}. Tab으로 도착을 고르고 Enter, 그만두려면 Esc`);
      return;
    }
    setTool('connect');
  };
  /** 도구를 그만두고 기본 동작(고르기·화면 이동)으로 */
  const endTool = () => {
    setConnectFrom(null);
    setFlowStart(null);
    setTool('select');
  };
  /** 도구 상자·메뉴·단축키가 함께 씁니다. 쓰고 있는 도구를 다시 고르면 그만둡니다. */
  const pickTool = (next: ToolId) => {
    setScreen('canvas');
    if (next === 'select' || next === tool) return endTool();
    if (next === 'decision') return openNode('add-decision', true);
    if (next === 'deliverable') return openNode('add-deliverable', true);
    setFlowStart(null);
    if (next === 'connect') return startConnect();
    setTool(next);
  };
  const connectReason = (from: string, to: string) => (file ? connectReasonOf(file, from, to, orderOf) : '로드맵이 없습니다.');
  const connectNodes = (from: string, to: string) => {
    setConnectFrom(null);
    setTool('select');
    if (!file) return;
    const types = allowedEdgeTypes(file, from, to, orderOf);
    const only = types.length === 1 ? types[0]! : null;
    // 종류가 하나뿐이고 라벨이 필요 없으면 바로 만듭니다. 아니면 종류·라벨을 받는 창(16.3).
    if (only && only !== 'branch') {
      void runEdit('엣지 잇기', (current) => addEdge(current, { type: only, from, to }).file);
      return;
    }
    setDialog({ kind: 'edge', draft: { id: null, from, to } });
  };
  const openConnect = () => {
    if (editReason) return onDisabled('엣지 잇기', editReason);
    const from = focusedNode() ?? singleNode?.id ?? null;
    setDialog({ kind: 'edge', draft: { id: null, ...(from && file?.nodes.some((node) => node.id === from) ? { from } : {}) } });
  };
  const rename = () => {
    if (editReason) return onDisabled('바로 고치기', editReason);
    const id = [...selection][0];
    if (!id || selection.size !== 1) return onDisabled('바로 고치기', '노드나 엣지를 하나 고르세요.');
    const node = file?.nodes.find((item) => item.id === id);
    if (node?.type === 'task') return onDisabled('바로 고치기', '작업의 제목·설명은 작업 단계 페이지에서 고칩니다. 노드 → 데이터베이스 편집기에서 열기를 쓰세요.');
    // 판단·최종 산출물 제목과 엣지 라벨은 캔버스 위에서 바로 고칩니다(15.9). 단계 설명은 창.
    if (node?.type === 'phase') return setDialog({ kind: 'node', draft: { mode: 'edit', id } });
    if (node && (node.type === 'decision' || node.type === 'deliverable')) return setInline({ id, kind: 'node', value: node.title });
    const edge = file?.edges.find((item) => item.id === id);
    if (edge) setInline({ id, kind: 'edge', value: edge.label ?? '' });
  };
  const commitInline = (edit: InlineEdit, value: string) => {
    setInline(null);
    const text = value.trim();
    if (edit.kind === 'node') {
      if (!text) return onDisabled('바로 고치기', '제목은 비울 수 없습니다.');
      if (text !== edit.value) void runEdit('제목 고치기', (current) => updateNode(current, edit.id, { title: text }));
    } else if (text !== edit.value) void runEdit('라벨 고치기', (current) => updateEdge(current, edit.id, { label: text || null }));
    // 고친 뒤 포커스를 그 노드로 돌려 놓습니다(16.6).
    requestAnimationFrame(() => (document.querySelector(`[data-node="${CSS.escape(edit.id)}"]`) as HTMLElement | null)?.focus());
  };
  const onCanvasDoubleClick = (id: string, kind: 'node' | 'edge') => {
    const node = file?.nodes.find((item) => item.id === id);
    if (kind === 'node' && (!node || node.type === 'phase' || node.type === 'task')) return activate(id);
    if (editReason) return activate(id);
    setSelection(new Set([id]));
    if (node && (node.type === 'decision' || node.type === 'deliverable')) setInline({ id, kind: 'node', value: node.title });
    const edge = file?.edges.find((item) => item.id === id);
    if (edge) setInline({ id, kind: 'edge', value: edge.label ?? '' });
  };
  const moveNodes = (moves: readonly { id: string; x: number; y: number }[]) => {
    void runEdit(moves.length > 1 ? `노드 ${moves.length}개 옮기기` : '노드 옮기기', (current) => moves.reduce((next, move) => moveNode(next, move.id, move.x, move.y), current));
  };
  const resizeBox = (id: string, width: number, height: number) => {
    void runEdit('단계 상자 크기', (current) => resizePhase(current, id, snap(width), snap(height)));
  };
  const place = (at: { x: number; y: number }, phaseId: string | null) => {
    const placing = tool;
    setTool('select');
    if (editReason) return onDisabled('더하기', editReason);
    if (placing === 'decision') {
      const phase = view?.nodes.find((node) => node.id === phaseId);
      if (!phase) return onDisabled('판단 더하기', '판단은 단계 상자 안을 눌러 더합니다.');
      // 누른 자리가 노드의 왼쪽 위가 되, 상자 안(제목줄 아래, 가장자리 20px 안쪽)에 들어오게 맞춥니다(G-1).
      const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
      const x = clamp(snap(at.x - phase.x), 20, phase.width - 220 - 20);
      const y = clamp(snap(at.y - phase.y), 60, phase.height - 80 - 20);
      setDialog({ kind: 'node', draft: { mode: 'add-decision', id: null, parent: phase.id, at: { x, y } } });
    } else if (placing === 'deliverable') {
      const deploy = view?.nodes.find((node) => node.type === 'phase' && node.phase === 'de');
      if (deploy && at.y < deploy.y + deploy.height) return onDisabled('최종 산출물 더하기', '최종 산출물은 배포 상자 아래를 눌러 더합니다(G-4).');
      setDialog({ kind: 'node', draft: { mode: 'add-deliverable', id: null, at: { x: snap(at.x), y: snap(at.y) } } });
    }
  };
  // 복사·잘라내기·붙여넣기·복제(15.7). 시스템 클립보드를 읽을 수 없으면(권한 거절) 이 편집기의 마지막 복사를 씁니다.
  const [lastClip, setLastClip] = useState<string | null>(null);
  const copy = async (cut: boolean) => {
    if (!file) return;
    const label = cut ? '잘라내기' : '복사';
    const { clip, skipped } = copySelection(file, selection, EDITOR_VERSION, bundle?.id ?? null);
    if (!clip) return onDisabled(label, '판단·최종 산출물 노드를 고르세요. 단계·작업 노드는 구조 잠금이라 복사하지 않습니다.');
    if (cut && editReason) return onDisabled(label, editReason);
    const text = JSON.stringify(clip);
    setLastClip(text);
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // 권한이 없으면 이 탭 안에서만 붙여 넣을 수 있습니다.
    }
    announce(`노드 ${clip.nodes.length}개, 엣지 ${clip.edges.length}개를 ${cut ? '잘라 냈습니다' : '복사했습니다'}${skipped.length ? `. 단계·작업 ${skipped.length}개는 건너뛰었습니다` : ''}`);
    if (skipped.length) onDisabled(label, `단계·작업 노드(${skipped.join(', ')})는 구조 잠금이라 건너뛰었습니다.`);
    if (cut) void runEdit('잘라내기', (current) => clip.nodes.reduce((next, node) => removeNode(next, node.id).file, current)).then((ok) => ok && setSelection(new Set()));
  };
  const paste = async () => {
    if (editReason) return onDisabled('붙여넣기', editReason);
    const text = await (navigator.clipboard?.readText() ?? Promise.resolve(null)).catch(() => null);
    const clip = (text ? readClip(text) : null) ?? (lastClip ? readClip(lastClip) : null);
    if (!clip) return onDisabled('붙여넣기', '클립보드에 로드맵 노드가 없습니다. 판단·최종 산출물을 고르고 Ctrl/⌘+C로 복사하세요.');
    let ids: string[] = [];
    const ok = await runEdit('붙여넣기', (current) => {
      const result = pasteClip(current, clip);
      ids = result.ids;
      return result.file;
    });
    if (ok) setSelection(new Set(ids));
  };
  const duplicate = async () => {
    if (!file) return;
    if (editReason) return onDisabled('복제', editReason);
    const { clip } = copySelection(file, selection, EDITOR_VERSION, bundle?.id ?? null);
    if (!clip) return onDisabled('복제', '판단·최종 산출물 노드를 고르세요. 단계·작업 노드는 구조 잠금이라 복제하지 않습니다.');
    let ids: string[] = [];
    const ok = await runEdit('복제', (current) => {
      const result = pasteClip(current, clip);
      ids = result.ids;
      return result.file;
    });
    if (ok) setSelection(new Set(ids));
  };
  const autoLayoutReason = editReason ?? (selection.size === 0 ? null : null);
  const autoLayout = () => {
    if (editReason) return onDisabled('자동 배치', editReason);
    const phases = [...new Set([...selection].map(phaseIdOf).filter((id): id is string => Boolean(id)))];
    if (phases.length === 0) {
      void runEdit('전체 자동 배치', (current) => {
        let next = current;
        for (const node of current.nodes) if (node.type === 'phase') next = clearLayout(next, node.id);
        for (const node of current.nodes) if (node.type === 'deliverable') next = clearLayout(next, node.id);
        return next;
      });
      return;
    }
    void runEdit('이 단계 자동 배치', (current) => phases.reduce((next, id) => clearLayout(next, id), current));
  };

  // ---------- 작업자 편집 가져오기(24.6) ----------
  const workerBlocked = editBlockReason(workspace, roadmap) ?? lockReason;
  const openWorkerEdit = (value: WorkerImport) => {
    setWorkerFileOpen(false);
    setWorker({ value, rejected: new Set(), ids: new Map() });
    setMode('compare');
    setRightTab('worker');
    showPanels({ right: true });
    announce(`작업자 편집 ${value.fileName}: 노드 ${value.nodes.length}, 연결선 ${value.edges.length}, 자리 ${value.moves.length} 제안${value.dropped.length ? `, 뺀 항목 ${value.dropped.length}` : ''}. 오른쪽 패널의 작업자 제안에서 받아들입니다.`);
  };
  const workerPanel = worker ? (
    <WorkerImportPanel
      state={worker}
      file={file}
      view={view}
      blockedReason={workerBlocked}
      onAcceptNode={(proposal, id) => void runEdit(`작업자 제안 받아들이기: ${proposal.node.title}`, (current) => acceptNode(current, proposal, id), undefined, true)}
      onAcceptEdge={(proposal, id, accepted) => void runEdit('작업자 연결선 받아들이기', (current) => acceptEdge(current, proposal, accepted, id), undefined, true)}
      onAcceptMove={(proposal) => void runEdit('작업자 자리 받아들이기', (current) => acceptMove(current, proposal), undefined, true)}
      onReject={(key) => setWorker((current) => (current ? { ...current, rejected: new Set([...current.rejected, key]) } : current))}
      onRestore={(key) => setWorker((current) => (current ? { ...current, rejected: new Set([...current.rejected].filter((k) => k !== key)) } : current))}
      onId={(key, id) => setWorker((current) => (current ? { ...current, ids: new Map(current.ids).set(key, id) } : current))}
      onPick={pick}
      onClose={() => {
        setWorker(null);
        setRightTab('props');
        announce('작업자 제안을 닫았습니다.');
      }}
    />
  ) : null;

  const toggleGrid = () => setLayout({ ...layout, gridOn: !layout.gridOn });
  const toggleMinimap = () => setLayout({ ...layout, minimapOn: !layout.minimapOn });

  const taxonomyNeed = taxonomyNode ? null : '왼쪽 "분류 체계" 탭에서 방법군이나 방법을 고르세요.';
  const commands: Command[] = [
    // 파일
    { id: 'file.home', group: '파일', label: '첫 화면으로', run: () => navigate('/') },
    { id: 'file.db', group: '파일', label: '데이터베이스 편집기로 바꾸기', run: () => navigate('/db') },
    { id: 'file.load', group: '파일', label: '라이브러리 불러오기…', run: () => navigate('/load') },
    {
      id: 'file.latest',
      group: '파일',
      label: '최신 main 확인',
      disabledReason: active ? (appState.online ? null : '인터넷이 끊겨 있습니다.') : '불러온 라이브러리가 없습니다.',
      run: () => void appStore.checkLatestMain(),
    },
    { id: 'file.openBundle', group: '파일', label: '편집 묶음 열기…', run: () => navigate('/bundle') },
    { id: 'file.export', group: '파일', label: '반영 zip 내보내기…', description: '편집 묶음 화면에서 판·CHANGELOG 한 줄·바뀐 파일을 보고 내보냅니다.', disabledReason: bundle ? null : '편집 묶음이 없습니다.', run: () => navigate('/bundle') },
    { id: 'file.archive', group: '파일', label: '작업 보관 파일 내보내기', disabledReason: appState.ready ? null : '원문 보관소를 여는 중입니다.', run: () => void appStore.exportArchive() },
    {
      id: 'file.importWorker',
      group: '파일',
      label: '작업자 편집 가져오기…',
      description: '라이브러리 사이트의 작업자 모드가 내보낸 파일(*.dsl-roadmap-edit.json)을 비교 보기에 제안으로 깔고 항목마다 받아들입니다. 반영 zip 다시 가져오기와는 다른 명령입니다.',
      disabledReason: roadmap?.file ? null : noRoadmap ?? '로드맵 초안을 읽는 중입니다.',
      run: () => setWorkerFileOpen(true),
    },
    // 편집
    { id: 'edit.undo', group: '편집', label: '되돌리기', keys: 'Mod+Z', disabledReason: past.length ? null : '되돌릴 것이 없습니다.', run: () => void undo() },
    { id: 'edit.redo', group: '편집', label: '다시 하기', keys: 'Mod+Shift+Z', disabledReason: future.length ? null : '다시 할 것이 없습니다.', run: () => void redo() },
    { id: 'edit.redoAlt', group: '편집', label: '다시 하기(Ctrl+Y)', keys: 'Ctrl+Y', disabledReason: future.length ? null : '다시 할 것이 없습니다.', run: () => void redo() },
    { id: 'edit.cut', group: '편집', label: '잘라내기', keys: 'Mod+X', keyScope: 'canvas', description: '고른 판단·최종 산출물과 그 사이 엣지를 클립보드에 담고 지웁니다.', disabledReason: editReason ?? (selection.size ? null : '판단·최종 산출물 노드를 고르세요.'), run: () => void copy(true) },
    { id: 'edit.copy', group: '편집', label: '복사', keys: 'Mod+C', keyScope: 'canvas', description: '고른 판단·최종 산출물과 그 사이 엣지를 클립보드에 담습니다. 단계·작업은 구조 잠금이라 건너뜁니다.', disabledReason: selection.size ? null : '판단·최종 산출물 노드를 고르세요.', run: () => void copy(false) },
    { id: 'edit.paste', group: '편집', label: '붙여넣기', keys: 'Mod+V', keyScope: 'canvas', description: '복사한 노드를 새 id(-2, -3…)로, 좌표가 있으면 오른쪽 아래 40px에 붙입니다.', disabledReason: editReason, run: () => void paste() },
    { id: 'edit.duplicate', group: '편집', label: '복제', keys: 'Mod+D', keyScope: 'canvas', description: '복사와 붙여넣기를 한 번에.', disabledReason: editReason ?? (selection.size ? null : '판단·최종 산출물 노드를 고르세요.'), run: () => void duplicate() },
    { id: 'edit.delete', group: '편집', label: '지우기', keys: 'Delete', keyScope: 'canvas', disabledReason: editReason ?? (selection.size ? null : '고른 것이 없습니다.'), run: deleteTargets },
    { id: 'edit.deleteAlt', group: '편집', label: '지우기(Backspace)', keys: 'Backspace', keyScope: 'canvas', disabledReason: editReason ?? (selection.size ? null : '고른 것이 없습니다.'), run: deleteTargets },
    {
      id: 'edit.selectAll',
      group: '편집',
      label: '모두 고르기',
      keys: 'Mod+A',
      keyScope: 'canvas',
      disabledReason: noRoadmap,
      run: () => setSelection(new Set(view?.nodes.map((node) => node.id) ?? [])),
    },
    { id: 'edit.deselect', group: '편집', label: '고르기 풀기', keys: 'Escape', keyScope: 'canvas', run: () => (tool !== 'select' ? endTool() : selection.size ? setSelection(new Set()) : regionElement('canvas')?.focus()) },
    { id: 'edit.rename', group: '편집', label: '바로 고치기', keys: 'F2', keyScope: 'canvas', disabledReason: editReason ?? (selection.size === 1 ? null : '노드나 엣지를 하나 고르세요.'), run: rename },
    // 보기
    { id: 'view.edit', group: '보기', label: '편집 모드', keys: 'Mod+Alt+1', checked: mode === 'edit', radio: true, run: () => setMode('edit') },
    { id: 'view.preview', group: '보기', label: '미리보기 모드', keys: 'Mod+Alt+2', checked: mode === 'preview', radio: true, run: () => setMode('preview') },
    {
      id: 'view.compare',
      group: '보기',
      label: '비교 모드',
      keys: 'Mod+Alt+3',
      checked: mode === 'compare',
      radio: true,
      description: 'main과 초안을 겹쳐 그립니다. 더한 것은 초록, 고친 것은 호박색, 옮긴 것은 파랑 테두리, 지운 노드는 main의 자리에 흐린 점선으로 보입니다.',
      disabledReason: roadmap?.file && bundle ? null : '편집 묶음을 열면 main과 초안을 견줍니다.',
      run: () => setMode('compare'),
    },
    { id: 'view.toggle', group: '보기', label: '편집과 미리보기 바꾸기', keys: 'Mod+E', run: () => setMode(mode === 'edit' ? 'preview' : 'edit') },
    { id: 'view.canvas', group: '화면', label: '캔버스 화면', checked: screen === 'canvas', radio: true, run: () => setScreen('canvas') },
    {
      id: 'view.coverage',
      group: '화면',
      label: '커버리지 화면',
      description: '작업의 슬롯마다 고를 수 있는 방법이 몇 개인지 표로 봅니다.',
      checked: screen === 'coverage',
      radio: true,
      disabledReason: taxonomy ? taxonomy.blocked : noRoadmap,
      run: () => setScreen('coverage'),
    },
    {
      id: 'view.recipe',
      group: '화면',
      label: '레시피 화면',
      description: '슬롯마다 방법을 골라 하나의 분석 절차로 묶습니다.',
      checked: screen === 'recipe',
      radio: true,
      disabledReason: taxonomy ? taxonomy.blocked : noRoadmap,
      run: () => openRecipe(null),
    },
    {
      id: 'view.vocab',
      group: '화면',
      label: '어휘 화면',
      description: '방법과 슬롯이 함께 쓰는 통제 어휘를 더하고, 고치고, 폐기합니다.',
      checked: screen === 'vocab',
      radio: true,
      disabledReason: taxonomy ? taxonomy.blocked : noRoadmap,
      run: () => setScreen('vocab'),
    },
    { id: 'view.zoomIn', group: '보기', label: '확대', keys: '=', keyScope: 'canvas', disabledReason: noRoadmap, run: () => zoomBy(1) },
    { id: 'view.zoomOut', group: '보기', label: '축소', keys: '-', keyScope: 'canvas', disabledReason: noRoadmap, run: () => zoomBy(-1) },
    { id: 'view.zoom100', group: '보기', label: '100%로', keys: 'Shift+0', keyScope: 'canvas', disabledReason: noRoadmap, run: () => zoomTo(1) },
    { id: 'view.fit', group: '보기', label: '전체 보기', keys: 'Shift+1', keyScope: 'canvas', disabledReason: noRoadmap, run: fitAll },
    { id: 'view.fitSelection', group: '보기', label: '고른 것 보기', keys: 'Shift+2', keyScope: 'canvas', disabledReason: selectedNodes.length ? null : '고른 노드가 없습니다.', run: fitSelection },
    { id: 'view.grid', group: '보기', label: '격자 보기', keys: 'G', keyScope: 'canvas', checked: layout.gridOn, run: toggleGrid },
    { id: 'view.minimap', group: '보기', label: '미니맵', keys: 'M', keyScope: 'canvas', checked: layout.minimapOn, run: toggleMinimap },
    {
      id: 'view.codes',
      group: '보기',
      label: '저장 이름 보이기',
      description: '속성 칸의 이름 옆에 파일에 적히는 이름(title, order, accepts…)을 함께 보입니다.',
      checked: layout.codes,
      run: () => setLayout({ ...layout, codes: !layout.codes }),
    },
    {
      id: 'view.themeDark',
      group: '보기',
      label: '어두운 작업 공간',
      description: '포토샵처럼 막대·패널·캔버스 바탕을 어둡게 둡니다(기본).',
      checked: theme === 'dark',
      radio: true,
      run: () => setLayout({ ...layout, theme: 'dark' }),
    },
    {
      id: 'view.themeLight',
      group: '보기',
      label: '밝은 작업 공간',
      description: '막대·패널·캔버스 바탕을 밝게 둡니다. 단계 색과 카드 모양은 같습니다.',
      checked: theme === 'light',
      radio: true,
      run: () => setLayout({ ...layout, theme: 'light' }),
    },
    {
      id: 'view.themeSystem',
      group: '보기',
      label: '시스템 설정 따르기',
      description: '운영체제의 밝은·어두운 모드를 따릅니다.',
      checked: theme === 'system',
      radio: true,
      run: () => setLayout({ ...layout, theme: 'system' }),
    },
    // 도구
    ...[DEFAULT_TOOL, ...TOOLS].map(
      (definition): Command => ({
        id: `tool.${definition.id}`,
        group: '도구',
        label: definition.id === 'select' ? definition.label : `${definition.label} 도구`,
        keys: definition.keys,
        keyScope: 'canvas',
        description: definition.description,
        checked: tool === definition.id,
        radio: true,
        disabledReason: definition.disabledReason,
        run: () => pickTool(definition.id),
      }),
    ),
    { id: 'tool.autoLayout', group: '배치', label: '자동 배치', description: '고른 노드가 있는 단계의 좌표를 지워 기본 배치로 돌립니다. 고른 것이 없으면 전체.', keys: 'Shift+L', keyScope: 'canvas', disabledReason: editReason, run: autoLayout },
    {
      id: 'layout.reset',
      group: '배치',
      label: '기본 배치로 되돌리기',
      description: '모든 노드의 좌표와 단계 상자 크기를 지웁니다.',
      disabledReason: editReason,
      run: () =>
        void runEdit('기본 배치로 되돌리기', (current) => ({
          ...current,
          nodes: current.nodes.map((node) => {
            const { x: _x, y: _y, ...rest } = node as typeof node & { width?: number; height?: number };
            if (rest.type === 'phase') {
              const { width: _w, height: _h, ...phase } = rest as typeof rest & { width?: number; height?: number };
              return phase as typeof node;
            }
            return rest as typeof node;
          }),
        })),
    },
    {
      id: 'layout.fitPhase',
      group: '배치',
      label: '단계 상자 크기 맞추기',
      description: '고른 단계 상자의 폭·높이를 지워 기본 크기로 돌립니다(높이는 자동으로 늘어남).',
      disabledReason: editReason ?? (singleNode?.type === 'phase' ? null : '단계 노드를 하나 고르세요.'),
      run: () =>
        singleNode &&
        void runEdit('단계 상자 크기 맞추기', (current) => ({
          ...current,
          nodes: current.nodes.map((node) => {
            if (node.id !== singleNode.id || node.type !== 'phase') return node;
            const { width: _w, height: _h, ...rest } = node;
            return rest;
          }),
        })),
    },
    {
      id: 'node.slots',
      group: '노드',
      label: '슬롯 보기',
      description: '고른 작업의 슬롯을 오른쪽 "슬롯" 탭에 엽니다.',
      disabledReason: singleNode?.type === 'task' ? null : '작업 노드를 하나 고르세요.',
      run: () => singleNode && openSlot(singleNode.id, null),
    },
    { id: 'node.addSlot', group: '노드', label: '슬롯 더하기…', disabledReason: slotReason ?? (singleNode?.type === 'task' ? null : '작업 노드를 하나 고르세요.'), run: () => addSlotTo(singleNode?.id ?? null) },
    { id: 'node.addDecision', group: '노드', label: '판단 더하기…', disabledReason: editReason, run: () => openNode('add-decision') },
    { id: 'node.addDeliverable', group: '노드', label: '최종 산출물 더하기…', disabledReason: editReason, run: () => openNode('add-deliverable') },
    { id: 'edge.add', group: '엣지', label: '엣지 잇기…', disabledReason: editReason, run: openConnect },
    { id: 'node.moveLeft', group: '노드', label: '왼쪽으로 20px 옮기기', keys: 'ArrowLeft', keyScope: 'canvas', disabledReason: movable ? null : '고른 노드가 없습니다.', run: () => moveSelection(-20, 0) },
    { id: 'node.moveRight', group: '노드', label: '오른쪽으로 20px 옮기기', keys: 'ArrowRight', keyScope: 'canvas', disabledReason: movable ? null : '고른 노드가 없습니다.', run: () => moveSelection(20, 0) },
    { id: 'node.moveUp', group: '노드', label: '위로 20px 옮기기', keys: 'ArrowUp', keyScope: 'canvas', disabledReason: movable ? null : '고른 노드가 없습니다.', run: () => moveSelection(0, -20) },
    { id: 'node.moveDown', group: '노드', label: '아래로 20px 옮기기', keys: 'ArrowDown', keyScope: 'canvas', disabledReason: movable ? null : '고른 노드가 없습니다.', run: () => moveSelection(0, 20) },
    { id: 'node.moveLeftFar', group: '노드', label: '왼쪽으로 100px 옮기기', keys: 'Shift+ArrowLeft', keyScope: 'canvas', disabledReason: movable ? null : '고른 노드가 없습니다.', run: () => moveSelection(-100, 0) },
    { id: 'node.moveRightFar', group: '노드', label: '오른쪽으로 100px 옮기기', keys: 'Shift+ArrowRight', keyScope: 'canvas', disabledReason: movable ? null : '고른 노드가 없습니다.', run: () => moveSelection(100, 0) },
    { id: 'node.moveUpFar', group: '노드', label: '위로 100px 옮기기', keys: 'Shift+ArrowUp', keyScope: 'canvas', disabledReason: movable ? null : '고른 노드가 없습니다.', run: () => moveSelection(0, -100) },
    { id: 'node.moveDownFar', group: '노드', label: '아래로 100px 옮기기', keys: 'Shift+ArrowDown', keyScope: 'canvas', disabledReason: movable ? null : '고른 노드가 없습니다.', run: () => moveSelection(0, 100) },
    // 노드·엣지
    {
      id: 'node.props',
      group: '노드',
      label: '노드 속성 보기',
      disabledReason: selection.size ? null : '고른 노드가 없습니다.',
      run: () => {
        setRightTab('props');
        focusRegion('right');
      },
    },
    {
      id: 'node.openInDb',
      group: '노드',
      label: '데이터베이스 편집기에서 열기',
      disabledReason: singleTaskOrPhase ? null : '짝 페이지가 있는 작업이나 단계 노드를 하나 고르세요.',
      run: () => singleTaskOrPhase && openInDb(singleTaskOrPhase.id),
    },
    {
      id: 'node.optional',
      group: '노드',
      label: '선택 작업 표시 바꾸기',
      disabledReason: editReason ?? (singleNode?.type === 'task' ? null : '작업 노드를 하나 고르세요.'),
      run: () => singleNode && void runEdit('선택 작업 표시 바꾸기', (current) => updateNode(current, singleNode.id, { optional: !singleNode.optional })),
    },
    { id: 'node.up', group: '노드', label: '작업 순서 위로', keys: 'Alt+ArrowUp', keyScope: 'canvas', disabledReason: editReason, run: () => reorder(-1) },
    { id: 'node.down', group: '노드', label: '작업 순서 아래로', keys: 'Alt+ArrowDown', keyScope: 'canvas', disabledReason: editReason, run: () => reorder(1) },
    { id: 'edge.label', group: '엣지', label: '엣지 고치기(라벨·끝점·손잡이)…', disabledReason: editReason ?? (singleEdge ? null : '엣지를 하나 고르세요.'), run: () => singleEdge && setDialog({ kind: 'edge', draft: { id: singleEdge.id } }) },
    { id: 'edge.reverse', group: '엣지', label: '방향 바꾸기', disabledReason: editReason ?? (singleEdge ? null : '엣지를 하나 고르세요.'), run: () => singleEdge && void runEdit('엣지 방향 바꾸기', (current) => reverseEdge(current, singleEdge.id)) },
    {
      id: 'edge.shapeEdit',
      group: '엣지',
      label: '화살표 모양 고치기',
      description: '고른 화살표의 방향, 붙는 자리, 꺾이는 자리와 길이, 글자 자리를 속성 패널에서 고칩니다. 캔버스에서는 선 위의 점·막대·글자를 끕니다.',
      disabledReason: editReason ?? (singleEdge ? null : '엣지를 하나 고르세요.'),
      run: () => {
        setRightTab('props');
        showPanels({ right: true });
        window.setTimeout(() => document.querySelector<HTMLElement>('.ps-edge-shape button[aria-pressed="true"]')?.focus(), 0);
      },
    },
    {
      id: 'edge.shape',
      group: '엣지',
      label: '화살표를 자동 모양으로',
      disabledReason: editReason ?? (!singleEdge ? '엣지를 하나 고르세요.' : hasEdgeShape(shapeOf(file?.edges.find((edge) => edge.id === singleEdge.id) ?? {})) ? null : '고친 모양이 없습니다. 이미 자동으로 그립니다.'),
      run: () => singleEdge && void runEdit('화살표를 자동 모양으로', (current) => setEdgeShape(current, singleEdge.id, {})),
    },
    { id: 'edge.source', group: '엣지', label: '출발 노드로', disabledReason: singleEdge ? null : '엣지를 하나 고르세요.', run: () => singleEdge && pick(singleEdge.from) },
    { id: 'edge.target', group: '엣지', label: '도착 노드로', disabledReason: singleEdge ? null : '엣지를 하나 고르세요.', run: () => singleEdge && pick(singleEdge.to) },
    // 검사
    {
      id: 'check.problems',
      group: '검사',
      label: '문제 목록 보기',
      run: () => focusRegion('bottom'),
    },
    // 분류 체계(15.11). 나무 안의 키(화살표, Alt+↑·↓, Ctrl+X·V, F2, Enter)는 단축키 안내에 적습니다.
    {
      id: 'taxonomy.open',
      group: '분류 체계',
      label: '분류 체계 보기',
      description: '방법군과 방법의 나무를 왼쪽 패널에 엽니다.',
      run: () => {
        setLeftTab('taxonomy');
        focusRegion('left');
      },
    },
    { id: 'taxonomy.addFamily', group: '분류 체계', label: '방법군 더하기…', disabledReason: taxonomyReason, run: () => addTaxonomy('family') },
    { id: 'taxonomy.addMethod', group: '분류 체계', label: '방법 더하기…', disabledReason: taxonomyReason ?? (taxonomy?.taxonomy.roots.length ? null : '방법을 넣을 방법군을 먼저 만드세요.'), run: () => addTaxonomy('method') },
    { id: 'taxonomy.openBody', group: '분류 체계', label: '데이터베이스 편집기에서 본문 열기', disabledReason: taxonomyNeed, run: openTaxonomyBody },
    { id: 'taxonomy.up', group: '분류 체계', label: '위로(분류 체계)', disabledReason: taxonomyReason ?? taxonomyNeed, run: () => stepTaxonomy(-1) },
    { id: 'taxonomy.down', group: '분류 체계', label: '아래로(분류 체계)', disabledReason: taxonomyReason ?? taxonomyNeed, run: () => stepTaxonomy(1) },
    { id: 'taxonomy.move', group: '분류 체계', label: '다른 방법군으로 옮기기…', disabledReason: taxonomyReason ?? taxonomyNeed, run: moveTaxonomyDialog },
    { id: 'taxonomy.rename', group: '분류 체계', label: '새로 만든 것의 id 바꾸기…', disabledReason: taxonomyReason ?? taxonomyNeed, run: renameTaxonomy },
    { id: 'taxonomy.delete', group: '분류 체계', label: '방법·방법군 지우기…', disabledReason: taxonomyReason ?? taxonomyNeed, run: deleteTaxonomy },
    { id: 'check.next', group: '검사', label: '다음 문제로', keys: 'F8', disabledReason: problems.some((problem) => problem.target) ? null : '가리킬 문제가 없습니다.', run: nextProblem },
    // 창
    { id: 'window.toolbox', group: '창', label: '도구 이름 보이기', checked: layout.expanded, run: () => setLayout({ ...layout, expanded: !layout.expanded }) },
    { id: 'window.left', group: '창', label: '왼쪽 패널 보이기', checked: shown.left, run: () => togglePanel('left') },
    { id: 'window.right', group: '창', label: '오른쪽 패널 보이기', checked: shown.right, run: () => togglePanel('right') },
    { id: 'window.bottom', group: '창', label: '아래 패널 보이기', checked: shown.bottom, run: () => togglePanel('bottom') },
    { id: 'window.reset', group: '창', label: '작업 공간 처음 모양으로', run: () => setLayout({ ...DEFAULT_LAYOUT, theme }) },
    { id: 'focus.canvas', group: '포커스', label: '캔버스로', keys: 'Alt+0', run: () => focusRegion('canvas') },
    { id: 'focus.left', group: '포커스', label: '왼쪽 패널로', keys: 'Alt+1', run: () => focusRegion('left') },
    { id: 'focus.right', group: '포커스', label: '오른쪽 패널로', keys: 'Alt+2', run: () => focusRegion('right') },
    { id: 'focus.bottom', group: '포커스', label: '아래 패널로', keys: 'Alt+3', run: () => focusRegion('bottom') },
    { id: 'focus.toolbox', group: '포커스', label: '도구 상자로', keys: 'Alt+4', disabledReason: screen === 'canvas' ? null : '도구 상자는 캔버스 화면에 있습니다.', run: () => focusRegion('toolbox') },
    { id: 'focus.topbar', group: '포커스', label: '옵션 막대로', keys: 'Alt+5', run: () => focusRegion('topbar') },
    // 도움말
    { id: 'help.panel', group: '도움말', label: '도구 도움말', keys: 'Alt+6', run: () => focusRegion('help') },
    { id: 'help.editing', group: '도움말', label: '로드맵 고치기 도움말', description: '편집 묶음, 도구와 키, 끌지 않는 길, 보기 모드, 반영을 한 글로 봅니다.', run: () => setHelp({ topic: 'editing', anchor: null }) },
    { id: 'help.rules', group: '도움말', label: '검사 규칙 설명', description: '규칙 번호(N·E·G·H·S·M·K·Q)마다 뜻과 고치는 법.', run: () => setHelp({ topic: 'rules', anchor: null }) },
    { id: 'help.methods', group: '도움말', label: '방법과 분류 체계 도움말', description: '방법군·방법 만들기, 속성 폼, 공개 기준, 데이터베이스 편집기와 나눠 고치기.', run: () => setHelp({ topic: 'methods', anchor: null }) },
    { id: 'help.slots', group: '도움말', label: '슬롯, 커버리지, 어휘 도움말', description: '작업에 슬롯 두기, 방법이 모자란 곳 보기, 통제 어휘 고치기.', run: () => setHelp({ topic: 'slots', anchor: null }) },
    { id: 'help.recipes', group: '도움말', label: '레시피 도움말', description: '방법을 골라 레시피 만들기, 견줄 조합, 시퀀스 파일 가져오기.', run: () => setHelp({ topic: 'recipes', anchor: null }) },
    { id: 'help.shortcuts', group: '도움말', label: '단축키 안내', keys: 'Mod+Shift+/', run: () => setShortcutsOpen(true) },
    { id: 'help.shortcutsCanvas', group: '도움말', label: '단축키 안내(캔버스)', keys: '?', keyScope: 'canvas', run: () => setShortcutsOpen(true) },
    { id: 'help.palette', group: '도움말', label: '명령 팔레트', keys: 'Mod+P', run: () => setPaletteOpen(true) },
    { id: 'help.about', group: '도움말', label: '편집기 정보', run: () => navigate('/about') },
  ];
  const commandMap = new Map(commands.map((command) => [command.id, command]));

  const menus: MenuDef[] = [
    {
      id: 'file',
      label: '파일',
      entries: [cmd('file.home'), cmd('file.db'), SEPARATOR, cmd('file.load'), cmd('file.latest'), SEPARATOR, cmd('file.openBundle'), cmd('file.export'), cmd('file.archive'), SEPARATOR, cmd('file.importWorker')],
    },
    {
      id: 'edit',
      label: '편집',
      entries: [cmd('edit.undo'), cmd('edit.redo'), SEPARATOR, cmd('edit.cut'), cmd('edit.copy'), cmd('edit.paste'), cmd('edit.duplicate'), cmd('edit.delete'), SEPARATOR, cmd('edit.selectAll'), cmd('edit.deselect'), cmd('edit.rename')],
    },
    {
      id: 'view',
      label: '보기',
      entries: [
        cmd('view.edit'),
        cmd('view.preview'),
        cmd('view.compare'),
        cmd('view.toggle'),
        SEPARATOR,
        menuLabel('화면'),
        cmd('view.canvas'),
        cmd('view.coverage'),
        cmd('view.vocab'),
        cmd('view.recipe'),
        SEPARATOR,
        cmd('view.zoomIn'),
        cmd('view.zoomOut'),
        cmd('view.zoom100'),
        cmd('view.fit'),
        cmd('view.fitSelection'),
        SEPARATOR,
        cmd('view.grid'),
        cmd('view.minimap'),
        cmd('view.codes'),
        SEPARATOR,
        menuLabel('작업 공간 색'),
        cmd('view.themeDark'),
        cmd('view.themeLight'),
        cmd('view.themeSystem'),
      ],
    },
    {
      id: 'tools',
      label: '도구',
      entries: [cmd('tool.select'), cmd('tool.flow'), SEPARATOR, menuLabel('더하기·잇기'), cmd('tool.decision'), cmd('tool.deliverable'), cmd('tool.connect')],
    },
    {
      id: 'node',
      label: '노드',
      entries: [cmd('node.props'), cmd('node.openInDb'), SEPARATOR, cmd('node.slots'), cmd('node.addSlot'), SEPARATOR, cmd('node.addDecision'), cmd('node.addDeliverable'), SEPARATOR, cmd('node.optional'), cmd('node.up'), cmd('node.down'), SEPARATOR, menuLabel('옮기기(화살표 20px, Shift 100px)'), cmd('node.moveUp'), cmd('node.moveDown'), cmd('node.moveLeft'), cmd('node.moveRight')],
    },
    { id: 'edge', label: '엣지', entries: [cmd('edge.add'), SEPARATOR, cmd('edge.source'), cmd('edge.target'), SEPARATOR, cmd('edge.label'), cmd('edge.reverse'), SEPARATOR, cmd('edge.shapeEdit'), cmd('edge.shape')] },
    { id: 'layout', label: '배치', entries: [cmd('tool.autoLayout'), cmd('layout.reset'), cmd('layout.fitPhase')] },
    {
      id: 'taxonomy',
      label: '분류 체계',
      entries: [cmd('taxonomy.open'), SEPARATOR, cmd('taxonomy.addFamily'), cmd('taxonomy.addMethod'), SEPARATOR, cmd('taxonomy.openBody'), SEPARATOR, cmd('taxonomy.up'), cmd('taxonomy.down'), cmd('taxonomy.move'), cmd('taxonomy.rename'), cmd('taxonomy.delete')],
    },
    { id: 'check', label: '검사', entries: [cmd('check.problems'), cmd('check.next')] },
    {
      id: 'window',
      label: '창',
      entries: [
        cmd('window.toolbox'),
        cmd('window.left'),
        cmd('window.right'),
        cmd('window.bottom'),
        cmd('window.reset'),
        SEPARATOR,
        menuLabel('포커스 옮기기'),
        cmd('focus.canvas'),
        cmd('focus.left'),
        cmd('focus.right'),
        cmd('focus.bottom'),
        cmd('focus.toolbox'),
        cmd('focus.topbar'),
      ],
    },
    { id: 'help', label: '도움말', entries: [cmd('help.panel'), cmd('help.editing'), cmd('help.methods'), cmd('help.slots'), cmd('help.recipes'), cmd('help.rules'), cmd('help.shortcuts'), cmd('help.palette'), SEPARATOR, cmd('help.about')] },
  ];

  // 단축키: 명령 목록에서 찾습니다. 한 글자 키는 캔버스·도구 상자에 포커스가 있을 때만 동작합니다(WCAG 2.1.4).
  const commandsRef = useRef(commands);
  const dialogsOpen = paletteOpen || shortcutsOpen || dialog !== null || taxonomyDialog !== null || slotDialog !== null || help !== null;
  useEffect(() => {
    commandsRef.current = commands;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || dialogsOpen) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const inCanvasScope = Boolean(target?.closest('[data-region="canvas"]:not([data-screen]), [data-region="toolbox"]'));
      if (event.code === 'Space' && target?.matches('[data-region="canvas"]:not([data-screen])')) {
        event.preventDefault();
        setSpaceHeld(true);
        return;
      }
      const typing = isTypingTarget(event.target);
      for (const command of commandsRef.current) {
        if (!command.keys) continue;
        if (command.keyScope === 'canvas' && !inCanvasScope) continue;
        if (typing && !command.keys.startsWith('Mod+')) continue;
        if (!matchesKeys(event, command.keys)) continue;
        // Esc는 열린 메뉴·창이 먼저 씁니다.
        if (command.keys === 'Escape' && target instanceof HTMLElement && target.closest('[role="menu"]')) return;
        event.preventDefault();
        if (isEnabled(command)) command.run();
        else onDisabled(command.label, command.disabledReason ?? '');
        return;
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [dialogsOpen, onDisabled]);

  const empty = (() => {
    if (!appState.ready) return <p>원문 보관소를 여는 중…</p>;
    if (!active)
      return (
        <div className="ps-empty-card">
          <p className="font-semibold">아직 불러온 라이브러리가 없습니다.</p>
          <p>라이브러리를 불러오면 CRISP-DM 로드맵이 이 캔버스에 그려집니다. 도구와 메뉴는 지금도 둘러볼 수 있습니다.</p>
          <a className="ps-button mt-2" href={href('/load')}>
            라이브러리 불러오기
          </a>
        </div>
      );
    if (data.status === 'loading') return <p>로드맵을 읽는 중…</p>;
    if (data.status === 'error') return <p className="ps-error-text">로드맵 자료를 만들지 못했습니다: {data.message}</p>;
    if (data.status === 'ready' && data.data.roadmapError)
      return (
        <div className="ps-empty-card">
          <p className="font-semibold">로드맵을 그릴 수 없습니다.</p>
          <p>{data.data.roadmapError}</p>
        </div>
      );
    return null;
  })();

  const base = active ? `${active.ref ?? 'zip'}@${shortSha(active.commit)}` : null;

  return (
    <div className={`ps-root${light ? ' ps-light' : ''}${layout.codes ? ' show-codes' : ''}${spaceHeld ? ' is-panning' : ''}`} data-testid="roadmap-editor" data-theme={light ? 'light' : 'dark'}>
      <h1 id="main-heading" tabIndex={-1} className="sr-only">
        로드맵 편집기
      </h1>
      <div className="ps-titlebar">
        <a href={href('/')} className="ps-logo" title="첫 화면으로">
          <House className="size-4" aria-hidden="true" />
          <span>첫 화면</span>
        </a>
        <Menubar label="로드맵 편집기 메뉴" menus={menus} commands={commandMap} />
        <div className="ml-auto flex items-center gap-1 pr-2">
          <PanelToggles shown={shown} onToggle={togglePanel} />
          <a className="ps-switch" href={href('/db')}>
            <Database className="size-3.5" aria-hidden="true" /> 데이터베이스 편집기
          </a>
        </div>
      </div>
      <OptionsBar
        tool={toolDef}
        onToolDone={endTool}
        flowDirection={flowDirection}
        onFlowDirection={setFlowDirection}
        flowActive={Boolean(flowStart)}
        onClearFlow={() => setFlowStart(null)}
        mode={mode}
        commands={commandMap}
        changed={workspace?.bundle ? workspace.drafts.length + workspace.assets.length + changelogToo : null}
        loaded={Boolean(view)}
        screen={screen}
        screens={extended}
        problemCount={problems.length}
        problemLevel={problems.some((item) => item.level === 'error') ? 'error' : problems.some((item) => item.level === 'warning') ? 'warning' : problems.length ? 'notice' : null}
        problemsOpen={shown.bottom}
        onProblems={() => togglePanel('bottom')}
        onDisabled={onDisabled}
      />
      <div className="ps-body">
        {screen === 'canvas' ? <Toolbox
          tool={tool}
          onTool={pickTool}
          expanded={layout.expanded}
          onExpanded={(expanded) => setLayout({ ...layout, expanded })}
          onDisabled={onDisabled}
          onShortcuts={() => setShortcutsOpen(true)}
          autoLayoutReason={autoLayoutReason}
          onAutoLayout={autoLayout}
        /> : null}
        {shown.left ? (
          <section aria-label="왼쪽 패널" className="ps-panel ps-panel-left" data-region="left">
            <LeftPanel view={view} selection={selection} onPick={pick} tab={leftTab} onTab={setLeftTab} taxonomy={taxonomyPanel} onClose={() => togglePanel('left')} />
          </section>
        ) : null}
        <main className="ps-center" aria-label="캔버스">
          {lock.state === 'other' && bundle ? (
            <p className="ps-readonly-band" role="status" data-testid="roadmap-locked">
              다른 탭에서 이 편집 묶음의 로드맵을 고치고 있어 이 탭은 읽기 전용입니다.
              <button type="button" className="ps-button" onClick={lock.takeOver} data-testid="roadmap-take-over">
                여기서 편집
              </button>
            </p>
          ) : null}
          {screen !== 'canvas' && taxonomy ? (
            <div className="ps-screen" data-region="canvas" data-screen={screen} tabIndex={-1}>
              {screen === 'coverage' && file && roadmap?.catalog ? (
                <CoverageView
                  rows={coverageRows(file, roadmap.catalog, taxonomy.taxonomy, orderOf)}
                  taxonomy={taxonomy.taxonomy}
                  vocab={taxonomy.vocab}
                  titleOf={titleOf}
                  selected={singleNode?.id ?? null}
                  editReason={slotReason}
                  onOpen={openSlot}
                  onAdd={(task) => {
                    openSlot(task, null);
                    addSlotTo(task);
                  }}
                />
              ) : screen === 'recipe' && file && taxonomy.vocab ? (
                recipeEntry && openedRecipe ? (
                  <RecipeComposer
                    key={recipeEntry.path}
                    recipe={openedRecipe}
                    file={file}
                    tasks={recipeTaskList}
                    methods={recipeMethods}
                    data={taxonomy}
                    problems={problemsOf(problems, recipeEntry.path)}
                    guides={workspace ? workspace.overlay.kb.pages.filter((page) => page.type === 'guide').map((page) => ({ id: page.id, title: page.title })) : []}
                    titleOf={titleOf}
                    familyTitle={(id) => taxonomy.taxonomy.byId.get(id)?.title ?? id}
                    editReason={taxonomyReason}
                    onSave={saveOpenRecipe}
                    onBack={() => openRecipe(null)}
                    onCreate={askRecipe}
                    onDelete={() => askDeleteRecipe(recipeEntry)}
                    onDisabled={onDisabled}
                  />
                ) : (
                  <RecipeList
                    recipes={taxonomy.recipes}
                    unreadable={recipeEntry && recipeRead && 'problem' in recipeRead ? recipeRead.problem : null}
                    problems={problems}
                    vocab={taxonomy.vocab}
                    tasks={recipeTaskList}
                    methods={recipeMethods}
                    titleOf={titleOf}
                    editReason={taxonomyReason}
                    onOpen={openRecipe}
                    onCreate={askRecipe}
                    onDelete={askDeleteRecipe}
                  />
                )
              ) : screen === 'vocab' && taxonomy.vocab && uses ? (
                <VocabView
                  vocab={taxonomy.vocab}
                  base={taxonomy.baseVocab}
                  uses={uses}
                  pageIds={workspace ? workspace.overlay.kb.pages.filter((page) => page.root === 'content/kb').map((page) => page.id) : []}
                  group={vocabGroup}
                  onGroup={(group) => {
                    setVocabGroup(group);
                    setMarkedTerm(null);
                  }}
                  marked={markedTerm}
                  editReason={taxonomyReason}
                  onEdit={(label, change) => void runTaxonomy(label, () => saveVocab(workspace!, change, label))}
                  onOpenUse={(item) => {
                    const [task = '', slot = ''] = item.id.split('.');
                    if (item.kind === 'slot') openSlot(task, slot);
                    else if (item.kind === 'recipe') openRecipe(taxonomy.recipes.find((entry) => (entry.data as { id?: unknown } | null)?.id === item.id || entry.path === recipePath(item.id))?.path ?? null);
                    else pick(item.id);
                  }}
                />
              ) : (
                <p className="ps-empty p-4">이 화면의 자료를 읽지 못했습니다. 문제 목록을 보세요.</p>
              )}
            </div>
          ) : (
            <FlowCanvas
              siteView={siteView}
              view={view}
              empty={empty}
              tool={tool}
              panning={spaceHeld}
              mode={mode}
              editable={!editReason}
              viewport={viewport}
              onViewport={setViewport}
              onResize={setSize}
              selection={selection}
              onSelectionChange={(next) => {
                setSelection(next);
                // 화살표를 누르면 모양을 바로 고칠 수 있게 속성 탭을 보입니다(도움말 탭을 보고 있었어도).
                const only = next.size === 1 ? [...next][0] : undefined;
                if (mode === 'edit' && only && view?.edges.some((edge) => edge.id === only)) setRightTab('props');
              }}
              onActivate={activate}
              onDoubleClick={onCanvasDoubleClick}
              flow={flow}
              onFlow={setFlowStart}
              showGrid={layout.gridOn}
              onGrid={toggleGrid}
              showMinimap={layout.minimapOn}
              onMinimap={toggleMinimap}
              problemsByTarget={problemCounts}
              errorTargets={errorTargets}
              arrowsMoveSelection={movable}
              onZoomStep={zoomBy}
              onZoomReset={() => zoomTo(1)}
              onFit={fitAll}
              onMoveNodes={moveNodes}
              onResizePhase={resizeBox}
              connectReason={connectReason}
              onConnectNodes={connectNodes}
              onPlace={place}
              connectFrom={connectFrom}
              onConnectStart={(id) => {
                setConnectFrom(id);
                announce(`엣지 잇기: 출발 ${titleOf(id)}. 도착 노드를 누르세요.`);
              }}
              onConnectCancel={() => {
                setConnectFrom(null);
                setTool('select');
              }}
              inline={inline}
              onInlineCommit={commitInline}
              onInlineCancel={() => setInline(null)}
              compare={mode === 'compare' ? compare : null}
              shapeOfEdge={(id) => shapeOf(file?.edges.find((edge) => edge.id === id) ?? {})}
              onEdgeShape={(id, shape) => runEdit('화살표 모양 고치기', (current) => setEdgeShape(current, id, shape))}
              shapePreview={shapePreview}
              onRejected={(reason) => onDisabled('캔버스', reason)}
            />
          )}
          {shown.bottom ? (
            <section aria-label="아래 패널" className="ps-panel ps-panel-bottom" data-region="bottom">
              <BottomPanel nameOf={(id) => view?.nodes.find((node) => node.id === id)?.title ?? taxonomy?.taxonomy.byId.get(id)?.title ?? taxonomy?.recipes.find((entry) => entry.path === id)?.name ?? null} problems={problems} loaded={Boolean(view)} onClose={() => togglePanel('bottom')} onPick={openProblem} onCoverage={extended ? () => setScreen('coverage') : undefined} onRuleHelp={(rule) => setHelp({ topic: 'rules', anchor: `help-rules-${rule.toLowerCase()}` })} />
            </section>
          ) : null}
        </main>
        {shown.right ? (
          <section aria-label="오른쪽 패널" className="ps-panel ps-panel-right" data-region="right">
            <RightPanel
              editor={
                file && view && mode === 'edit' && !editReason && selection.size > 0 ? (
                  <PropsEditor
                    file={file}
                    view={view}
                    siteView={siteView}
                    selection={selection}
                    onEdit={(label, op, group) => void runEdit(label, op, group).finally(() => setShapePreview(null))}
                    onShapePreview={(id, shape) => setShapePreview({ id, shape })}
                    onDelete={deleteTargets}
                    allowed={(from, to) => allowedEdgeTypes(file, from, to, orderOf)}
                    onReorder={(id, direction) => reorderNode(id, direction)}
                    orderOf={orderOf}
                  />
                ) : null
              }
              readOnlyReason={editReason}
              taxonomyForm={taxonomyForm}
              slotPanel={
                file && singleNode?.type === 'task' ? (
                  <SlotPanel
                    key={singleNode.id}
                    file={file}
                    task={singleNode.id}
                    data={taxonomy}
                    catalog={roadmap?.catalog ?? null}
                    open={slotId}
                    onOpen={setSlotId}
                    editReason={slotReason}
                    onEdit={runEdit}
                    onAdd={() => addSlotTo(singleNode.id)}
                    onDelete={(slot) => deleteSlot(singleNode.id, slot)}
                    onDisabled={onDisabled}
                  />
                ) : null
              }
              recipePanel={
                recipeEntry && openedRecipe && taxonomy?.vocab ? (
                  <RecipePanel key={recipeEntry.path} recipe={openedRecipe} tasks={recipeTaskList} methods={recipeMethods} data={taxonomy} problems={problemsOf(problems, recipeEntry.path)} titleOf={titleOf} editReason={taxonomyReason} onSave={saveOpenRecipe} />
                ) : null
              }
              extraTabs={workerPanel ? [{ id: 'worker', label: '작업자 제안', content: workerPanel }] : []}
              view={view}
              selection={selection}
              problems={problems}
              tool={toolDef}
              tab={rightTab}
              onTab={setRightTab}
              onPick={pick}
              onOpenInDb={openInDb}
              onShortcuts={() => setShortcutsOpen(true)}
              onPalette={() => setPaletteOpen(true)}
              onClose={() => togglePanel('right')}
            />
          </section>
        ) : null}
      </div>
      <footer className="ps-statusbar" aria-label="상태 표시줄">
        <a className="ps-status-link" href={href('/bundle')} title="편집 묶음 화면으로" data-testid="roadmap-bundle-status">
          {bundle ? `묶음: ${bundle.name}` : '편집 묶음 없음(읽기 전용)'}
        </a>
        <span data-testid="roadmap-version-status">
          {roadmap ? (planned !== null && planned !== roadmap.base.version ? `v${roadmap.base.version} → v${planned} 예정` : `v${roadmap.base.version}`) : '판 없음'}
        </span>
        {selection.size > 1 ? <span>{selectionText} 고름</span> : null}
        <span className="ml-auto" />
        {appState.online ? null : <span>인터넷 끊김(고치기와 저장은 됩니다)</span>}
        <a className="ps-status-link" href={href('/archive')} title={saveStatus.detail} data-testid="roadmap-save-status">
          <span aria-hidden="true">{saveStatus.icon} </span>저장: {saveStatus.label}
          {saveStatus.reminder.due && saveStatus.label !== '작업 보관 파일을 내보낼 때' ? ' · ▲ 작업 보관 파일을 내보낼 때' : ''}
        </a>
        <a className="ps-status-link" href={href('/source')} title="불러온 라이브러리의 기준 커밋">
          기준 {base ?? '없음'}
        </a>
      </footer>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {workerFileOpen && roadmap?.file ? (
        <WorkerFileDialog file={roadmap.file} orderOf={orderOf} current={worker?.value.fileName ?? null} onConfirm={openWorkerEdit} onCancel={() => setWorkerFileOpen(false)} />
      ) : null}
      <HelpDialog
        editor="roadmap"
        open={help !== null}
        topic={help?.topic ?? 'editing'}
        anchor={help?.anchor ?? null}
        onTopic={(topic) => setHelp({ topic, anchor: null })}
        onClose={() => setHelp(null)}
      />
      {dialog?.kind === 'node' && file ? (
        <NodeDialog
          file={file}
          draft={dialog.draft}
          onCancel={() => setDialog(null)}
          onConfirm={(values) => {
            const draft = dialog.draft;
            setDialog(null);
            if (draft.mode === 'add-decision') {
              void runEdit('판단 더하기', (current) => addDecision(current, { parent: values.parent, title: values.title, description: values.description, id: values.id, ...(draft.at && values.parent === draft.parent ? draft.at : {}) }).file).then((ok) => ok && setSelection(new Set([values.id])));
            } else if (draft.mode === 'add-deliverable') {
              void runEdit('최종 산출물 더하기', (current) => addDeliverable(current, { title: values.title, description: values.description, id: values.id, ...(draft.at ?? {}) }).file).then((ok) => ok && setSelection(new Set([values.id])));
            } else {
              const node = file.nodes.find((item) => item.id === draft.id);
              void runEdit('노드 고치기', (current) =>
                updateNode(current, draft.id!, node?.type === 'phase' ? { description: values.description || null } : { title: values.title, description: values.description, ...(node?.type === 'decision' ? { parent: values.parent } : {}) }),
              );
            }
          }}
        />
      ) : null}
      {dialog?.kind === 'edge' && file ? (
        <EdgeDialog
          file={file}
          draft={dialog.draft}
          allowed={(from, to) => allowedEdgeTypes(file, from, to, orderOf)}
          titleOf={titleOf}
          onCancel={() => setDialog(null)}
          onConfirm={(values) => {
            const draft = dialog.draft;
            setDialog(null);
            if (draft.id === null) {
              void runEdit('엣지 잇기', (current) => {
                const added = addEdge(current, { type: values.type, from: values.from, to: values.to, label: values.label || undefined, id: values.id }).file;
                return values.fromSide || values.toSide ? updateEdge(added, values.id, { fromSide: values.fromSide, toSide: values.toSide }) : added;
              }).then((ok) => ok && setSelection(new Set([values.id])));
            } else {
              void runEdit('엣지 고치기', (current) =>
                updateEdge(current, draft.id!, { type: values.type, from: values.from, to: values.to, label: values.label || null, fromSide: values.fromSide, toSide: values.toSide }),
              );
            }
          }}
        />
      ) : null}
      {dialog?.kind === 'reorder' && file ? (
        <ReorderDialog
          file={file}
          ordered={dialog.ordered}
          titleOf={titleOf}
          onCancel={() => setDialog(null)}
          onConfirm={(rewire) => {
            const { phaseId, ordered } = dialog;
            setDialog(null);
            const before = snapshot({ [phaseId]: tasksOf(file, phaseId, orderOf) });
            void reorderRoadmap(workspace, roadmap, phaseId, ordered, rewire).then((ok) => {
              if (ok) record('작업 순서 바꾸기', before, { text: roadmap?.text ?? '', orders: { [phaseId]: ordered } });
            });
          }}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <DeleteDialog
          items={dialog.items}
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            const ids = dialog.ids;
            setDialog(null);
            void runEdit('지우기', (current) => ids.reduce((next, id) => (next.nodes.some((node) => node.id === id) ? removeNode(next, id).file : removeEdge(next, id)), current)).then((ok) => ok && setSelection(new Set()));
          }}
        />
      ) : null}
      {slotDialog?.kind === 'new' && file && taxonomy?.vocab ? (
        <NewSlotDialog
          file={file}
          task={slotDialog.task}
          taskTitle={titleOf(slotDialog.task)}
          taxonomy={taxonomy.taxonomy}
          vocab={taxonomy.vocab}
          onCancel={() => setSlotDialog(null)}
          onConfirm={(slot) => {
            const { task } = slotDialog;
            setSlotDialog(null);
            void runEdit(`슬롯 더하기: ${slot.title}`, (current) => addSlot(current, task, slot)).then((ok) => ok && openSlot(task, slot.id));
          }}
        />
      ) : null}
      {slotDialog?.kind === 'delete' ? (
        <DeleteDialog
          items={[`작업 "${titleOf(slotDialog.task)}"의 슬롯 "${slotDialog.slot.title}"(${slotDialog.slot.id})을 지웁니다.`, '방법과 방법군은 그대로 남습니다. 되돌리기(Ctrl/⌘+Z)로 되살릴 수 있습니다.']}
          onCancel={() => setSlotDialog(null)}
          onConfirm={() => {
            const { task, slot } = slotDialog;
            setSlotDialog(null);
            void runEdit(`슬롯 지우기: ${slot.title}`, (current) => removeSlot(current, task, slot.id));
          }}
        />
      ) : null}
      {recipeDialog && taxonomy ? <RecipeDialog kind={recipeDialog} taken={taxonomy.recipes.map((entry) => entry.path.slice(entry.path.lastIndexOf('/') + 1, -'.json'.length))} onConfirm={createRecipe} onCancel={() => setRecipeDialog(null)} /> : null}
      {recipeDelete ? (
        <DeleteDialog
          items={[`레시피 "${recipeDelete.name}"을(를) 지웁니다.`, '방법과 슬롯은 그대로 남습니다. 되돌리기(Ctrl/⌘+Z)로 되살릴 수 있습니다.']}
          onCancel={() => setRecipeDelete(null)}
          onConfirm={() => {
            const entry = recipeDelete;
            setRecipeDelete(null);
            void runTaxonomy(`레시피 지우기: ${entry.name}`, () => saveRecipe(workspace!, entry.path, () => null, '레시피 지우기')).then((ok) => ok && openRecipe(null));
          }}
        />
      ) : null}
      {taxonomyDialog?.kind === 'new' && taxonomy?.vocab && workspace ? (
        <NewNodeDialog
          kind={taxonomyDialog.what}
          parent={taxonomyDialog.parent}
          taxonomy={taxonomy.taxonomy}
          kb={workspace.overlay.kb}
          roadmap={file}
          vocab={taxonomy.vocab}
          onCancel={() => setTaxonomyDialog(null)}
          onConfirm={(input) => {
            const { what } = taxonomyDialog;
            setTaxonomyDialog(null);
            void runTaxonomy(`${what === 'family' ? '방법군' : '방법'} 더하기: ${input.title}`, () => (what === 'family' ? createFamily : createMethod)(workspace, taxonomy.taxonomy, input));
          }}
        />
      ) : null}
      {taxonomyDialog?.kind === 'move' && taxonomy ? (
        <MoveNodeDialog
          node={taxonomyDialog.node}
          taxonomy={taxonomy.taxonomy}
          roadmap={file}
          onCancel={() => setTaxonomyDialog(null)}
          onConfirm={(parent) => {
            setTaxonomyDialog(null);
            moveTaxonomy(taxonomyDialog.node, parent);
          }}
        />
      ) : null}
      {taxonomyDialog?.kind === 'rename' && taxonomy && workspace ? (
        <RenameNodeDialog
          node={taxonomyDialog.node}
          taxonomy={taxonomy.taxonomy}
          kb={workspace.overlay.kb}
          onCancel={() => setTaxonomyDialog(null)}
          onConfirm={(id) => {
            const { node } = taxonomyDialog;
            setTaxonomyDialog(null);
            void runTaxonomy(`${node.title}의 id 바꾸기`, () => relocateNode(workspace, taxonomy.taxonomy, node, { parent: node.parent, id }));
          }}
        />
      ) : null}
      {taxonomyDialog?.kind === 'delete' && taxonomy && workspace ? (
        <DeleteDialog
          items={[`${taxonomyDialog.node.kind === 'family' ? '방법군' : '방법'} "${taxonomyDialog.node.title}"(${taxonomyDialog.node.id})의 파일과 이미지를 지웁니다.`, '되돌리기(Ctrl/⌘+Z)로 되살릴 수 있습니다.']}
          onCancel={() => setTaxonomyDialog(null)}
          onConfirm={() => {
            const { node } = taxonomyDialog;
            setTaxonomyDialog(null);
            void runTaxonomy(`${node.title} 지우기`, () => deleteNode(workspace, taxonomy.taxonomy, node));
          }}
        />
      ) : null}
      <CommandPalette
        open={paletteOpen}
        theme={light ? 'light' : 'dark'}
        title="명령 팔레트"
        placeholder="명령 이름이나 초성으로 찾기"
        items={commandItems(commands.filter((command) => command.id !== 'help.shortcutsCanvas'))}
        emptyText="맞는 명령이 없습니다."
        onClose={() => setPaletteOpen(false)}
      />
      <ShortcutsDialog
        open={shortcutsOpen}
        theme={light ? 'light' : 'dark'}
        title="로드맵 편집기 단축키"
        commands={commands}
        extra={[
          { keys: 'Tab', label: '흐름 순서로 다음 노드', group: '캔버스' },
          { keys: 'Enter', label: '고른 노드의 속성 열기', group: '캔버스' },
          { keys: 'Space', label: '노드 고르기·빼기, 누르고 끌면 노드 위에서도 화면 이동', group: '캔버스' },
          { keys: '', mouse: '빈 곳 끌기', label: '화면 이동(단계 상자 안에서도)', group: '캔버스' },
          { keys: '', mouse: '휠', label: '포인터 자리를 중심으로 확대·축소', group: '캔버스' },
          { keys: '', mouse: 'Shift+빈 곳 끌기', label: '사각형 안의 노드 여럿 고르기', group: '캔버스' },
          { keys: 'ArrowLeft', label: '화면 옮기기(화살표, Shift는 크게)', group: '캔버스' },
          { keys: 'ArrowDown', label: '다음 줄(↑·↓), 펼치기·접기(→·←), 첫째·마지막(Home·End)', group: '분류 체계' },
          { keys: 'Enter', label: '속성 폼 열기', group: '분류 체계' },
          { keys: 'Alt+ArrowUp', label: '차례 바꾸기(Alt+↑·↓)', group: '분류 체계' },
          { keys: 'Mod+X', label: '옮길 것 정하기. 넣을 방법군에서 Mod+V', group: '분류 체계' },
          { keys: 'F2', label: '새로 만든 것의 id 바꾸기', group: '분류 체계' },
          { keys: 'Alt+ArrowUp', label: '슬롯 차례 바꾸기(Alt+↑·↓)', group: '슬롯' },
        ]}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}
