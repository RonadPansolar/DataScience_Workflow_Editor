import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROADMAP_EDITOR_VERSION } from '../../src/core/roadmap/prepare.ts';
import { checkRoadmapRules } from '../../src/core/roadmap/rules.ts';
import { acceptEdge, acceptMove, acceptNode, edgeEndpoints, proposeEdgeId, proposeNodeId, readWorkerEdit } from '../../src/core/roadmap/worker-import.ts';
import { writeRoadmap } from '../../src/core/roadmap/write.ts';
import { BASE, fixtureKb } from '../helpers/roadmap-fixture.ts';
import pkg from '../../package.json' with { type: 'json' };

// 작업자 편집 가져오기(로드맵 편집기 정책안 24.6, 24.9의 6). 표본 파일은 라이브러리 사이트의 작업자 모드가 내보내는 모양
// (라이브러리 e2e/roadmap-worker.spec.ts의 DECISION_EDIT)과 같습니다.
const SAMPLE = readFileSync(new URL('../../samples/roadmap/worker-edit.dsl-roadmap-edit.json', import.meta.url), 'utf8');
const kb = fixtureKb();
const orderOf = (id: string) => kb.byId.get(id)?.order ?? null;

function read(text: string = SAMPLE) {
  const result = readWorkerEdit(text, 'worker.json', BASE, orderOf);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.value;
}

