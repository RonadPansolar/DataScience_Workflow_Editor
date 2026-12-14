import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };
import { cspPlugin } from './vite/csp.ts';
import { helpPlugin } from './vite/help-plugin.ts';
import { lazyChunksPlugin, lazyOnlyChunks } from './vite/lazy-chunks.ts';
import { licensesPlugin } from './vite/licenses-plugin.ts';
import { tipsCheckPlugin } from './vite/tips-plugin.ts';

// 주소 앞부분을 상대 경로(./)로 두어, 같은 빌드 결과가 GitHub Pages 하위 주소와
// 릴리스 zip을 올린 아무 정적 호스팅에서 그대로 돕니다(계획 3절).
export default defineConfig({
  base: './',
  define: {
    __EDITOR_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    react(),
    tailwindcss(),
    tipsCheckPlugin(),
    licensesPlugin(),
    helpPlugin(),
    cspPlugin(),
    lazyChunksPlugin(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'],
      manifest: {
        id: './',
        name: 'DataScience 작업 프로세스 라이브러리 편집기',
        short_name: 'DSL 편집기',
        description: '라이브러리의 데이터베이스와 로드맵을 브라우저에서 고치고 반영 zip으로 내보내는 편집기',
        lang: 'ko',
        dir: 'ltr',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#0f766e',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        // Mermaid 덩어리(B-33 검사)는 처음 설치할 때 받지 않고, 처음 쓸 때 받아 아래 캐시에 둡니다(vite/lazy-chunks.ts).
        manifestTransforms: [
          (entries) => ({ manifest: entries.filter((entry) => !lazyOnlyChunks.has(entry.url.replace(/^(\.\/)?/, ''))), warnings: [] }),
        ],
        // GitHub에서 받은 라이브러리 파일은 서비스 워커가 아니라 IndexedDB(원문 보관소)에 둡니다.
        // 여기 캐시는 편집기 자신의 덩어리(이름에 내용 해시가 있음)만 담습니다.
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/assets\/[^/]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'dsl-editor-lazy-chunks', expiration: { maxEntries: 300, purgeOnQuotaError: true } },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2023',
    sourcemap: true,
    // Mermaid의 그림 배치 덩어리(elk 등)는 크지만 B-33 검사 때만 받습니다.
    chunkSizeWarningLimit: 1600,
  },
  server: {
    port: 5173,
  },
});
