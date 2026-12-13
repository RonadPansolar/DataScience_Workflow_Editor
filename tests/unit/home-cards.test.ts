import { describe, expect, it } from 'vitest';
import { archiveReminder, ARCHIVE_REMIND_MS, describeSaveStatus, NO_DRAFTS } from '../../src/app/save-status.ts';
import { buildKbIndex } from '../../src/core/kb/kb-index.ts';
import { librarySiteUrl, summarizeKb } from '../../src/core/kb/summary.ts';
import { checkRoadmap } from '../../src/core/roadmap/checks.ts';
import { roadmapOverview } from '../../src/core/roadmap/overview.ts';
import { roadmapSchema } from '../../src/core/roadmap/schema.ts';
import { buildRoadmapView, type PageInfo } from '../../src/core/roadmap/view.ts';
import { roundProgress } from '../../src/tips/rotation.ts';
import { FIXTURE_ROADMAP } from '../helpers/fixture-library.ts';

function page(path: string, front: string, body = ''): { path: string; text: string } {
  return { path, text: `---\n${front}\n---\n\n${body}` };
}

describe('데이터베이스 구조 요약', () => {
  const files = [
    page('content/kb/index.mdx', 'id: kb\ntype: hub\ntitle: 지식 베이스\nstatus: published'),
    page('content/kb/steps/index.mdx', 'id: steps\ntype: hub\ntitle: 작업 단계\nstatus: published'),
    page('content/kb/steps/bu/bu-goal.mdx', 'id: bu-goal\ntype: step\ntitle: 목표 정하기\nstatus: draft\nphase: bu\norder: 1'),
    page('content/kb/steps/du/du-collect.mdx', 'id: du-collect\ntype: step\ntitle: 데이터 모으기\nstatus: published\nphase: du\norder: 1\ntheories:\n  - data-types\n  - missing-theory'),
    page('content/kb/steps/du/du-old.mdx', 'id: du-old\ntype: step\ntitle: 옛 작업\nstatus: deprecated\nphase: du\norder: 9\nreplaced_by: du-collect'),
    page('content/kb/theory/data-types.mdx', 'id: data-types\ntype: theory\ntitle: 데이터 유형\nstatus: review', '[[du-collect]]와 ![[du-collect#summary]], [[nowhere]]\n'),
    page('content/kb/theory/draft-theory.mdx', 'id: draft-theory\ntype: theory\ntitle: 쓰는 중인 이론\nstatus: draft'),
    page('content/kb/glossary/term-x.mdx', 'id: term-x\ntype: term\ntitle: 용어 X'),
    { path: 'content/kb/broken.mdx', text: '---\nid: broken\n' },
    page('templates/theory.mdx', 'id:\ntype: theory'),
  ];
  const summary = summarizeKb(buildKbIndex(files));

  it('본문·개요·템플릿을 나눠 셉니다', () => {
    expect(summary.total).toBe(9);
    expect(summary.hubs).toBe(2);
    expect(summary.body).toBe(7);
    expect(summary.templates).toBe(1);
  });

  it('작성 현황은 사이트 보드처럼 개요와 폐기 예정을 빼고 상태별로 셉니다', () => {
    expect(summary.board).toEqual({ draft: 2, review: 1, published: 1 });
    // 제목 차례(목표 정하기 → 쓰는 중인 이론)
    expect(summary.boardPages.draft.map((item) => item.id)).toEqual(['bu-goal', 'draft-theory']);
    expect(summary.deprecated.map((item) => item.id)).toEqual(['du-old']);
    // 상태가 없는 용어와 속성 블록이 깨진 페이지
    expect(summary.unknownStatus.map((item) => item.id).sort()).toEqual(['broken', 'term-x']);
  });

  it('컬렉션 목록 수는 작업 단계만 작성 중을 넣고, 나머지는 공개·검수 중만 셉니다', () => {
    const step = summary.collections.find((item) => item.type === 'step')!;
    expect(step).toMatchObject({ total: 3, listed: 2, byStatus: { draft: 1, published: 1, deprecated: 1, review: 0, none: 0 } });
    expect(step.pages.map((item) => item.id)).toEqual(['bu-goal', 'du-collect', 'du-old']);
    const theory = summary.collections.find((item) => item.type === 'theory')!;
    expect(theory).toMatchObject({ total: 2, listed: 1 });
    const term = summary.collections.find((item) => item.type === 'term')!;
    expect(term).toMatchObject({ total: 1, listed: 0, byStatus: { none: 1 } });
  });

  it('작업 단계는 CRISP-DM 단계별로 폐기 예정을 빼고 셉니다', () => {
    expect(summary.phases.map((item) => [item.phase, item.total])).toEqual([
      ['bu', 1],
      ['du', 1],
      ['dp', 0],
      ['mo', 0],
      ['ev', 0],
      ['de', 0],
    ]);
  });

  it('관계 속성, 본문 링크와 삽입, 찾지 못한 대상과 깨진 속성 블록을 셉니다', () => {
    expect(summary.links).toEqual({
      relations: 2,
      relationsMissing: 1,
      links: 2,
      embeds: 1,
      unresolved: 1,
      frontMatterErrors: 1,
      untyped: 1,
    });
  });

  it('사이트 주소는 GitHub Pages 프로젝트 사이트의 기본 주소입니다', () => {
    expect(librarySiteUrl({ owner: 'RonadPansolar', name: 'DataScience_Workflow_Library' })).toBe(
      'https://ronadpansolar.github.io/DataScience_Workflow_Library/',
    );
  });
});

