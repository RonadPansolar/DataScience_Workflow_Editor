import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changelogLine, decideVersion, roadmapChanges, roadmapCommitMessage } from '../../src/core/roadmap/changes.ts';
import { addDecision, addDeliverable, addEdge, clearLayout, moveNode, removeEdge, removeNode, reorderTasks, suggestEdgeId, updateEdge, updateNode } from '../../src/core/roadmap/edit.ts';
import { appendChangelogRow, changelogEntry, setOrderLine } from '../../src/core/roadmap/files.ts';
import { allowedEdgeTypes, checkRoadmapRules, connectReason, formatIssue } from '../../src/core/roadmap/rules.ts';
import type { RoadmapFile } from '../../src/core/roadmap/schema.ts';
import { writeRoadmap } from '../../src/core/roadmap/write.ts';
import { BASE, BASE_CHANGELOG, BASE_TEXT, fixtureKb, stepText } from '../helpers/roadmap-fixture.ts';

const kb = fixtureKb();
const check = (file: unknown, extra: Partial<Parameters<typeof checkRoadmapRules>[0]> = {}) => checkRoadmapRules({ raw: file, base: BASE, kb, ...extra });
const rules = (file: unknown, extra: Partial<Parameters<typeof checkRoadmapRules>[0]> = {}) => check(file, extra).issues.map((issue) => `${issue.level}:${issue.rule}`);

/** 판단 하나와 갈래 둘(22.4의 2) */
function withEvalDecision(file: RoadmapFile = BASE): RoadmapFile {
  let next = addDecision(file, { parent: 'phase-ev', title: '평가 결과를 받아들이는가?', description: '성공 기준과 견줘 판단합니다.', id: 'dec-eval-ok' }).file;
  next = addEdge(next, { type: 'branch', from: 'dec-eval-ok', to: 'phase-de', label: '예' }).file;
  next = addEdge(next, { type: 'branch', from: 'dec-eval-ok', to: 'ev-evaluate-results', label: '아니오' }).file;
  next = addEdge(next, { type: 'sequence', from: 'ev-determine-next-steps', to: 'dec-eval-ok' }).file;
  return next;
}

describe('JSON 쓰기 규칙(정책안 21.2)', () => {
  it('main의 crisp-dm.json을 읽어 그대로 쓰면 바이트가 같습니다(22.2 왕복)', () => {
    expect(writeRoadmap(BASE)).toBe(BASE_TEXT);
  });

  it('새 판단은 그 단계 묶음의 마지막 판단 뒤, 새 엣지는 출발 단계 묶음의 같은 종류 뒤에 들어가고 나머지 줄은 그대로입니다', () => {
    const next = withEvalDecision();
    const text = writeRoadmap(next, BASE);
    const before = BASE_TEXT.split('\n');
    const after = text.split('\n');
    // 지운 줄은 없고 더한 줄만 있음
    expect(before.every((line) => after.includes(line))).toBe(true);
    expect(text).toContain('    { "id": "ev-determine-next-steps", "type": "task", "parent": "phase-ev" },\n    {\n      "id": "dec-eval-ok",\n      "type": "decision",\n      "parent": "phase-ev",');
    expect(text).toContain('    { "id": "s-ev-2", "type": "sequence", "from": "ev-review-process", "to": "ev-determine-next-steps" },\n    { "id": "s-ev-3", "type": "sequence", "from": "ev-determine-next-steps", "to": "dec-eval-ok" },\n    { "id": "b-eval-ok-yes"');
    expect(text).toContain('"label": "아니오" },\n    { "id": "p-ev-de"');
    // 다시 읽어 쓰면 같음
    expect(writeRoadmap(JSON.parse(text), JSON.parse(text))).toBe(text);
  });

  it('값이 없는 필드는 쓰지 않고, 좌표는 한 줄 노드 끝에 둡니다', () => {
    const moved = moveNode(updateNode(BASE, 'dp-integrate-data', { optional: false }), 'du-explore-data', 41, 299);
    const text = writeRoadmap(moved, BASE);
    expect(text).toContain('{ "id": "du-explore-data", "type": "task", "parent": "phase-du", "x": 40, "y": 300 }');
    expect(text).toContain('{ "id": "dp-integrate-data", "type": "task", "parent": "phase-dp" }');
    expect(writeRoadmap(clearLayout(moved, 'phase-du'), BASE)).toContain('{ "id": "du-explore-data", "type": "task", "parent": "phase-du" }');
  });

  it('노드를 지우면 닿은 엣지를 함께 지우고, 비게 된 묶음의 빈 줄도 지웁니다', () => {
    const { file, removedEdges } = removeNode(withEvalDecision(), 'dec-eval-ok');
    expect(removedEdges.sort()).toEqual(['b-eval-ok-no', 'b-eval-ok-yes', 's-ev-3']);
    expect(writeRoadmap(file, BASE)).toBe(BASE_TEXT);
    const noDeliverables = removeNode(removeNode(BASE, 'deliv-final-report').file, 'deliv-deployed-model').file;
    expect(writeRoadmap(noDeliverables, BASE)).not.toMatch(/\n\n {2}\]/);
  });

  it('단계·작업 노드는 지우거나 바꿀 수 없습니다(구조 잠금)', () => {
    expect(() => removeNode(BASE, 'du-explore-data')).toThrow(/구조 잠금/);
    expect(() => updateNode(BASE, 'phase-du', { title: '새 이름' })).toThrow(/설명만/);
    expect(() => updateNode(BASE, 'du-explore-data', { title: '새 제목' })).toThrow(/데이터베이스 편집기/);
  });
});

