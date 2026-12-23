import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  { ignores: ['dist/', 'dev-dist/', 'coverage/', 'playwright-report/', 'test-results/', 'node_modules/', 'vendor/'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // 브라우저 코드는 Node 기능을 쓰지 않습니다(서버 없는 정적 웹앱).
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['node:*'], message: '브라우저 코드에서는 Node 모듈을 쓰지 않습니다.' }] },
      ],
      'no-restricted-globals': ['error', 'process', 'Buffer', '__dirname', '__filename', 'require'],
    },
  },
  {
    files: ['scripts/**/*.ts', 'tools/**/*.ts', 'tests/**/*.ts', 'vite/**/*.ts', '*.config.ts', '*.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
]);
