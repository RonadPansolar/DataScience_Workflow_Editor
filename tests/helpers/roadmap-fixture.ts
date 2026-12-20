import { readFileSync } from 'node:fs';
import { buildKbIndex, type KbIndex } from '../../src/core/kb/kb-index.ts';
import { PHASE_INFO } from '../../src/core/roadmap/schema.ts';
import { roadmapSchema, type RoadmapFile } from '../../src/core/roadmap/schema.ts';

// 로드맵 편집기 시험의 표본(로드맵 편집기 정책안 22.3): samples/roadmap/base.json은 라이브러리 f1d89ff의 crisp-dm.json,
// CHANGELOG.md도 같은 커밋의 것입니다. 작업 단계 페이지는 로드맵의 작업 순서대로 order를 매긴 짧은 표본입니다(실제 라이브러리와 같은 순서).

export const BASE_TEXT = readFileSync(new URL('../../samples/roadmap/base.json', import.meta.url), 'utf8');
export const BASE_CHANGELOG = readFileSync(new URL('../../samples/roadmap/CHANGELOG.md', import.meta.url), 'utf8');
export const BASE: RoadmapFile = roadmapSchema.parse(JSON.parse(BASE_TEXT));

const FOLDER: Record<string, string> = {
  bu: 'business-understanding',
  du: 'data-understanding',
  dp: 'data-preparation',
  mo: 'modeling',
  ev: 'evaluation',
  de: 'deployment',
};

export function stepPath(id: string): string {
  return `content/kb/steps/${FOLDER[id.slice(0, 2)]}/${id}.mdx`;
}

export function stepText(id: string, phase: string, order: number): string {
  return `---\nid: ${id}\ntitle: ${id} 제목\ntype: step\ndescription: ${id} 설명입니다\nstatus: published\nlevel: beginner\nphase: ${phase}\norder: ${order}\ncrisp_task: Task\noutputs:\n  - 보고서\n---\n\n본문\n`;
}

/** 로드맵의 작업 순서로 order를 매긴 작업 단계 페이지와 단계 개요 페이지 */
export function fixtureTexts(file: RoadmapFile = BASE, orders: ReadonlyMap<string, number> = new Map()): { path: string; text: string }[] {
  const texts: { path: string; text: string }[] = [];
  for (const phase of file.nodes) {
    if (phase.type !== 'phase') continue;
    texts.push({
      path: `content/kb/steps/${FOLDER[phase.phase]}/index.mdx`,
      text: `---\nid: ${phase.id}\ntype: hub\nphase: ${phase.phase}\ntitle: ${PHASE_INFO[phase.phase].title}\ndescription: ${PHASE_INFO[phase.phase].title} 단계입니다\n---\n\n개요\n`,
    });
    file.nodes
      .filter((node) => node.type === 'task' && node.parent === phase.id)
      .forEach((node, i) => texts.push({ path: stepPath(node.id), text: stepText(node.id, phase.phase, orders.get(node.id) ?? i + 1) }));
  }
  return texts;
}

export function fixtureKb(file: RoadmapFile = BASE, orders: ReadonlyMap<string, number> = new Map()): KbIndex {
  return buildKbIndex(fixtureTexts(file, orders));
}