describe('편집기 검사(정책안 12.4)', () => {
  it('main의 로드맵은 문제가 없습니다', () => {
    expect(rules(BASE)).toEqual([]);
  });

  const cases = JSON.parse(readFileSync(new URL('../../samples/roadmap/repository-cases.json', import.meta.url), 'utf8')) as {
    name: string;
    ops: { op: string; id?: string; field?: string; value?: unknown; node?: Record<string, unknown>; edge?: Record<string, unknown> }[];
  }[];
  it.each(cases.map((item) => [item.name, item] as const))('저장소 검사 조건을 편집기가 먼저 잡습니다(12.6, 22.4의 4): %s', (name, item) => {
    const file = structuredClone(BASE) as unknown as { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] };
    const orders = new Map<string, number>();
    for (const op of item.ops) {
      const set = (target: Record<string, unknown> | undefined) => {
        if (!target) throw new Error(`표본의 대상 ${op.id}가 없습니다`);
        if (op.value === null) delete target[op.field!];
        else target[op.field!] = op.value;
      };
      if (op.op === 'node.set') set(file.nodes.find((node) => node.id === op.id));
      if (op.op === 'node.add') file.nodes.push(op.node!);
      if (op.op === 'node.remove') file.nodes = file.nodes.filter((node) => node.id !== op.id);
      if (op.op === 'edge.set') set(file.edges.find((edge) => edge.id === op.id));
      if (op.op === 'edge.add') file.edges.push(op.edge!);
      if (op.op === 'edge.remove') file.edges = file.edges.filter((edge) => edge.id !== op.id);
      if (op.op === 'page.set') orders.set(op.id!, op.value as number);
    }
    const rule = name.split(' ')[0]!;
    const found = checkRoadmapRules({ raw: file, base: BASE, kb: fixtureKb(BASE, orders) }).issues;
    expect(found.some((issue) => issue.rule === rule && issue.level === (rule === 'E-7' ? 'warning' : 'error'))).toBe(true);
  });

  it('구조 잠금(N-4), 판단 parent(N-6), 겹친 갈래 라벨(N-9)', () => {
    const removedTask = { ...BASE, nodes: BASE.nodes.filter((node) => node.id !== 'du-explore-data') };
    expect(rules(removedTask)).toContain('error:N-4');
    const addedTask = { ...BASE, nodes: [...BASE.nodes, { id: 'du-extra', type: 'task' as const, parent: 'phase-du' }] };
    expect(rules(addedTask)).toContain('error:N-4');
    const renamedPhase = updateNodeRaw(BASE, 'phase-du', { title: '이해' });
    expect(rules(renamedPhase)).toContain('error:N-4');
    const badParent = updateNodeRaw(BASE, 'dec-data-ok', { parent: 'du-explore-data' });
    expect(rules(badParent)).toContain('error:N-6');
    const dupLabel = updateEdge(BASE, 'b-data-no', { label: '예' });
    expect(rules(dupLabel)).toContain('error:N-9');
  });

  it('최종 산출물(N-10), 글자 필드(N-11), 새 id 형식(N-12, E-9), 개요 설명(N-13)', () => {
    const lonely = addDeliverable(BASE, { title: '대시보드', description: '운영 대시보드입니다.', id: 'deliv-dashboard', x: 1840, y: 740 }).file;
    expect(rules(lonely)).toContain('warning:N-10');
    const markdown = updateNode(BASE, 'dec-data-ok', { description: '**굵게** 쓴 설명' });
    expect(rules(markdown)).toContain('warning:N-11');
    const oddId = addDecision(BASE, { parent: 'phase-ev', title: '판단', description: '설명', id: 'judge-1' }).file;
    expect(rules(oddId)).toContain('warning:N-12');
    const oddEdge = addEdge(BASE, { type: 'sequence', from: 'ev-evaluate-results', to: 'ev-determine-next-steps', id: 'go-next' }).file;
    expect(rules(oddEdge)).toContain('warning:E-9');
    const described = updateNode(BASE, 'phase-du', { description: '다른 설명' });
    expect(rules(described)).toContain('notice:N-13');
  });

  it('엣지 끝점(E-2), 겹침(E-3), 방향(E-4), 라벨(E-5, E-8)', () => {
    expect(rules(addEdge(BASE, { type: 'branch', from: 'du-explore-data', to: 'du-describe-data', label: '예', id: 'b-x-yes' }).file)).toContain('error:E-2');
    expect(rules(addEdge(BASE, { type: 'sequence', from: 'phase-bu', to: 'phase-dp', id: 'p-bu-dp' }).file)).toContain('error:E-2');
    expect(rules(addEdge(BASE, { type: 'sequence', from: 'du-collect-initial-data', to: 'du-describe-data', id: 's-du-9' }).file)).toContain('error:E-3');
    expect(rules(addEdge(BASE, { type: 'feedback', from: 'phase-bu', to: 'phase-ev', label: '앞으로', id: 'f-bu-ev' }).file)).toContain('error:E-4');
    expect(rules(addEdge(BASE, { type: 'feedback', from: 'du-describe-data', to: 'du-explore-data', label: '다시', id: 'f-x' }).file)).toContain('error:E-4');
    const noLabel = updateEdge(BASE, 'b-data-no', { label: null });
    expect(rules(noLabel)).toContain('error:E-5');
    expect(rules(updateEdge(BASE, 'f-du-bu', { label: null }))).toContain('warning:E-8');
    expect(rules(updateEdge(BASE, 's-du-1', { label: '다음' }))).toContain('warning:E-8');
    expect(rules(updateEdge(BASE, 'f-du-bu', { label: '아주 긴 라벨은 열다섯 글자를 넘습니다' }))).toContain('warning:E-8');
  });

  it('배치(G-3 상자 겹침, G-4 최종 산출물, G-5 화면 순서와 order)', () => {
    expect(rules(moveNode(BASE, 'phase-du', 200, 0))).toContain('error:G-3');
    expect(rules(moveNode(BASE, 'deliv-final-report', 1600, 100))).toContain('error:G-4');
    const crossed = moveNode(BASE, 'du-collect-initial-data', 20, 540);
    const g5 = rules(moveNode(crossed, 'dec-data-ok', 20, 660));
    expect(g5).toContain('warning:G-5');
  });

  it('판(H-1, H-2), CHANGELOG(H-3), 로드맵 Pull Request(H-4), 확장 데이터(H-5), 알림(H-6, H-7)', () => {
    const next = withEvalDecision();
    expect(rules({ ...next, version: 1 }, { prepared: true, changelog: BASE_CHANGELOG })).toContain('error:H-1');
    expect(rules({ ...next, version: 2 }, { prepared: true, changelog: BASE_CHANGELOG })).toContain('error:H-3');
    const withRow = appendChangelogRow(BASE_CHANGELOG, 2, '2026-12-20', '판단 dec-eval-ok 추가')!;
    expect(rules({ ...next, version: 2 }, { prepared: true, changelog: withRow }).filter((rule) => rule.startsWith('error'))).toEqual([]);
    expect(rules({ ...BASE, version: 2 })).toContain('warning:H-2');
    expect(rules({ ...next, version: 2 }, { prepared: true, changelog: withRow, openPullRequests: [{ number: 9, url: 'https://github.com/x/y/pull/9', title: '로드맵' }] })).toContain('error:H-4');
    expect(rules({ ...next, version: 2 }, { prepared: true, changelog: withRow, openPullRequests: null })).toContain('notice:H-4');
    const slots = { ...BASE, nodes: BASE.nodes.map((node) => (node.id === 'mo-build-model' ? { ...node, slots: [{ id: 'algorithm' }] } : node)) };
    expect(rules(slots)).toContain('error:H-5');
    const issues = check(next).issues;
    expect(issues.find((issue) => issue.rule === 'H-6')?.message).toMatch(/임시 편집이 초기화/);
    expect(issues.filter((issue) => issue.rule === 'H-7').map((issue) => issue.target)).toEqual(['ev-determine-next-steps', 'ev-evaluate-results']);
  });

  it('메시지는 [규칙 번호] 위치 내용 — 빠른 고침 모양입니다(12.7)', () => {
    const issue = check(updateEdge(BASE, 'b-data-no', { label: null })).issues.find((item) => item.rule === 'E-5')!;
    expect(formatIssue(issue)).toBe('[E-5] b-data-no branch 엣지에 라벨이 없습니다 — 라벨 입력');
  });
});

