import type { Plugin } from 'vite';

// 미리 받아 두지 않을 덩어리(서비스 워커 precache에서 뺌).
// Mermaid(정책 B-33 검사)는 그림 종류마다 덩어리가 많고 모두 합치면 수 MB라, 처음 설치할 때 받지 않습니다.
// Mermaid 덩어리에서만 닿는 파일을 빌드 그래프로 찾아 적고, 처음 쓸 때 받은 뒤에는 서비스 워커가 캐시합니다(vite.config.ts).

export const lazyOnlyChunks = new Set<string>();

const MERMAID_ENTRY = /node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?mermaid[\\/]dist[\\/]mermaid\.core/;

export function lazyChunksPlugin(): Plugin {
  return {
    name: 'dsl-editor-lazy-chunks',
    apply: 'build',
    generateBundle(_options, bundle) {
      lazyOnlyChunks.clear();
      const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
      const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
      const roots = new Set(chunks.filter((chunk) => chunk.moduleIds.some((id) => MERMAID_ENTRY.test(id))).map((chunk) => chunk.fileName));
      const walk = (start: Iterable<string>, stop: ReadonlySet<string>): Set<string> => {
        const seen = new Set<string>();
        const stack = [...start];
        while (stack.length > 0) {
          const name = stack.pop()!;
          if (seen.has(name) || stop.has(name)) continue;
          seen.add(name);
          const chunk = byName.get(name);
          if (chunk) stack.push(...chunk.imports, ...chunk.dynamicImports);
        }
        return seen;
      };
      const mermaid = walk(roots, new Set());
      const rest = walk(
        chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName),
        roots,
      );
      for (const name of mermaid) if (!rest.has(name)) lazyOnlyChunks.add(name);
      // 원본 지도(sourcemap)도 함께 뺍니다.
      for (const name of [...lazyOnlyChunks]) lazyOnlyChunks.add(`${name}.map`);
    },
  };
}
