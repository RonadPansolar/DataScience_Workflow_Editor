import { useEffect, useState } from 'react';

// Mermaid 검사(데이터베이스 편집기 정책 B-33): 사이트와 같은 판(라이브러리 package.json의 mermaid)의 Mermaid가
// 그림 코드를 읽는지 봅니다. Mermaid는 비동기로 읽고 무거워서, 처음 쓸 때 내려받고 결과를 코드별로 기억합니다.
// 변환기는 기억해 둔 결과만 묻습니다(ConvertContext.checkMermaid). 아직 모르는 코드는 막지 않습니다.

const results = new Map<string, string | null>();
let parser: Promise<(code: string) => Promise<string | null>> | null = null;

function loadParser(): Promise<(code: string) => Promise<string | null>> {
  parser ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
    return async (code: string) => {
      try {
        await mermaid.parse(code);
        return null;
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        return text
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .join(' / ')
          .slice(0, 240);
      }
    };
  });
  parser.catch(() => {
    parser = null;
  });
  return parser;
}

/** 편집 원문에서 ```mermaid 코드 블록의 내용을 찾습니다(인용·콜아웃 안 포함). */
export function mermaidBlocks(source: string): string[] {
  const blocks: string[] = [];
  let open: { prefix: string; char: string; length: number; lines: string[] } | null = null;
  for (const raw of source.split('\n')) {
    const prefix = /^(\s*(?:>\s?)*)/.exec(raw)![1]!;
    const line = raw.slice(prefix.length);
    if (open) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1]![0] === open.char && close[1]!.length >= open.length) {
        blocks.push(open.lines.join('\n'));
        open = null;
      } else open.lines.push(raw.startsWith(open.prefix) ? raw.slice(open.prefix.length) : line);
      continue;
    }
    const start = /^ {0,3}(`{3,}|~{3,})\s*mermaid\b/i.exec(line);
    if (start) open = { prefix, char: start[1]![0]!, length: start[1]!.length, lines: [] };
  }
  return blocks;
}

/** 기억해 둔 결과. 읽지 못하면 까닭, 읽었거나 아직 모르면 null */
export function checkMermaid(code: string): string | null {
  return results.get(code) ?? null;
}

/** 아직 검사하지 않은 코드를 검사합니다. 새 결과가 생겼으면 true */
export async function prepareMermaid(codes: readonly string[]): Promise<boolean> {
  const fresh = [...new Set(codes)].filter((code) => !results.has(code));
  if (fresh.length === 0) return false;
  const parse = await loadParser();
  for (const code of fresh) results.set(code, await parse(code));
  return true;
}

/** 글들의 Mermaid 블록을 검사하고, 새 결과가 생길 때마다 늘어나는 번호를 돌려줍니다(변환을 다시 하는 신호). */
export function useMermaidCheck(sources: readonly string[]): number {
  const [version, setVersion] = useState(0);
  const codes = sources.flatMap(mermaidBlocks);
  const key = codes.join('\u0000');
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void prepareMermaid(key.split('\u0000')).then(
        (changed) => {
          if (changed && !cancelled) setVersion((value) => value + 1);
        },
        () => undefined,
      );
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [key]);
  return version;
}
