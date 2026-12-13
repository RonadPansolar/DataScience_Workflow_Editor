import { Database, House } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { shortSha } from '../../app/format.ts';
import { useLibraryData } from '../../app/library-data.ts';
import { href, navigate } from '../../app/router.ts';
import { appStore, useActiveSource, useAppState } from '../../app/store.ts';
import { useSaveStatus } from '../../app/use-save-status.ts';
import { flowFrom, type RoadmapView } from '../../core/roadmap/view.ts';
import { cmd, isEnabled, menuLabel, SEPARATOR, type Command, type MenuDef } from '../shared/commands.ts';
import { CommandPalette, commandItems } from '../shared/CommandPalette.tsx';
import { isTypingTarget, matchesKeys } from '../shared/keys.ts';
import { Menubar } from '../shared/Menubar.tsx';
import { ShortcutsDialog } from '../shared/ShortcutsDialog.tsx';
import { usePersistentState } from '../shared/use-persistent-state.ts';
import { RoadmapCanvas, type ViewMode, type Viewport } from './Canvas.tsx';
import { OptionsBar, Toolbox } from './chrome.tsx';
import { BottomPanel, LeftPanel, RightPanel } from './panels.tsx';
import { clampZoom, nextZoom, STAGE5_REASON, TOOLS, type ToolId } from './tools.ts';

// 로드맵 편집기(정책안 14~17절). 화면은 포토샵처럼 메뉴 막대, 옵션 막대, 왼쪽 도구 상자,
// 가운데 캔버스, 옆과 아래의 패널, 상태 표시줄로 나뉩니다. 이 판은 불러온 로드맵을 읽기 전용으로 봅니다.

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

