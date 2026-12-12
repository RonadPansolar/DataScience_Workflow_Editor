import { useSyncExternalStore } from 'react';

// 주소의 # 뒤를 화면 경로로 씁니다(#/load, #/source/…). 정적 호스팅 어디서나 새로고침해도 같은 화면이 열립니다.

export type Route =
  | { name: 'home' }
  | { name: 'load' }
  | { name: 'source'; id: string | null }
  | { name: 'archive' }
  | { name: 'about' }
  | { name: 'not-found'; path: string };

function currentPath(): string {
  const hash = window.location.hash.replace(/^#/, '');
  return hash.startsWith('/') ? hash : '/';
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, currentPath, () => '/');
}

export function parseRoute(path: string): Route {
  const clean = path.split('?')[0]!.replace(/\/+$/, '') || '/';
  if (clean === '/') return { name: 'home' };
  if (clean === '/load') return { name: 'load' };
  if (clean === '/archive') return { name: 'archive' };
  if (clean === '/about') return { name: 'about' };
  if (clean === '/source') return { name: 'source', id: null };
  const match = /^\/source\/(src-[0-9A-HJKMNP-TV-Z]{26})$/.exec(clean);
  if (match) return { name: 'source', id: match[1]! };
  return { name: 'not-found', path: clean };
}

export function href(path: string): string {
  return `#${path}`;
}

export function navigate(path: string): void {
  if (currentPath() !== path) window.location.hash = path;
}
