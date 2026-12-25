import { describe, expect, it } from 'vitest';
import { buildRoadmapView as buildSiteView } from '@dsl/validate';
import type { EdgeShape } from '@dsl/schema/edge-shape';
import { changelogLine, decideVersion, roadmapChanges } from '../../src/core/roadmap/changes.ts';
import { addDecision, addEdge, reverseEdge, setEdgeShape, updateEdge } from '../../src/core/roadmap/edit.ts';
import { pasteClip } from '../../src/core/roadmap/clip.ts';
import { checkRoadmapRules, validatePages } from '../../src/core/roadmap/rules.ts';
import type { RoadmapFile } from '../../src/core/roadmap/schema.ts';
import { buildRoadmapView } from '../../src/core/roadmap/view.ts';
import { writeRoadmap } from '../../src/core/roadmap/write.ts';
import { geometryOf, withDraftShape } from '../../src/editors/roadmap/geometry.ts';
import { BASE, BASE_TEXT, fixtureKb } from '../helpers/roadmap-fixture.ts';

// 화살표 모양(로드맵 편집기 정책안 5.2 "선 모양", 16.9). 경로 계산 자체는 라이브러리의 packages/roadmap-ui/test가 봅니다.
const kb = fixtureKb();
const NO = 'b-data-no';
const SHAPE: EdgeShape = { fromSide: 'left', toSide: 'left', bends: [-40], labelAt: 30 };
const edgeOf = (file: RoadmapFile, id = NO) => file.edges.find((edge) => edge.id === id)!;
const siteView = (file: RoadmapFile) => buildSiteView(file, validatePages(kb)).view!;

describe('화살표 모양(정책안 5.2, 16.9)', () => {
  it('파일에는 고친 필드만 정한 순서로 적고, 지우면 main과 바이트가 같습니다', () => {
    const file = setEdgeShape(BASE, NO, { ...SHAPE, toShift: 20 });
    const line = writeRoadmap(file, BASE).split('\n').find((text) => text.includes(`"${NO}"`))!;
    expect(line).toContain('"fromSide": "left", "toSide": "left", "toShift": 20, "bends": [-40], "labelAt": 30 }');
    expect(writeRoadmap(setEdgeShape(file, NO, {}), BASE)).toBe(BASE_TEXT);
  });

  it('모양을 바꾸면 좌표처럼 판이 오르고 CHANGELOG 초안에 적힙니다(11.1)', () => {
    const file = setEdgeShape(BASE, NO, SHAPE);
    const changes = roadmapChanges(BASE, file);
    expect(changes).toMatchObject([{ action: 'layout', id: NO, bumps: true }]);
    expect(decideVersion(BASE, changes)).toBe(BASE.version + 1);
    expect(changelogLine(BASE, file, changes)).toBe('branch 1개 모양 변경');
    expect(checkRoadmapRules({ raw: file, base: BASE, kb }).issues.filter((issue) => issue.level !== 'notice')).toEqual([]);
  });

  it('꺾임 수가 면과 맞지 않으면 E-10 오류입니다', () => {
    const raw = { ...BASE, edges: BASE.edges.map((edge) => (edge.id === NO ? { ...edge, fromSide: 'left', toSide: 'top', bends: [10] } : edge)) };
    expect(checkRoadmapRules({ raw, base: BASE, kb }).issues.filter((issue) => issue.level === 'error')).toMatchObject([{ rule: 'E-10', target: NO }]);
  });

  it('끝점을 바꾸면 꺾임과 붙는 자리를, 손잡이를 바꾸면 꺾임을 지워 다시 자동으로 그립니다', () => {
    const file = setEdgeShape(BASE, NO, { ...SHAPE, toShift: 20 });
    const moved = edgeOf(updateEdge(file, NO, { to: 'du-describe-data' }));
    expect(moved).toMatchObject({ fromSide: 'left', toSide: 'left', labelAt: 30 });
    expect(moved.bends ?? moved.toShift).toBeUndefined();
    const turned = edgeOf(updateEdge(file, NO, { fromSide: 'right' }));
    expect(turned).toMatchObject({ fromSide: 'right', toSide: 'left', toShift: 20 });
    expect(turned.bends).toBeUndefined();
    // 라벨만 고치면 모양은 그대로
    expect(edgeOf(updateEdge(file, NO, { label: '모자람', fromSide: 'left', toSide: 'left' })).bends).toEqual([-40]);
    expect(edgeOf(reverseEdge(file, NO))).toMatchObject({ from: 'du-collect-initial-data', to: 'dec-data-ok', labelAt: 70 });
  });

  it('복사해 붙인 엣지는 꺾임 없이 자동으로 그립니다', () => {
    let file = addDecision(BASE, { parent: 'phase-ev', title: '가?', description: '', id: 'dec-a' }).file;
    file = addDecision(file, { parent: 'phase-ev', title: '나?', description: '', id: 'dec-b' }).file;
    file = setEdgeShape(addEdge(file, { type: 'branch', from: 'dec-a', to: 'dec-b', label: '예', id: 'b-a-yes' }).file, 'b-a-yes', SHAPE);
    const clip = { kind: 'dsl.roadmap.clip' as const, editor: '1.4.0', bundle: null, nodes: file.nodes.filter((node) => node.id === 'dec-a' || node.id === 'dec-b'), edges: [edgeOf(file, 'b-a-yes')] };
    const pasted = pasteClip(file, clip as never);
    const copy = pasted.file.edges.at(-1)!;
    expect(copy).toMatchObject({ from: 'dec-a-2', to: 'dec-b-2', fromSide: 'left', labelAt: 30 });
    expect(copy.bends).toBeUndefined();
  });

  it('끄는 동안의 그림과 저장한 뒤의 화면 데이터가 같습니다', () => {
    const before = siteView(BASE);
    for (const shape of [SHAPE, { fromSide: 'right', toSide: 'right' }, { labelAt: 80 }] as EdgeShape[]) {
      for (const id of [NO, 'f-ev-bu', 's-du-1']) {
        const after = siteView(setEdgeShape(BASE, id, shape)).edges.find((edge) => edge.id === id)!;
        expect(JSON.parse(JSON.stringify(withDraftShape(before, before.edges.find((edge) => edge.id === id)!, shape)))).toEqual(JSON.parse(JSON.stringify(after)));
      }
    }
  });

  it('라벨 자리와 전체 보기 범위가 고친 모양을 따릅니다', () => {
    const file = setEdgeShape(BASE, NO, { ...SHAPE, bends: [-900], labelAt: 50 });
    const site = siteView(file);
    const geometry = geometryOf(site, site.edges.find((edge) => edge.id === NO)!)!;
    expect(geometry.label.x).toBe(320 - 900);
    const view = buildRoadmapView(file, (id) => (kb.byId.get(id) ? { path: '', title: id, description: null, order: kb.byId.get(id)!.order, status: null, level: null, outputs: [], crispTask: null } : null));
    expect(view.bounds.x).toBeLessThanOrEqual(320 - 900);
  });
});
