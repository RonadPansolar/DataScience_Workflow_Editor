/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/** package.json의 version. 빌드할 때 vite.config.ts의 define이 넣습니다. */
declare const __EDITOR_VERSION__: string;

declare module 'virtual:dsl-licenses' {
  const licenses: readonly { name: string; version: string; license: string }[];
  export default licenses;
}

declare module 'virtual:dsl-help' {
  const docs: readonly import('./help/types.ts').HelpDoc[];
  export default docs;
}