describe('판과 변경 기록(정책안 11절)', () => {
  it('판단 하나와 갈래 둘을 더하면 판이 2가 되고 CHANGELOG 한 줄 초안과 커밋 메시지가 생깁니다', () => {
    const next = withEvalDecision();
    const changes = roadmapChanges(BASE, next);
    expect(decideVersion(BASE, changes)).toBe(2);
    expect(changelogLine(BASE, next, changes)).toBe('판단 dec-eval-ok 추가, branch 2개 추가, sequence 1개 추가');
    expect(roadmapCommitMessage({ version: 2, changes, reordered: [], summary: 'eval-decision', roadmapEditor: '1.0.0', converter: null })).toBe(
      'roadmap: v2 eval-decision\n\n- add dec-eval-ok\n- add b-eval-ok-yes\n- add b-eval-ok-no\n- add s-ev-3\n\nRoadmap-Editor: 1.0.0',
    );
  });

  it('제목·설명·라벨만 바꾸면 판이 오르지 않고, 좌표·선택 작업은 판이 오릅니다(11.1)', () => {
    const text = updateEdge(updateNode(BASE, 'dec-data-ok', { title: '데이터가 충분한가?' }), 'f-du-bu', { label: '목표 다시' });
    expect(decideVersion(BASE, roadmapChanges(BASE, text))).toBe(1);
    expect(decideVersion(BASE, roadmapChanges(BASE, moveNode(BASE, 'dec-data-ok', 20, 540)))).toBe(2);
    expect(decideVersion(BASE, roadmapChanges(BASE, updateNode(BASE, 'du-explore-data', { optional: true })))).toBe(2);
    expect(changelogLine(BASE, moveNode(BASE, 'du-explore-data', 40, 300), roadmapChanges(BASE, moveNode(BASE, 'du-explore-data', 40, 300)))).toBe('데이터 이해 단계 배치 변경');
  });

  it('CHANGELOG 판 표의 맨 아래에 한 줄을 더하고, | 는 \\|로 씁니다(21.2의 8)', () => {
    const text = appendChangelogRow(BASE_CHANGELOG, 2, '2026-12-20', '판단 dec-eval-ok 추가 | 갈래 2개')!;
    expect(text.endsWith('| 2 | 2026-12-20 | 판단 dec-eval-ok 추가 \\| 갈래 2개 |\n')).toBe(true);
    expect(text.split('\n').length).toBe(BASE_CHANGELOG.split('\n').length + 1);
    expect(changelogEntry(text, 2)).toBe('판단 dec-eval-ok 추가 | 갈래 2개');
    expect(appendChangelogRow(text, 2, '2026-12-21', '다시')!.match(/^\| 2 \|/gm)).toHaveLength(1);
  });
});

