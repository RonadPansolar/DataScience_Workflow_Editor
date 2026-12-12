import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

// 실제 GitHub에 연결하는 시험입니다. 매일 라이브러리 추적 작업(.github/workflows/library-track.yml)이 돌립니다.
export default defineConfig({
  define: {
    __EDITOR_VERSION__: JSON.stringify(pkg.version),
  },
  test: {
    include: ['tests/live/**/*.test.ts'],
    environment: 'node',
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
