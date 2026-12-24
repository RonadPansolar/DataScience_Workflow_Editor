import { describe, expect, it } from 'vitest';
import type { RoadmapFlowNode } from '@dsl/roadmap-ui';
import { keepMeasured } from '../../src/editors/roadmap/measured.ts';

// 노드를 새로 만들 때 React Flow가 잰 크기를 넘겨, 손잡이 위치를 잃고 엣지가 사라지지 않게 합니다(2026-12-25 관리자 제보).
const node = (id: string, extra: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
  ({ id, type: 'phase', position: { x: 0, y: 0 }, width: 260, height: 640, data: { node: { feedbackInHandles: 1 }, ...data }, ...extra }) as unknown as RoadmapFlowNode;

describe('keepMeasured', () => {
  it('크기와 손잡이가 그대로인 노드는 잰 크기를 넘깁니다', () => {
    const [kept] = keepMeasured([node('a')], [node('a', { measured: { width: 260, height: 640 } })]);
    expect(kept?.measured).toEqual({ width: 260, height: 640 });
  });

  it('크기가 바뀌거나 단계 상자 위쪽 손잡이 수가 바뀌면 넘기지 않아 다시 잽니다', () => {
    const before = [node('a', { measured: { width: 260, height: 640 } }), node('b', { measured: { width: 260, height: 640 } })];
    const next = [node('a', { height: 700 }), node('b', {}, { node: { feedbackInHandles: 4 } })];
    expect(keepMeasured(next, before).map((item) => item.measured)).toEqual([undefined, undefined]);
  });

  it('처음 보는 노드는 그대로 둡니다', () => {
    expect(keepMeasured([node('c')], [])[0]?.measured).toBeUndefined();
  });
});
