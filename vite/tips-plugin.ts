import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { formatTipsIssues, parseTipsFile } from '../src/tips/schema.ts';

/** 빌드를 시작할 때 data/tips.json을 Zod 스키마로 검사하고, 틀리면 빌드를 멈춥니다(계획 6절). */
export function tipsCheckPlugin(file = 'data/tips.json'): Plugin {
  return {
    name: 'dsl-editor-tips-check',
    buildStart() {
      const path = resolve(file);
      this.addWatchFile(path);
      let data: unknown;
      try {
        data = JSON.parse(readFileSync(path, 'utf8'));
      } catch (cause) {
        this.error(`${file}를 JSON으로 읽지 못했습니다: ${String(cause)}`);
      }
      const result = parseTipsFile(data);
      if (!result.success) {
        this.error(`${file} 검사에 실패했습니다.\n${formatTipsIssues(result.issues)}`);
      }
    },
  };
}
