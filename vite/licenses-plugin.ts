import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const VIRTUAL_ID = 'virtual:dsl-licenses';
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

interface PackageJson {
  version?: string;
  license?: string;
  dependencies?: Record<string, string>;
}

function readJson(path: string): PackageJson {
  return JSON.parse(readFileSync(path, 'utf8')) as PackageJson;
}

/** 배포물에 들어가는 부품(package.json의 dependencies)의 이름·판·라이선스를 `virtual:dsl-licenses`로 내보냅니다. */
export function licensesPlugin(root = process.cwd()): Plugin {
  return {
    name: 'dsl-editor-licenses',
    resolveId(source) {
      return source === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      const pkg = readJson(resolve(root, 'package.json'));
      const list = Object.keys(pkg.dependencies ?? {})
        .sort()
        .map((name) => {
          const dep = readJson(resolve(root, 'node_modules', name, 'package.json'));
          return { name, version: dep.version ?? '', license: dep.license ?? '알 수 없음' };
        });
      return `export default ${JSON.stringify(list)};`;
    },
  };
}
