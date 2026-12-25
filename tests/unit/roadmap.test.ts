import { describe, expect, it } from 'vitest';
import { checkRoadmap } from '../../src/core/roadmap/checks.ts';
import { LAYOUT, roadmapSchema, type RoadmapFile } from '../../src/core/roadmap/schema.ts';
import { buildRoadmapView, flowFrom, roundedPath, routeOrthogonal, type PageInfo } from '../../src/core/roadmap/view.ts';
import { FIXTURE_ROADMAP } from '../helpers/fixture-library.ts';

const roadmap: RoadmapFile = roadmapSchema.parse(FIXTURE_ROADMAP);

function page(id: string, order: number, status = 'published'): PageInfo {
  return { path: `content/kb/steps/${id}.mdx`, title: `${id} 제목`, description: null, order, status, level: 'beginner', outputs: ['보고서'], crispTask: null };
}

const pages = new Map<string, PageInfo>([
  ['du-explore-data', page('du-explore-data', 3)],
  ['bu-goal', page('bu-goal', 1, 'draft')],
]);

describe('로드맵 배치', () => {
  const view = buildRoadmapView(roadmap, (id) => pages.get(id) ?? null);
  const byId = new Map(view.nodes.map((node) => [node.id, node]));

  it('단계는 260px 폭으로 60px 간격, 작업은 순서대로 120px씩 내려갑니다(라이브러리 LAYOUT)', () => {
    expect(byId.get('phase-bu')).toMatchObject({ x: 0, y: 0, width: LAYOUT.phaseWidth });
    expect(byId.get('phase-du')).toMatchObject({ x: LAYOUT.phaseWidth + LAYOUT.phaseGap, y: 0 });
    expect(byId.get('bu-goal')).toMatchObject({ x: LAYOUT.taskInsetX, y: LAYOUT.taskTop, width: 220, height: 80 });
    // order 3 → y = 60 + 2 × 120, 단계 상자 안 좌표에 단계 x를 더함
    expect(byId.get('du-explore-data')).toMatchObject({ x: 320 + 20, y: 60 + 2 * 120 });
    // 판단은 그 단계의 가장 큰 order 다음 칸
    expect(byId.get('dec-ok')).toMatchObject({ x: 340, y: 60 + 3 * 120 });
  });

  it('단계 상자 높이는 가장 긴 단계에 맞춰 모두 같습니다', () => {
    expect(byId.get('phase-bu')!.height).toBe(byId.get('phase-du')!.height);
    expect(byId.get('phase-du')!.height).toBe(LAYOUT.phaseHeight);
  });

  it('작업 노드는 페이지 속성의 제목·순서·상태를 씁니다', () => {
    expect(byId.get('du-explore-data')).toMatchObject({ title: 'du-explore-data 제목', order: 3, status: 'published', outputs: ['보고서'] });
    expect(byId.get('phase-du')).toMatchObject({ order: 2, crispTask: 'Data Understanding' });
  });

  it('엣지 손잡이는 라이브러리 기본값을 따릅니다', () => {
    const edges = new Map(view.edges.map((edge) => [edge.id, edge]));
    expect(edges.get('p-bu-du')).toMatchObject({ fromSide: 'right', toSide: 'left' });
    expect(edges.get('f-du-bu')).toMatchObject({ fromSide: 'top', toSide: 'top' });
    // 앞 단계로 되돌아가는 갈래는 라벨이 "예"여도 왼쪽으로 나갑니다(5.2, 2026-12-25)
    expect(edges.get('b-yes')).toMatchObject({ fromSide: 'left', toSide: 'left' });
    expect(edges.get('b-no')).toMatchObject({ fromSide: 'left', toSide: 'left' });
    // 단계 사이 진행 엣지는 머리말 높이(24px)에서 수평으로 이어짐
    expect(edges.get('p-bu-du')!.points).toEqual([
      { x: 260, y: 24 },
      { x: 320, y: 24 },
    ]);
    // 되돌아가는 엣지는 단계 상자 위로 30px 올라갔다 내려옴
    expect(Math.min(...edges.get('f-du-bu')!.points.map((point) => point.y))).toBe(-30);
  });

  it('직각 경로와 둥근 모서리 경로를 만듭니다', () => {
    expect(routeOrthogonal({ x: 0, y: 0 }, 'bottom', { x: 100, y: 100 }, 'top', 20)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 100, y: 50 },
      { x: 100, y: 100 },
    ]);
    expect(roundedPath([{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 100, y: 50 }])).toBe('M 0 0 L 0 40 Q 0 50 10 50 L 100 50');
  });

  it('흐름 보기는 진행·갈래 엣지를 따라가고 되돌아가기 엣지는 따라가지 않습니다', () => {
    const forward = flowFrom(view, 'du-explore-data', 'forward');
    expect([...forward.nodes].sort()).toEqual(['bu-goal', 'dec-ok', 'du-explore-data', 'phase-bu', 'phase-du'].sort());
    expect(forward.edges.has('f-du-bu')).toBe(false);
    const backward = flowFrom(view, 'phase-du', 'backward');
    expect(backward.nodes.has('phase-bu')).toBe(true);
  });
});

describe('로드맵 검사', () => {
  it('페이지 없는 작업, 갈래가 모자란 판단, 없는 끝점, sequence 순환을 찾습니다', () => {
    const problems = checkRoadmap(roadmap, (id) => id === 'du-explore-data');
    expect(problems).toEqual([{ level: 'error', message: '작업 노드 "bu-goal"와 같은 id의 작업 단계 페이지가 없습니다', target: 'bu-goal' }]);

    const broken: RoadmapFile = {
      ...roadmap,
      edges: [
        ...roadmap.edges.filter((edge) => edge.id !== 'b-no'),
        { id: 's-loop', type: 'sequence', from: 'dec-ok', to: 'du-explore-data' },
        { id: 's-ghost', type: 'sequence', from: 'dec-ok', to: 'ghost' },
      ],
    };
    const messages = checkRoadmap(broken, () => true).map((problem) => problem.message);
    expect(messages).toContain('판단 노드 "dec-ok"에서 라벨 붙은 branch 엣지가 2개 이상 나가야 합니다');
    expect(messages).toContain('엣지 "s-ghost"가 없는 노드 "ghost"를 가리킵니다');
    expect(messages).toContain('sequence 엣지만으로 순환이 생깁니다(되돌아가기는 feedback으로 표현합니다)');
  });

  it('스키마가 좌표를 20px 격자로만 받습니다', () => {
    const bad = { ...FIXTURE_ROADMAP, nodes: [{ id: 'phase-bu', type: 'phase', phase: 'bu', title: '비', x: 15 }] };
    expect(roadmapSchema.safeParse(bad).success).toBe(false);
  });
});