describe('로드맵 개요(단계 블록)', () => {
  const roadmap = roadmapSchema.parse(FIXTURE_ROADMAP);
  const pages = new Map<string, PageInfo>([
    [
      'du-explore-data',
      { path: 'content/kb/steps/du/du-explore-data.mdx', title: '데이터 탐색', description: null, order: 3, status: 'draft', level: null, outputs: [], crispTask: null },
    ],
  ]);
  const view = buildRoadmapView(roadmap, (id) => pages.get(id) ?? null);
  const problems = checkRoadmap(roadmap, (id) => pages.has(id));
  const overview = roadmapOverview(view, problems);

  it('단계마다 작업·판단 수와 문제 수, 문제 노드의 점을 셉니다', () => {
    expect(overview.version).toBe(1);
    expect(overview.phases.map((item) => [item.phase, item.order, item.tasks, item.decisions, item.draftTasks, item.problems])).toEqual([
      ['bu', 1, 1, 0, 0, 1],
      ['du', 2, 1, 1, 1, 0],
    ]);
    const dot = overview.phases[0]!.dots[0]!;
    expect(dot.id).toBe('bu-goal');
    expect(dot.x).toBeGreaterThan(0);
    expect(dot.x).toBeLessThan(1);
    expect(dot.y).toBeLessThan(0.5);
    expect(overview.errors).toBe(1);
    expect(overview.unplaced).toBe(0);
  });

  it('서로 다른 단계를 잇는 엣지를 단계 쌍마다 하나로 모읍니다', () => {
    expect(overview.links).toEqual([
      { from: 'bu', to: 'du', direction: 'forward', edges: ['p-bu-du'], feedback: false },
      { from: 'du', to: 'bu', direction: 'back', edges: ['b-yes', 'f-du-bu'], feedback: true },
    ]);
    expect(overview.nodes).toBe(5);
    expect(overview.edges).toBe(5);
  });
});

describe('작업 보관 알림', () => {
  const now = Date.parse('2026-12-20T09:00:00Z');
  const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();

  it('내보내지 않은 초안이 없으면 권하지 않습니다', () => {
    expect(archiveReminder(NO_DRAFTS, null, now)).toEqual({ due: false, unexported: 0, daysSinceExport: null });
    expect(archiveReminder(NO_DRAFTS, daysAgo(30), now)).toMatchObject({ due: false, daysSinceExport: 30 });
  });

  it('초안이 있고 마지막 작업 보관 파일이 7일보다 오래되면 권합니다', () => {
    const drafts = { unexported: 2, oldestAt: daysAgo(1) };
    expect(archiveReminder(drafts, daysAgo(6), now).due).toBe(false);
    expect(archiveReminder(drafts, new Date(now - ARCHIVE_REMIND_MS).toISOString(), now).due).toBe(false);
    expect(archiveReminder(drafts, daysAgo(8), now)).toEqual({ due: true, unexported: 2, daysSinceExport: 8 });
  });

  it('한 번도 내보낸 적이 없으면 가장 오래된 초안부터 7일을 잽니다', () => {
    expect(archiveReminder({ unexported: 1, oldestAt: daysAgo(3) }, null, now).due).toBe(false);
    expect(archiveReminder({ unexported: 1, oldestAt: daysAgo(9) }, null, now).due).toBe(true);
    expect(archiveReminder({ unexported: 1, oldestAt: null }, null, now).due).toBe(false);
  });

  it('저장 상태는 저장소 오류, 임시 저장소, 알림, 영구 저장 차례로 보입니다', () => {
    const base = { ready: true, dbError: null, lastArchiveExportAt: null, drafts: NO_DRAFTS };
    const persisted = { supported: true, persisted: true, usage: 10, quota: 100 };
    expect(describeSaveStatus({ ...base, dbError: 'QuotaExceededError', storage: persisted }, now)).toMatchObject({ tone: 'error', icon: '⊗' });
    expect(describeSaveStatus({ ...base, ready: false, storage: null }, now)).toMatchObject({ tone: 'pending' });
    expect(describeSaveStatus({ ...base, storage: { ...persisted, persisted: false } }, now)).toMatchObject({ tone: 'warn', label: '임시 저장소' });
    expect(describeSaveStatus({ ...base, storage: persisted }, now)).toMatchObject({ tone: 'ok', label: '영구 저장' });
    expect(describeSaveStatus({ ...base, storage: { ...persisted, persisted: null } }, now)).toMatchObject({ tone: 'ok', label: '브라우저 저장소' });
    const due = describeSaveStatus({ ...base, storage: persisted, drafts: { unexported: 3, oldestAt: daysAgo(10) } }, now);
    expect(due).toMatchObject({ tone: 'warn', icon: '▲', label: '작업 보관 파일을 내보낼 때', reminder: { due: true } });
    expect(due.detail).toContain('초안 3개');
  });
});

describe('토막상식 한 바퀴', () => {
  it('이번 바퀴에서 본 글과 남은 글, 겹친 글을 셉니다', () => {
    expect(roundProgress({ v: 1, order: ['a', 'b', 'c'], index: -1, round: 1 })).toEqual({ seen: [], remaining: 3, repeated: [] });
    expect(roundProgress({ v: 1, order: ['a', 'b', 'c'], index: 1, round: 2 })).toEqual({ seen: ['a', 'b'], remaining: 1, repeated: [] });
    expect(roundProgress({ v: 1, order: ['a', 'b', 'a'], index: 2, round: 1 }).repeated).toEqual(['a']);
  });
});
