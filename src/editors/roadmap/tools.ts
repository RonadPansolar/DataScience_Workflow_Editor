import { Diamond, Flag, Grid3x3, MapIcon, MousePointer2, Route, Spline, Wand2, type LucideIcon } from 'lucide-react';

// 도구 상자(로드맵 편집기 정책안 15.1). 단계·작업 노드를 더하는 도구는 두지 않습니다(구조 잠금).

export const STAGE5_REASON = '로드맵 편집은 5단계에서 더해집니다. 지금은 읽기 전용 미리보기입니다.';

export type ToolId = 'select' | 'decision' | 'deliverable' | 'connect' | 'flow';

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

/**
 * 기본 동작: 고르기, 옮기기, 화면 이동을 도구를 바꾸지 않고 한다(15.1). 늘 켜져 있는 것이라 도구 상자에는 두지 않습니다.
 * 다른 도구에서는 V나 Esc, 그 도구를 한 번 더 누르기, 옵션 막대의 "그만두기"로 돌아옵니다.
 */
export const DEFAULT_TOOL: ToolDef = {
  id: 'select',
  label: '선택·화면 이동',
  keys: 'V',
  icon: MousePointer2,
  description: '노드와 엣지를 누르면 고르고, 노드를 끌면 옮깁니다(20px 격자, 같은 단계 안). 빈 곳이나 단계 상자 안을 끌면 화면이 움직이고, 휠은 확대·축소입니다. Shift를 누른 채 빈 곳을 끌면 여럿을 고릅니다.',
  disabledReason: null,
  hint: '',
};

/** 도구 상자에 보이는 도구 */
export const TOOLS: readonly ToolDef[] = [
  {
    id: 'decision',
    label: '판단 더하기',
    keys: 'D',
    icon: Diamond,
    description: '도구를 고른 뒤 단계 상자 안을 누르면 그 자리에 판단 노드를 만드는 창을 엽니다. 노드에 포커스를 두고 D를 누르면 그 단계의 빈 칸(기본 배치)으로 바로 창을 엽니다.',
    disabledReason: null,
    hint: '단계 상자 안을 눌러 그 자리에 판단 더하기 · 노드에 포커스를 두고 D면 바로 창',
  },
  {
    id: 'deliverable',
    label: '최종 산출물 더하기',
    keys: 'R',
    icon: Flag,
    description: '도구를 고른 뒤 배포 단계 상자 아래를 누르면 그 자리에 최종 산출물을 만드는 창을 엽니다. 노드에 포커스를 두고 R을 누르면 기본 자리로 바로 창을 엽니다.',
    disabledReason: null,
    hint: '배포 상자 아래를 눌러 최종 산출물 더하기 · 노드에 포커스를 두고 R이면 바로 창',
  },
  {
    id: 'connect',
    label: '엣지 잇기',
    keys: 'E',
    icon: Spline,
    description: '출발 노드와 도착 노드를 차례로 누르면 엣지를 잇습니다. 노드에 포커스를 두고 E를 누르면 그 노드가 출발이 되고, Tab·Shift+Tab으로 갈 수 있는 도착만 돌아 Enter로 정합니다. 종류가 여럿이거나 판단 갈래면 종류·라벨 창이 뜹니다.',
    disabledReason: null,
    hint: '출발과 도착을 차례로 누르기 · E 다음 Tab으로 도착 고르고 Enter · Esc 취소',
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
    description: '캔버스에 20px 격자를 보이거나 숨깁니다. 끌어 옮길 때는 격자를 보이지 않아도 20px에 맞춥니다.',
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