describe('작업 순서 바꾸기(정책안 4.2)', () => {
  const orderOf = (id: string) => ({ 'du-collect-initial-data': 1, 'du-describe-data': 2, 'du-explore-data': 3, 'du-verify-data-quality': 4 })[id] ?? null;

  it('바뀐 작업의 order를 1부터 다시 매기고, sequence 엣지를 새 순서로 다시 잇는 안을 냅니다', () => {
    const plan = reorderTasks(BASE, 'phase-du', ['du-collect-initial-data', 'du-explore-data', 'du-describe-data', 'du-verify-data-quality'], orderOf);
    expect([...plan.orders]).toEqual([
      ['du-explore-data', 2],
      ['du-describe-data', 3],
    ]);
    const edges = plan.rewired!.edges.filter((edge) => /^s-du-/.test(edge.id)).map((edge) => `${edge.id}:${edge.from}>${edge.to}`);
    expect(edges).toEqual([
      's-du-1:du-collect-initial-data>du-explore-data',
      's-du-2:du-explore-data>du-describe-data',
      's-du-3:du-describe-data>du-verify-data-quality',
      's-du-4:du-verify-data-quality>dec-data-ok',
    ]);
    // 엣지를 다시 이으면 판이 오름
    expect(decideVersion(BASE, roadmapChanges(BASE, plan.rewired!))).toBe(2);
  });

  it('마지막 작업이 바뀌면 판단으로 가는 sequence도 새 마지막 작업에서 나갑니다', () => {
    const plan = reorderTasks(BASE, 'phase-du', ['du-collect-initial-data', 'du-describe-data', 'du-verify-data-quality', 'du-explore-data'], orderOf);
    expect(plan.rewired!.edges.find((edge) => edge.id === 's-du-4')).toMatchObject({ from: 'du-explore-data', to: 'dec-data-ok' });
    expect(rules(plan.rewired!)).not.toContain('error:E-6');
  });

  it('작업 단계 페이지는 order 줄만 바뀌고 나머지 바이트는 그대로입니다(21.2의 10)', () => {
    const text = stepText('du-explore-data', 'du', 3).replace('\n', '\r\n');
    const next = setOrderLine(text, 2)!;
    expect(next).toBe(text.replace('order: 3', 'order: 2'));
    expect(setOrderLine('본문만 있음', 2)).toBeNull();
  });

  it('엣지 id는 5.2 형식으로 제안합니다', () => {
    expect(suggestEdgeId(BASE, { type: 'feedback', from: 'phase-mo', to: 'phase-du' })).toBe('f-mo-du');
    expect(suggestEdgeId(BASE, { type: 'feedback', from: 'phase-du', to: 'phase-bu' })).toBe('f-du-bu-2');
    expect(suggestEdgeId(BASE, { type: 'sequence', from: 'phase-de', to: 'deliv-final-report' })).toBe('d-final-report');
    expect(suggestEdgeId(BASE, { type: 'sequence', from: 'ev-review-process', to: 'ev-determine-next-steps' })).toBe('s-ev-3');
    expect(suggestEdgeId(removeEdge(BASE, 's-ev-1'), { type: 'sequence', from: 'ev-evaluate-results', to: 'ev-review-process' })).toBe('s-ev-1');
  });
});

