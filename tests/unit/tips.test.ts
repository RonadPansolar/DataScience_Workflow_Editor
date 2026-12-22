import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTipsFile, type TipsFile } from '../../src/tips/schema.ts';

const raw = JSON.parse(readFileSync('data/tips.json', 'utf8')) as TipsFile;

function clone(): TipsFile {
  return structuredClone(raw);
}

describe('오늘의 토막상식(data/tips.json)', () => {
  it('스키마를 지나고, 6분야에 10개씩 60개입니다', () => {
    const result = parseTipsFile(raw);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.tips).toHaveLength(60);
    const counts = new Map<string, number>();
    for (const tip of result.data.tips) counts.set(tip.category, (counts.get(tip.category) ?? 0) + 1);
    expect(Object.keys(result.data.categories)).toHaveLength(6);
    for (const key of Object.keys(result.data.categories)) expect(counts.get(key)).toBe(10);
  });

  it('id가 겹치거나 없는 분야를 쓰면 실패합니다', () => {
    const duplicate = clone();
    duplicate.tips[1]!.id = duplicate.tips[0]!.id;
    expect(parseTipsFile(duplicate).success).toBe(false);
    const unknown = clone();
    unknown.tips[0]!.category = 'cooking';
    expect(parseTipsFile(unknown).success).toBe(false);
  });

  it('요약이 세 줄이 아니거나 링크가 https가 아니면 실패합니다', () => {
    const twoLines = clone() as unknown as { tips: { summary: string[] }[] };
    twoLines.tips[0]!.summary = ['한 줄', '두 줄'];
    expect(parseTipsFile(twoLines).success).toBe(false);
    const http = clone();
    http.tips[0]!.link.url = 'http://example.com/';
    expect(parseTipsFile(http).success).toBe(false);
    const script = clone();
    script.tips[0]!.link.url = 'javascript:alert(1)';
    expect(parseTipsFile(script).success).toBe(false);
  });

  it('확인한 날이 updated보다 늦거나 날짜 모양이 틀리면 실패합니다', () => {
    const late = clone();
    late.tips[0]!.checked = '2099-01-01';
    expect(parseTipsFile(late).success).toBe(false);
    const bad = clone();
    bad.tips[0]!.checked = '2026-12-32';
    expect(parseTipsFile(bad).success).toBe(false);
  });
});
