// data/tips.json을 Zod 스키마로 검사합니다. 사용: pnpm tips:check
import { readFileSync } from 'node:fs';
import { formatTipsIssues, parseTipsFile } from '../src/tips/schema.ts';

const file = process.argv[2] ?? 'data/tips.json';
let data: unknown;
try {
  data = JSON.parse(readFileSync(file, 'utf8'));
} catch (error) {
  console.error(`${file}를 JSON으로 읽지 못했습니다: ${String(error)}`);
  process.exit(1);
}

const result = parseTipsFile(data);
if (!result.success) {
  console.error(`${file} 검사에 실패했습니다.\n${formatTipsIssues(result.issues)}`);
  process.exit(1);
}

const counts = new Map<string, number>();
for (const tip of result.data.tips) counts.set(tip.category, (counts.get(tip.category) ?? 0) + 1);
const byCategory = Object.keys(result.data.categories)
  .map((key) => `${key} ${counts.get(key) ?? 0}`)
  .join(', ');
console.log(`${file}: 글 ${result.data.tips.length}개 (${byCategory}), updated ${result.data.updated}. 검사 통과.`);
