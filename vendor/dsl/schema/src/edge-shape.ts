/**
 * 화살표(엣지) 모양: 어느 면에서 나와 어디로 들어가는지, 어디서 꺾이는지, 라벨을 어디에 두는지
 * (로드맵 편집기 정책안 5.2 "선 모양", 2026-12-25 관리자 요청)
 *
 * 로드맵 파일(crisp-dm.json)의 엣지와 작업자 편집의 "내 연결선"이 같은 필드를 씁니다. 모두 선택이고, 비워 두면 자동으로 그립니다.
 * Zod를 쓰지 않으므로 사이트의 첫 화면 묶음에 들어가도 가볍습니다. 경로 계산은 @dsl/validate/edge-shape에 있습니다.
 */

export const EDGE_SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type EdgeSide = (typeof EDGE_SIDES)[number];

/** 꺾이는 자리와 붙는 자리는 10px 단위(노드 격자 20의 절반: 단계 상자 사이 틈 60px 안에서 줄을 나눠 놓을 수 있게) */
export const EDGE_STEP = 10;
export const EDGE_SHAPE_LIMITS = { bends: 8, coordinate: 10_000, shift: 400 } as const;

export interface EdgeShape {
  /** 나오는 면, 들어가는 면 */
  readonly fromSide?: EdgeSide | undefined;
  readonly toSide?: EdgeSide | undefined;
  /** 면의 가운데(단계 상자의 왼쪽·오른쪽은 제목줄 높이)에서 옮긴 거리(px, 오른쪽·아래가 +) */
  readonly fromShift?: number | undefined;
  readonly toShift?: number | undefined;
  /**
   * 꺾인 구간의 자리. 선은 가로·세로로만 가므로 가운데 구간마다 값 하나면 됩니다: 세로 구간은 x, 가로 구간은 y.
   * 출발 노드의 단계 상자(출발이 단계면 그 상자) 왼쪽 위를 0으로 셉니다. 그래서 단계 상자를 옮겨도 모양이 그대로입니다.
   * 첫 구간과 마지막 구간은 붙는 자리가 정하므로 적지 않습니다. 쓰려면 fromSide와 toSide를 함께 적습니다.
   */
  readonly bends?: readonly number[] | undefined;
  /** 라벨 자리: 선을 따라 출발에서 몇 %인지(0~100) */
  readonly labelAt?: number | undefined;
}

export const EDGE_SHAPE_FIELDS = ['fromSide', 'toSide', 'fromShift', 'toShift', 'bends', 'labelAt'] as const;

export const isSideHorizontal = (side: EdgeSide): boolean => side === 'left' || side === 'right';

/**
 * 꺾인 구간의 수가 나오는 면·들어가는 면과 맞는지. 두 면이 같은 방향(가로·가로, 세로·세로)이면 홀수, 다르면 짝수입니다.
 * 맞지 않거나 면을 적지 않았으면 까닭을 돌려주고, 그릴 때는 bends를 쓰지 않습니다.
 */
export function bendsProblem(shape: EdgeShape): string | null {
  if (!shape.bends || shape.bends.length === 0) return null;
  if (!shape.fromSide || !shape.toSide) return '꺾임 자리(bends)를 적으려면 나오는 면과 들어가는 면(fromSide, toSide)도 적습니다';
  const same = isSideHorizontal(shape.fromSide) === isSideHorizontal(shape.toSide);
  if ((shape.bends.length % 2 === 1) !== same) return `꺾임 자리(bends) ${shape.bends.length}개가 ${shape.fromSide} → ${shape.toSide} 방향과 맞지 않습니다(${same ? '홀수' : '짝수'} 개)`;
  return null;
}

const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/** 믿을 수 없는 값(탭 저장)에서 모양 필드만 골라 읽습니다. 틀린 값은 버립니다. */
export function readEdgeShape(value: Readonly<Record<string, unknown>>): EdgeShape {
  const side = (v: unknown) => EDGE_SIDES.find((s) => s === v);
  const shift = (v: unknown) => (isInt(v) && v !== 0 && v % EDGE_STEP === 0 && Math.abs(v) <= EDGE_SHAPE_LIMITS.shift ? v : undefined);
  const bends =
    Array.isArray(value.bends) && value.bends.length > 0 && value.bends.length <= EDGE_SHAPE_LIMITS.bends && value.bends.every((v) => isInt(v) && v % EDGE_STEP === 0 && Math.abs(v) <= EDGE_SHAPE_LIMITS.coordinate)
      ? (value.bends as number[])
      : undefined;
  const labelAt = isInt(value.labelAt) && value.labelAt >= 0 && value.labelAt <= 100 ? value.labelAt : undefined;
  const shape = cleanEdgeShape({ fromSide: side(value.fromSide), toSide: side(value.toSide), fromShift: shift(value.fromShift), toShift: shift(value.toShift), bends, labelAt });
  return bendsProblem(shape) ? cleanEdgeShape({ ...shape, bends: undefined }) : shape;
}

/** 값이 없는 필드(undefined, 옮기지 않은 0, 빈 목록)를 뺀 모양 */
export function cleanEdgeShape(shape: EdgeShape): EdgeShape {
  return {
    ...(shape.fromSide ? { fromSide: shape.fromSide } : {}),
    ...(shape.toSide ? { toSide: shape.toSide } : {}),
    ...(shape.fromShift ? { fromShift: shape.fromShift } : {}),
    ...(shape.toShift ? { toShift: shape.toShift } : {}),
    ...(shape.bends?.length ? { bends: [...shape.bends] } : {}),
    ...(shape.labelAt !== undefined ? { labelAt: shape.labelAt } : {}),
  };
}

export const hasEdgeShape = (shape: EdgeShape): boolean => Object.keys(cleanEdgeShape(shape)).length > 0;
