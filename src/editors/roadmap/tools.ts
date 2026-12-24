import { Diamond, Flag, Grid3x3, Hand, MapIcon, MousePointer2, Route, Spline, Wand2, type LucideIcon } from 'lucide-react';

// 도구 상자(로드맵 편집기 정책안 15.1). 단계·작업 노드를 더하는 도구는 두지 않습니다(구조 잠금).

export const STAGE5_REASON = '로드맵 편집은 5단계에서 더해집니다. 지금은 읽기 전용 미리보기입니다.';

export type ToolId = 'select' | 'pan' | 'decision' | 'deliverable' | 'connect' | 'flow';

export interface ToolDef {
  readonly id: ToolId;
  readonly label: string;
  readonly keys: string;
  readonly icon: LucideIcon;
  readonly description: string;
  readonly disabledReason: string | null;
  /** 옵션 막대에 보일 짧은 도움말 */
  readonly hint: string;
}

export const TOOLS: readonly ToolDef[] = [
  {
    id: 'select',
    label: '선택',
    keys: 'V',
    icon: MousePointer2,
    description: '노드와 엣지를 눌러 고릅니다. Shift나 Ctrl/⌘를 누른 채 누르면 고른 것에 더하거나 뺍니다.',
    disabledReason: null,
    hint: '누르면 고르기 · Shift/Ctrl/⌘+누르기로 더하기 · 빈 곳을 끌면 화면 이동',
  },
  {
    id: 'pan',
    label: '화면 이동',
    keys: 'H',
    icon: Hand,
    description: '끌어서 화면을 옮깁니다. 다른 도구를 쓰는 중에도 Space를 누르고 있으면 잠깐 이 도구가 됩니다.',
    disabledReason: null,
    hint: '끌어서 화면 이동 · Space를 누르는 동안 잠깐 쓰기 · 휠로 위아래, Shift+휠로 옆',
  },
  {
    id: 'decision',
    label: '판단 더하기',
    keys: 'D',
    icon: Diamond,
    description: '판단 노드를 더하는 입력 창을 엽니다. 고른 노드가 있으면 그 단계에 둡니다(빌드의 기본 배치: 그 단계 마지막 작업 다음 칸).',
    disabledReason: null,
    hint: '입력 창에서 단계·제목·설명을 적어 판단 노드 더하기',
  },
  {
    id: 'deliverable',
    label: '최종 산출물 더하기',
    keys: 'R',
    icon: Flag,
    description: '최종 산출물 노드를 더하는 입력 창을 엽니다. 배포 단계 상자 아래 기본 자리에 놓입니다.',
    disabledReason: null,
    hint: '입력 창에서 제목·설명을 적어 최종 산출물 더하기',
  },
  {
    id: 'connect',
    label: '엣지 잇기',
    keys: 'E',
    icon: Spline,
    description: '엣지를 잇는 입력 창을 엽니다. 고른 노드가 출발이 되고, 도착·종류·라벨을 고릅니다(정책안 16.3의 끌지 않고·키보드 길).',
    disabledReason: null,
    hint: '고른 노드에서 출발하는 엣지 잇기',
  },
  {
    id: 'flow',
    label: '흐름 보기',
    keys: 'F',
    icon: Route,
    description: '노드를 누르면 그 노드에서 앞뒤로 이어지는 진행 흐름(진행·갈래 엣지)만 밝게 보입니다.',
    disabledReason: null,
    hint: '노드를 누르면 이어지는 흐름만 밝게',
  },
];

export const ACTION_TOOLS = {
  autoLayout: {
    label: '자동 배치',
    keys: 'Shift+L',
    icon: Wand2,
    description: '고른 단계 상자 안의 노드를 기본 격자 배치로 다시 놓습니다.',
  },
  grid: {
    label: '격자 보기',
    keys: 'G',
    icon: Grid3x3,
    description: '캔버스에 20px 격자 점을 보이거나 숨깁니다.',
  },
  minimap: {
    label: '미니맵',
    keys: 'M',
    icon: MapIcon,
    description: '오른쪽 아래에 전체 지도를 보이거나 숨깁니다. 지도를 누르면 그 자리로 갑니다.',
  },
} as const;

export const ZOOM_STEPS = [0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 1.75] as const;
export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 1.75;

export function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

export function nextZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > zoom + 0.001) ?? ZOOM_MAX;
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.001) ?? ZOOM_MIN;
}