function updateNodeRaw(file: RoadmapFile, id: string, patch: Record<string, unknown>): RoadmapFile {
  return { ...file, nodes: file.nodes.map((node) => (node.id === id ? ({ ...node, ...patch } as typeof node) : node)) };
}

describe('잇기 도구의 엣지 종류(정책안 5.1, 16.3)', () => {
  const orderOf = (id: string) => ({ 'du-collect-initial-data': 1, 'du-describe-data': 2, 'du-explore-data': 3, 'du-verify-data-quality': 4 })[id] ?? null;
  it('판단에서 나가는 엣지는 갈래만', () => {
    expect(allowedEdgeTypes(BASE, 'dec-data-ok', 'du-explore-data', orderOf)).toEqual(['branch']);
    expect(allowedEdgeTypes(BASE, 'dec-data-ok', 'phase-mo', orderOf)).toEqual(['branch']);
  });
  it('같은 단계의 작업: 앞으로는 진행, 뒤로는 되돌아가기', () => {
    expect(allowedEdgeTypes(BASE, 'du-describe-data', 'du-verify-data-quality', orderOf)).toEqual(['sequence']);
    expect(allowedEdgeTypes(BASE, 'du-verify-data-quality', 'du-describe-data', orderOf)).toEqual(['feedback']);
  });
  it('다른 단계의 작업끼리, 같은 노드, 이미 있는 엣지는 이을 수 없고 까닭을 알립니다', () => {
    expect(allowedEdgeTypes(BASE, 'du-describe-data', 'dp-clean-data', orderOf)).toEqual([]);
    expect(connectReason(BASE, 'du-describe-data', 'dp-clean-data', orderOf)).toContain('E-2');
    expect(connectReason(BASE, 'dec-data-ok', 'dec-data-ok', orderOf)).toContain('E-3');
    const existing = BASE.edges.find((edge) => edge.type === 'branch')!;
    expect(allowedEdgeTypes(BASE, existing.from, existing.to, orderOf)).not.toContain('branch');
  });
  it('단계 사이: 다음 단계로 진행, 앞 단계로 되돌아가기', () => {
    expect(allowedEdgeTypes(BASE, 'phase-mo', 'phase-du', orderOf)).toEqual(BASE.edges.some((edge) => edge.type === 'feedback' && edge.from === 'phase-mo' && edge.to === 'phase-du') ? [] : ['feedback']);
    expect(allowedEdgeTypes(BASE, 'phase-du', 'phase-mo', orderOf)).toEqual([]);
  });
});

