import { z } from 'zod';

// 오늘의 토막상식 글 묶음(data/tips.json)의 스키마입니다(계획 6절).
// 빌드할 때(vite/tips-plugin.ts), 시험(tests/unit/tips.test.ts), `pnpm tips:check`가 모두 이 스키마로 검사합니다.

const isoDate = z.iso.date();
const summaryLine = z.string().trim().min(1, '빈 줄입니다').max(160, '160자를 넘습니다');

export const tipSchema = z.strictObject({
  id: z.string().regex(/^tip-\d{3}$/, 'tip-000 모양이어야 합니다'),
  category: z.string().min(1),
  headline: z.string().trim().min(1, '헤드라인이 비었습니다').max(80, '헤드라인이 80자를 넘습니다'),
  /** 3줄 요약 */
  summary: z.tuple([summaryLine, summaryLine, summaryLine]),
  link: z.strictObject({
    title: z.string().trim().min(1).max(200),
    url: z.url({ protocol: /^https$/, error: 'https 주소여야 합니다' }),
  }),
  /** 링크와 내용을 원문과 대조한 날 */
  checked: isoDate,
});
export type Tip = z.infer<typeof tipSchema>;

export const tipsFileSchema = z
  .strictObject({
    kind: z.literal('dsl.admin-tips'),
    schemaVersion: z.literal(1),
    updated: isoDate,
    note: z.string(),
    categories: z.record(z.string().regex(/^[a-z]+$/), z.string().min(1)),
    tips: z.array(tipSchema).min(1),
  })
  .superRefine((file, ctx) => {
    const ids = new Set<string>();
    const used = new Set<string>();
    file.tips.forEach((tip, index) => {
      if (ids.has(tip.id)) ctx.addIssue({ code: 'custom', path: ['tips', index, 'id'], message: `id가 겹칩니다: ${tip.id}` });
      ids.add(tip.id);
      if (!Object.hasOwn(file.categories, tip.category)) {
        ctx.addIssue({ code: 'custom', path: ['tips', index, 'category'], message: `categories에 없는 분야입니다: ${tip.category}` });
      }
      used.add(tip.category);
      if (tip.checked > file.updated) {
        ctx.addIssue({ code: 'custom', path: ['tips', index, 'checked'], message: `확인한 날(${tip.checked})이 updated(${file.updated})보다 늦습니다` });
      }
    });
    for (const category of Object.keys(file.categories)) {
      if (!used.has(category)) ctx.addIssue({ code: 'custom', path: ['categories', category], message: `글이 하나도 없는 분야입니다: ${category}` });
    }
  });
export type TipsFile = z.infer<typeof tipsFileSchema>;

export type TipsParseResult = { success: true; data: TipsFile } | { success: false; issues: string[] };

export function parseTipsFile(data: unknown): TipsParseResult {
  const result = tipsFileSchema.safeParse(data);
  if (result.success) return { success: true, data: result.data };
  return {
    success: false,
    issues: result.error.issues.map((issue) => `${issue.path.length ? issue.path.join('.') : '(전체)'}: ${issue.message}`),
  };
}

export function formatTipsIssues(issues: readonly string[]): string {
  return issues.map((issue) => `- ${issue}`).join('\n');
}
