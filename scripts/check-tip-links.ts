// 토막상식 링크 점검(계획 6절). 주 1회 Actions(.github/workflows/tips-links.yml)가 돌리고,
// 응답이 없거나 오류(4xx·5xx)인 글을 이슈로 올립니다.
// 사용: node scripts/check-tip-links.ts [--json 보고서.json] [--markdown 보고서.md] [--timeout 20000]
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { mapLimit } from '../src/core/concurrency.ts';
import { parseTipsFile, type Tip } from '../src/tips/schema.ts';

const USER_AGENT =
  'DataScience-Workflow-Editor-LinkCheck/1.0 (+https://github.com/RonadPansolar/DataScience_Workflow_Editor)';

function readArgs(argv: readonly string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]!;
    if (key.startsWith('--')) args.set(key.slice(2), argv[i + 1] ?? '');
  }
  return args;
}

const args = readArgs(process.argv.slice(2));
const timeoutMs = Number(args.get('timeout') ?? 20_000);
const tipsPath = args.get('tips') ?? 'data/tips.json';

interface LinkResult {
  readonly url: string;
  readonly ok: boolean;
  readonly status: number | null;
  readonly finalUrl: string | null;
  readonly error: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function attempt(url: string, method: 'HEAD' | 'GET'): Promise<{ status: number; finalUrl: string }> {
  const response = await fetch(url, {
    method,
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
  });
  await response.body?.cancel().catch(() => undefined);
  return { status: response.status, finalUrl: response.url };
}

function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.name === 'TimeoutError') return `응답 없음(${timeoutMs / 1000}초)`;
  // Node fetch는 "fetch failed" 뒤에 진짜 까닭(ENOTFOUND, ECONNRESET, 인증서 오류 등)을 cause에 둡니다.
  const cause = error.cause;
  if (cause instanceof Error) {
    const code = (cause as Error & { code?: string }).code;
    return `연결 실패(${code ?? cause.message})`;
  }
  return error.message;
}

async function checkLink(url: string): Promise<LinkResult> {
  let last: Omit<LinkResult, 'url' | 'ok'> = { status: null, finalUrl: null, error: null };
  for (let round = 0; round < 2; round++) {
    // HEAD를 받지 않는 사이트가 있어 실패하면 GET으로 한 번 더 봅니다.
    for (const method of ['HEAD', 'GET'] as const) {
      try {
        const result = await attempt(url, method);
        if (result.status >= 200 && result.status < 400) {
          return { url, ok: true, status: result.status, finalUrl: result.finalUrl, error: null };
        }
        last = { status: result.status, finalUrl: result.finalUrl, error: null };
      } catch (error) {
        last = { status: null, finalUrl: null, error: describeFailure(error) };
      }
    }
    if (round === 0) await sleep(5_000);
  }
  return { url, ok: false, ...last };
}

function kstDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

const parsed = parseTipsFile(JSON.parse(readFileSync(tipsPath, 'utf8')));
if (!parsed.success) {
  console.error(`${tipsPath} 검사에 실패해 링크를 점검하지 않습니다.\n${parsed.issues.join('\n')}`);
  process.exit(1);
}
const tips = parsed.data.tips;
const tipsByUrl = new Map<string, Tip[]>();
for (const tip of tips) {
  const list = tipsByUrl.get(tip.link.url) ?? [];
  list.push(tip);
  tipsByUrl.set(tip.link.url, list);
}

const urls = [...tipsByUrl.keys()];
const results = await mapLimit(urls, 4, (url) => checkLink(url));
const failed = results.filter((result) => !result.ok);
const now = new Date();
const checkedDate = kstDate(now);

const report = {
  checkedAt: now.toISOString(),
  checkedDate,
  tips: tips.length,
  urls: urls.length,
  failed: failed.map((result) => ({
    ...result,
    tips: (tipsByUrl.get(result.url) ?? []).map((tip) => ({ id: tip.id, headline: tip.headline })),
  })),
};

const lines: string[] = [];
lines.push(`## 토막상식 링크 점검 (${checkedDate})`, '');
lines.push(`글 ${tips.length}개, 링크 ${urls.length}개를 확인했습니다. 문제가 있는 링크: ${failed.length}개.`, '');
if (failed.length > 0) {
  lines.push('| 글 | 헤드라인 | 링크 | 결과 |', '| --- | --- | --- | --- |');
  for (const item of report.failed) {
    const outcome = item.status !== null ? `HTTP ${item.status}` : (item.error ?? '알 수 없음');
    for (const tip of item.tips) {
      lines.push(`| ${tip.id} | ${escapeCell(tip.headline)} | ${escapeCell(item.url)} | ${escapeCell(outcome)} |`);
    }
  }
  lines.push(
    '',
    '- 403이나 429는 자동 접근을 막는 사이트일 수 있습니다. 브라우저로 열어 보고, 열리면 그대로 두어도 됩니다.',
    '- 고칠 때는 `data/tips.json`의 링크나 내용을 고치고, 원문을 확인한 날을 `checked`에 적어 Pull Request로 올립니다.',
  );
}
const markdown = `${lines.join('\n')}\n`;

const jsonPath = args.get('json');
if (jsonPath) writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
const markdownPath = args.get('markdown');
if (markdownPath) writeFileSync(markdownPath, markdown);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `failed=${failed.length}\n`);

console.log(markdown);