describe('복사와 붙여넣기(정책안 15.7)', async () => {
  const { copySelection, pasteClip, readClip } = await import('../../src/core/roadmap/clip.ts');
  it('판단·최종 산출물과 그 사이 엣지만 복사하고, 단계·작업은 건너뜀', () => {
    const { clip, skipped } = copySelection(BASE, ['dec-data-ok', 'du-explore-data', 'deliv-final-report'], '1.2.0', null);
    expect(skipped).toEqual(['du-explore-data']);
    expect(clip!.nodes.map((node) => node.id)).toEqual(['dec-data-ok', 'deliv-final-report']);
    expect(readClip(JSON.stringify(clip))).toEqual(clip);
    expect(readClip('{"kind":"other"}')).toBeNull();
  });
  it('붙이면 새 id(-2)를 받고 편집기 검사의 id 겹침(N-2)이 없음', () => {
    const { clip } = copySelection(BASE, ['dec-data-ok'], '1.2.0', null);
    const { file, ids } = pasteClip(BASE, clip!);
    expect(ids).toEqual(['dec-data-ok-2']);
    const again = pasteClip(file, clip!);
    expect(again.ids).toEqual(['dec-data-ok-3']);
    const issues = checkRoadmapRules({ raw: JSON.parse(writeRoadmap(again.file)), base: BASE, kb: fixtureKb() }).issues;
    expect(issues.filter((issue) => issue.rule === 'N-2')).toEqual([]);
  });
});

describe('규칙 설명 도움말(정책안 20.4, 22.4의 10)', () => {
  it('편집기 검사와 저장소 검사가 쓰는 규칙 번호마다 도움말 제목이 있음', () => {
    const help = readFileSync('help/roadmap/02-rules.md', 'utf8');
    const headings = new Set([...help.matchAll(/^### ([NEGH]-\d+)$/gm)].map((match) => match[1]));
    const used = new Set(
      [readFileSync('src/core/roadmap/rules.ts', 'utf8'), readFileSync('vendor/dsl/validate/src/roadmap.ts', 'utf8')].flatMap((text) => [...text.matchAll(/'([NEGH]-\d+)'/g)].map((match) => match[1])),
    );
    expect([...used].filter((code) => !headings.has(code))).toEqual([]);
  });
});