const DEFAULT_LAYOUT = { left: true, right: true, bottom: true, expanded: false, grid: true, minimap: true, theme: 'dark' as WorkspaceTheme };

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
  const view: RoadmapView | null = data.status === 'ready' ? (data.data.roadmap?.view ?? null) : null;
  const problems = useMemo(() => (data.status === 'ready' ? (data.data.roadmap?.problems ?? []) : []), [data]);

  const [tool, setTool] = useState<ToolId>('select');
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [layout, setLayout] = usePersistentState('dsl-editor:roadmap-layout', DEFAULT_LAYOUT);
  const [mode, setMode] = useState<ViewMode>('edit');
  const [leftTab, setLeftTab] = useState('outline');
  const [rightTab, setRightTab] = useState('props');
  const [bottomTab, setBottomTab] = useState('problems');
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


  const toolDef = TOOLS.find((candidate) => candidate.id === tool) ?? TOOLS[0]!;
  const flow = useMemo(() => (view && flowStart ? flowFrom(view, flowStart, flowDirection) : null), [view, flowStart, flowDirection]);
  const problemsByTarget = useMemo(() => {
    const map = new Map<string, number>();
    for (const problem of problems) if (problem.target) map.set(problem.target, (map.get(problem.target) ?? 0) + 1);
    return map;
  }, [problems]);

  // 로드맵을 처음 그릴 때 전체가 보이게 맞춥니다.
  const fitKey = view && size.width > 0 ? `${data.status === 'ready' ? data.data.bundleId : ''}:${view.id}` : null;
  if (fitKey && fitKey !== fittedFor) {
    setFittedFor(fitKey);
    setViewport(fitViewport(view!.bounds, size));
  }
  // 첫 화면의 로드맵 개요에서 단계를 누르고 들어오면(#/roadmap?focus=<노드 id>) 그 노드를 60%로 가운데에 둡니다.
  const focusKey = fitKey && focus ? `${fitKey}:${focus}` : null;
  if (focusKey && focusKey !== focusedFor) {
    setFocusedFor(focusKey);
    const target = view!.nodes.find((node) => node.id === focus);
    if (target) {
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

  const pick = useCallback(
    (id: string) => {
      setSelection(new Set([id]));
      if (view?.nodes.some((node) => node.id === id)) centerOn(id);
      const edge = view?.edges.find((candidate) => candidate.id === id);
      if (edge) centerOn(edge.from);
    },
    [view, centerOn],
  );

  const select = useCallback((id: string | null, additive: boolean) => {
    setSelection((current) => {
      if (id === null) return new Set();
      if (!additive) return new Set([id]);
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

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
      if (panelKey && !layout[panelKey]) setLayout({ ...layout, [panelKey]: true });
      window.setTimeout(() => {
        const element = regionElement(target);
        const focusable = element?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], [tabindex="0"], button, input');
        (target === 'canvas' ? element : (focusable ?? element))?.focus();
      }, 0);
      announce(REGION_NAME[region]);
    },
    [announce, layout, setLayout],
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
  const togglePanel = (key: 'left' | 'right' | 'bottom') => setLayout({ ...layout, [key]: !layout[key] });
  const noRoadmap = view ? null : '먼저 라이브러리를 불러오세요.';
  const singleTaskOrPhase = selectedNodes.length === 1 && selectedNodes[0]!.page ? selectedNodes[0]! : null;
  const singleEdge = selectedEdges.length === 1 && selection.size === 1 ? selectedEdges[0]! : null;
  const selectionText =
    selection.size === 0 ? '고른 것 없음' : [selectedNodes.length ? `노드 ${selectedNodes.length}개` : '', selectedEdges.length ? `엣지 ${selectedEdges.length}개` : ''].filter(Boolean).join(', ') + ' 고름';

  const nextProblem = () => {
    const targets = problems.map((problem) => problem.target).filter((target): target is string => Boolean(target));
    if (!targets.length) return;
    const current = [...selection][0];
    const index = current ? targets.indexOf(current) : -1;
    pick(targets[(index + 1) % targets.length]!);
    setBottomTab('problems');
  };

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
    { id: 'file.openBundle', group: '파일', label: '편집 묶음 열기…', disabledReason: '편집 묶음은 3단계에서 더해집니다.', run: () => undefined },
    { id: 'file.export', group: '파일', label: '반영 zip 내보내기…', disabledReason: '반영 zip은 3단계에서 더해집니다.', run: () => undefined },
    { id: 'file.archive', group: '파일', label: '작업 보관 파일 내보내기', disabledReason: appState.ready ? null : '원문 보관소를 여는 중입니다.', run: () => void appStore.exportArchive() },
    // 편집
    { id: 'edit.undo', group: '편집', label: '되돌리기', keys: 'Mod+Z', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'edit.redo', group: '편집', label: '다시 하기', keys: 'Mod+Shift+Z', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'edit.cut', group: '편집', label: '잘라내기', keys: 'Mod+X', keyScope: 'canvas', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'edit.copy', group: '편집', label: '복사', keys: 'Mod+C', keyScope: 'canvas', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'edit.paste', group: '편집', label: '붙여넣기', keys: 'Mod+V', keyScope: 'canvas', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'edit.delete', group: '편집', label: '지우기', keys: 'Delete', keyScope: 'canvas', disabledReason: STAGE5_REASON, run: () => undefined },
    {
      id: 'edit.selectAll',
      group: '편집',
      label: '모두 고르기',
      keys: 'Mod+A',
      keyScope: 'canvas',
      disabledReason: noRoadmap,
      run: () => setSelection(new Set(view?.nodes.map((node) => node.id) ?? [])),
    },
    { id: 'edit.deselect', group: '편집', label: '고르기 풀기', keys: 'Escape', keyScope: 'canvas', run: () => (flowStart ? setFlowStart(null) : selection.size ? setSelection(new Set()) : regionElement('canvas')?.focus()) },
    { id: 'edit.rename', group: '편집', label: '바로 고치기', keys: 'F2', keyScope: 'canvas', disabledReason: STAGE5_REASON, run: () => undefined },
    // 보기
    { id: 'view.edit', group: '보기', label: '편집 모드', keys: 'Mod+Alt+1', checked: mode === 'edit', radio: true, run: () => setMode('edit') },
    { id: 'view.preview', group: '보기', label: '미리보기 모드', keys: 'Mod+Alt+2', checked: mode === 'preview', radio: true, run: () => setMode('preview') },
    { id: 'view.compare', group: '보기', label: '비교 모드', keys: 'Mod+Alt+3', checked: mode === 'compare', radio: true, disabledReason: '편집 묶음이 없어 견줄 것이 없습니다(5단계).', run: () => setMode('compare') },
    { id: 'view.toggle', group: '보기', label: '편집과 미리보기 바꾸기', keys: 'Mod+E', run: () => setMode(mode === 'edit' ? 'preview' : 'edit') },
    { id: 'view.zoomIn', group: '보기', label: '확대', keys: '=', keyScope: 'canvas', disabledReason: noRoadmap, run: () => zoomBy(1) },
    { id: 'view.zoomOut', group: '보기', label: '축소', keys: '-', keyScope: 'canvas', disabledReason: noRoadmap, run: () => zoomBy(-1) },
    { id: 'view.zoom100', group: '보기', label: '100%로', keys: 'Shift+0', keyScope: 'canvas', disabledReason: noRoadmap, run: () => zoomTo(1) },
    { id: 'view.fit', group: '보기', label: '전체 보기', keys: 'Shift+1', keyScope: 'canvas', disabledReason: noRoadmap, run: fitAll },
    { id: 'view.fitSelection', group: '보기', label: '고른 것 보기', keys: 'Shift+2', keyScope: 'canvas', disabledReason: selectedNodes.length ? null : '고른 노드가 없습니다.', run: fitSelection },
    { id: 'view.grid', group: '보기', label: '격자 보기', keys: 'G', keyScope: 'canvas', checked: layout.grid, run: () => setLayout({ ...layout, grid: !layout.grid }) },
    { id: 'view.minimap', group: '보기', label: '미니맵', keys: 'M', keyScope: 'canvas', checked: layout.minimap, run: () => setLayout({ ...layout, minimap: !layout.minimap }) },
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
    ...TOOLS.map(
      (definition): Command => ({
        id: `tool.${definition.id}`,
        group: '도구',
        label: `${definition.label} 도구`,
        keys: definition.keys,
        keyScope: 'canvas',
        description: definition.description,
        checked: tool === definition.id,
        radio: true,
        disabledReason: definition.disabledReason,
        run: () => {
          setTool(definition.id);
          if (definition.id !== 'flow') setFlowStart(null);
        },
      }),
    ),
    { id: 'tool.autoLayout', group: '배치', label: '자동 배치', keys: 'Shift+L', keyScope: 'canvas', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'layout.reset', group: '배치', label: '기본 배치로 되돌리기', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'layout.fitPhase', group: '배치', label: '단계 상자 크기 맞추기', disabledReason: STAGE5_REASON, run: () => undefined },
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
    { id: 'node.optional', group: '노드', label: '선택 작업 표시 바꾸기', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'node.up', group: '노드', label: '작업 순서 위로', keys: 'Alt+ArrowUp', keyScope: 'canvas', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'node.down', group: '노드', label: '작업 순서 아래로', keys: 'Alt+ArrowDown', keyScope: 'canvas', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'edge.label', group: '엣지', label: '라벨 고치기', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'edge.reverse', group: '엣지', label: '방향 바꾸기', disabledReason: STAGE5_REASON, run: () => undefined },
    { id: 'edge.source', group: '엣지', label: '출발 노드로', disabledReason: singleEdge ? null : '엣지를 하나 고르세요.', run: () => singleEdge && pick(singleEdge.from) },
    { id: 'edge.target', group: '엣지', label: '도착 노드로', disabledReason: singleEdge ? null : '엣지를 하나 고르세요.', run: () => singleEdge && pick(singleEdge.to) },
    // 검사
    {
      id: 'check.problems',
      group: '검사',
      label: '문제 목록 보기',
      run: () => {
        setBottomTab('problems');
        focusRegion('bottom');
      },
    },
    { id: 'check.next', group: '검사', label: '다음 문제로', keys: 'F8', disabledReason: problems.some((problem) => problem.target) ? null : '가리킬 문제가 없습니다.', run: nextProblem },
    {
      id: 'check.report',
      group: '검사',
      label: '변경 보고서 보기',
      run: () => {
        setBottomTab('report');
        focusRegion('bottom');
      },
    },
    // 창
    { id: 'window.toolbox', group: '창', label: '도구 상자 넓히기', checked: layout.expanded, run: () => setLayout({ ...layout, expanded: !layout.expanded }) },
    { id: 'window.left', group: '창', label: '왼쪽 패널 보이기', checked: layout.left, run: () => togglePanel('left') },
    { id: 'window.right', group: '창', label: '오른쪽 패널 보이기', checked: layout.right, run: () => togglePanel('right') },
    { id: 'window.bottom', group: '창', label: '아래 패널 보이기', checked: layout.bottom, run: () => togglePanel('bottom') },
    { id: 'window.reset', group: '창', label: '작업 공간 처음 모양으로', run: () => setLayout(DEFAULT_LAYOUT) },
    { id: 'focus.canvas', group: '포커스', label: '캔버스로', keys: 'Alt+0', run: () => focusRegion('canvas') },
    { id: 'focus.left', group: '포커스', label: '왼쪽 패널로', keys: 'Alt+1', run: () => focusRegion('left') },
    { id: 'focus.right', group: '포커스', label: '오른쪽 패널로', keys: 'Alt+2', run: () => focusRegion('right') },
    { id: 'focus.bottom', group: '포커스', label: '아래 패널로', keys: 'Alt+3', run: () => focusRegion('bottom') },
    { id: 'focus.toolbox', group: '포커스', label: '도구 상자로', keys: 'Alt+4', run: () => focusRegion('toolbox') },
    { id: 'focus.topbar', group: '포커스', label: '옵션 막대로', keys: 'Alt+5', run: () => focusRegion('topbar') },
    // 도움말
    { id: 'help.panel', group: '도움말', label: '도구 도움말', keys: 'Alt+6', run: () => focusRegion('help') },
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
      entries: [cmd('file.home'), cmd('file.db'), SEPARATOR, cmd('file.load'), cmd('file.latest'), SEPARATOR, cmd('file.openBundle'), cmd('file.export'), cmd('file.archive')],
    },
    {
      id: 'edit',
      label: '편집',
      entries: [cmd('edit.undo'), cmd('edit.redo'), SEPARATOR, cmd('edit.cut'), cmd('edit.copy'), cmd('edit.paste'), cmd('edit.delete'), SEPARATOR, cmd('edit.selectAll'), cmd('edit.deselect'), cmd('edit.rename')],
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
        cmd('view.zoomIn'),
        cmd('view.zoomOut'),
        cmd('view.zoom100'),
        cmd('view.fit'),
        cmd('view.fitSelection'),
        SEPARATOR,
        cmd('view.grid'),
        cmd('view.minimap'),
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
      entries: [cmd('tool.select'), cmd('tool.pan'), cmd('tool.flow'), SEPARATOR, menuLabel('5단계에서 동작'), cmd('tool.decision'), cmd('tool.deliverable'), cmd('tool.connect')],
    },
    { id: 'node', label: '노드', entries: [cmd('node.props'), cmd('node.openInDb'), SEPARATOR, cmd('node.optional'), cmd('node.up'), cmd('node.down')] },
    { id: 'edge', label: '엣지', entries: [cmd('edge.source'), cmd('edge.target'), SEPARATOR, cmd('edge.label'), cmd('edge.reverse')] },
    { id: 'layout', label: '배치', entries: [cmd('tool.autoLayout'), cmd('layout.reset'), cmd('layout.fitPhase')] },
    { id: 'check', label: '검사', entries: [cmd('check.problems'), cmd('check.next'), cmd('check.report')] },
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
    { id: 'help', label: '도움말', entries: [cmd('help.panel'), cmd('help.shortcuts'), cmd('help.palette'), SEPARATOR, cmd('help.about')] },
  ];

  // 단축키: 명령 목록에서 찾습니다. 한 글자 키는 캔버스·도구 상자에 포커스가 있을 때만 동작합니다(WCAG 2.1.4).
  const commandsRef = useRef(commands);
  const dialogsOpen = paletteOpen || shortcutsOpen;
  useEffect(() => {
    commandsRef.current = commands;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || dialogsOpen) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const inCanvasScope = Boolean(target?.closest('[data-region="canvas"], [data-region="toolbox"]'));
      if (event.code === 'Space' && target?.matches('[data-region="canvas"]')) {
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
    <div className={`ps-root${light ? ' ps-light' : ''}${spaceHeld ? ' is-panning' : ''}`} data-testid="roadmap-editor" data-theme={light ? 'light' : 'dark'}>
      <h1 id="main-heading" tabIndex={-1} className="sr-only">
        로드맵 편집기
      </h1>
      <div className="ps-titlebar">
        <a href={href('/')} className="ps-logo" aria-label="첫 화면으로">
          <img src="./icons/favicon.svg" alt="" width={18} height={18} />
        </a>
        <Menubar label="로드맵 편집기 메뉴" menus={menus} commands={commandMap} />
        <div className="ml-auto flex items-center gap-1 pr-2">
          <span className="ps-title-text">로드맵 편집기{view ? ` — ${view.title}` : ''}</span>
          <a className="ps-switch" href={href('/db')}>
            <Database className="size-3.5" aria-hidden="true" /> 데이터베이스 편집기
          </a>
          <a className="ps-switch" href={href('/')}>
            <House className="size-3.5" aria-hidden="true" /> 첫 화면
          </a>
        </div>
      </div>
      <OptionsBar
        tool={toolDef}
        flowDirection={flowDirection}
        onFlowDirection={setFlowDirection}
        flowActive={Boolean(flowStart)}
        onClearFlow={() => setFlowStart(null)}
        mode={mode}
        onMode={setMode}
        base={base}
        problemCount={problems.length}
        onProblems={() => {
          setLayout({ ...layout, bottom: true });
          setBottomTab('problems');
        }}
        selectionText={selectionText}
        onDisabled={onDisabled}
      />
      <div className="ps-body">
        <Toolbox
          tool={tool}
          onTool={(next) => {
            setTool(next);
            if (next !== 'flow') setFlowStart(null);
          }}
          expanded={layout.expanded}
          onExpanded={(expanded) => setLayout({ ...layout, expanded })}
          showGrid={layout.grid}
          onGrid={() => setLayout({ ...layout, grid: !layout.grid })}
          showMinimap={layout.minimap}
          onMinimap={() => setLayout({ ...layout, minimap: !layout.minimap })}
          onDisabled={onDisabled}
          onShortcuts={() => setShortcutsOpen(true)}
        />
        {layout.left ? (
          <section aria-label="왼쪽 패널" className="ps-panel ps-panel-left" data-region="left">
            <LeftPanel view={view} selection={selection} onPick={pick} tab={leftTab} onTab={setLeftTab} />
          </section>
        ) : null}
        <main className="ps-center" aria-label="캔버스">
          <RoadmapCanvas
            view={view}
            empty={empty}
            tool={tool}
            panning={spaceHeld}
            mode={mode}
            viewport={viewport}
            onViewport={setViewport}
            onResize={setSize}
            size={size}
            selection={selection}
            onSelect={select}
            onActivate={activate}
            flow={flow}
            onFlow={setFlowStart}
            showGrid={layout.grid}
            showMinimap={layout.minimap}
            problemsByTarget={problemsByTarget}
            onZoomStep={zoomBy}
            onZoomReset={() => zoomTo(1)}
            onFit={fitAll}
          />
          {layout.bottom ? (
            <section aria-label="아래 패널" className="ps-panel ps-panel-bottom" data-region="bottom">
              <BottomPanel problems={problems} loaded={Boolean(view)} tab={bottomTab} onTab={setBottomTab} onPick={pick} />
            </section>
          ) : null}
        </main>
        {layout.right ? (
          <section aria-label="오른쪽 패널" className="ps-panel ps-panel-right" data-region="right">
            <RightPanel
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
            />
          </section>
        ) : null}
      </div>
      <footer className="ps-statusbar" aria-label="상태 표시줄">
        <span>확대 {Math.round(viewport.zoom * 100)}%</span>
        <span>{view ? `노드 ${view.nodes.length} · 엣지 ${view.edges.length}` : '로드맵 없음'}</span>
        <span>{selectionText}</span>
        <span>문제 {problems.length}</span>
        <span className="ml-auto">기준 {base ?? '없음'}</span>
        <span title={saveStatus.detail} data-testid="roadmap-save-status">
          <span aria-hidden="true">{saveStatus.icon} </span>저장: {saveStatus.label}
          {saveStatus.reminder.due && saveStatus.label !== '작업 보관 파일을 내보낼 때' ? ' · ▲ 작업 보관 파일을 내보낼 때' : ''}
        </span>
        <span>인터넷: {appState.online ? '연결됨' : '끊김'}</span>
      </footer>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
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
          { keys: 'Space', label: '노드 고르기·빼기, 누르고 끌면 화면 이동', group: '캔버스' },
          { keys: 'ArrowLeft', label: '화면 옮기기(화살표, Shift는 크게)', group: '캔버스' },
        ]}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}