describe('작업자 편집 가져오기(24.6)', () => {
  it('로드맵 편집기 판은 공용 부품의 판(1.3.0)이고 편집기 웹앱의 판과 따로입니다(22.1, 24.7)', () => {
    expect(ROADMAP_EDITOR_VERSION).toBe('1.3.0');
    expect(pkg.version).toMatch(/^1\.\d+\.\d+$/);
    expect(pkg.version).not.toBe(ROADMAP_EDITOR_VERSION);
  });

  it('파일을 제안으로 만듭니다: 노드는 정본 id를 제안하고, 숨김은 참고로만', () => {
    const value = read();
    expect(value.versionDiffers).toBe(false);
    expect(value.newerEditor).toBe(false);
    expect(value.dropped).toEqual([]);
    expect(value.nodes.map((n) => [n.key, n.proposedId])).toEqual([['my-dec-1', 'dec-1']]);
    expect(value.edges.map((e) => e.key)).toEqual(['my-1', 'my-2', 'my-3']);
    expect(value.moves).toEqual([{ key: 'move:du-explore-data', id: 'du-explore-data', x: 40, y: 300 }]);
    expect(value.hidden).toEqual({ nodes: ['dp-integrate-data'], edges: ['f-de-bu'] });
  });

  it('my-dec-scope처럼 이름이 있으면 그 이름을, 겹치면 다른 id를 제안합니다', () => {
    const node = { id: 'my-dec-scope', type: 'decision' as const, parent: 'phase-bu', title: '범위', description: '' };
    expect(proposeNodeId(BASE, node)).toBe('dec-scope');
    expect(proposeNodeId(BASE, { ...node, id: 'my-dec-data-ok' })).toBe('dec-1');
    expect(proposeNodeId(BASE, { ...node, id: 'my-dec-2', title: 'Scope OK?' })).toBe('dec-scope-ok');
    expect(proposeNodeId(BASE, { ...node, id: 'my-deliv-1', type: 'deliverable' as never })).toBe('deliv-1');
  });

  it('판단 노드 하나를 받아들이면 정본 id로 바뀐 초안이 되고, 갈래까지 받아들이면 편집기 검사 오류가 없습니다(24.9의 6)', () => {
    const value = read();
    const node = value.nodes[0]!;
    let file = acceptNode(BASE, node, node.proposedId);
    const accepted = new Map([[node.key, node.proposedId]]);
    expect(file.nodes.find((n) => n.id === 'dec-1')).toEqual({ id: 'dec-1', type: 'decision', parent: 'phase-bu', title: '분석 범위가 정해졌나?', description: '목표와 데이터 범위를 확인합니다.' });
    const ids: string[] = [];
    for (const edge of value.edges) {
      const id = proposeEdgeId(file, edge.edge, accepted)!;
      ids.push(id);
      file = acceptEdge(file, edge, accepted, id);
    }
    expect(ids).toEqual(['s-bu-4', 'b-1-yes', 'b-1-no']);
    const result = checkRoadmapRules({ raw: JSON.parse(writeRoadmap(file, BASE)), base: BASE, kb });
    expect(result.issues.filter((issue) => issue.level === 'error')).toEqual([]);
    expect(result.issues.filter((issue) => issue.level === 'warning').map((issue) => issue.rule)).toEqual([]);
  });

  it('끝의 작업자 노드를 받아들이기 전에는 엣지를 받아들이지 않습니다', () => {
    const value = read();
    const branch = value.edges[1]!;
    expect(edgeEndpoints(branch.edge, new Map())).toEqual({ waitingFor: ['my-dec-1'] });
    expect(proposeEdgeId(BASE, branch.edge, new Map())).toBeNull();
    expect(() => acceptEdge(BASE, branch, new Map(), 'b-x-yes')).toThrow(/먼저 my-dec-1/);
  });

  it('자리 제안은 20에 맞춰 옮깁니다', () => {
    const file = acceptMove(BASE, read().moves[0]!);
    expect(file.nodes.find((n) => n.id === 'du-explore-data')).toMatchObject({ x: 40, y: 300 });
  });

  it('판이 다르면 다시 얹고 사라진 대상을 빼며, 더 새 편집기 판이면 알립니다', () => {
    const raw = JSON.parse(SAMPLE);
    raw.basedOn.roadmapVersion = 5;
    raw.editor = '9.0.0';
    raw.hidden.nodes.push('dp-gone');
    raw.edges.push({ id: 'my-4', type: 'branch', from: 'my-dec-1', to: 'du-gone', label: '다시' });
    const value = read(JSON.stringify(raw));
    expect(value.versionDiffers).toBe(true);
    expect(value.newerEditor).toBe(true);
    expect(value.dropped.map((d) => `${d.kind}:${d.id}`)).toEqual(['hidden-node:dp-gone', 'edge:my-4']);
  });

  it('스키마 오류, 다른 로드맵, 너무 큰 파일은 받지 않습니다', () => {
    const bad = (text: string) => readWorkerEdit(text, 'x.json', BASE, orderOf);
    expect(bad('{')).toMatchObject({ ok: false });
    expect(bad(JSON.stringify({ ...JSON.parse(SAMPLE), nodes: [{ id: 'dec-x', type: 'decision', parent: 'phase-bu', title: 'x', description: '' }] }))).toMatchObject({ ok: false });
    const other = bad(JSON.stringify({ ...JSON.parse(SAMPLE), basedOn: { roadmap: 'other', roadmapVersion: 1 } }));
    expect(other.ok ? [] : other.errors.join()).toMatch(/다른 로드맵/);
    expect(bad(' '.repeat(1024 * 1024 + 1))).toMatchObject({ ok: false });
  });

  it('작업자가 고친 화살표 모양은 받아들인 엣지에 그대로 들어옵니다(5.2, 24.4)', () => {
    const sample = JSON.parse(SAMPLE) as { edges: Record<string, unknown>[] };
    const shape = { fromSide: 'left', toSide: 'left', bends: [-40], toShift: -10, labelAt: 30 };
    sample.edges = sample.edges.map((edge) => (edge.id === 'my-3' ? { ...edge, ...shape } : edge));
    const value = read(JSON.stringify(sample));
    const node = value.nodes[0]!;
    const accepted = new Map([[node.key, node.proposedId]]);
    let file = acceptNode(BASE, node, node.proposedId);
    for (const edge of value.edges) file = acceptEdge(file, edge, accepted, proposeEdgeId(file, edge.edge, accepted)!);
    expect(file.edges.find((edge) => edge.id === 'b-1-no')).toMatchObject(shape);
    expect(file.edges.find((edge) => edge.id === 'b-1-yes')).not.toHaveProperty('bends');
    expect(checkRoadmapRules({ raw: file, base: BASE, kb }).issues.filter((issue) => issue.level === 'error')).toEqual([]);
  });
});
