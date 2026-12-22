import { useSyncExternalStore } from 'react';

// 주소의 # 뒤를 화면 경로로 씁니다(#/load, #/source/…, #/bundle, #/db?open=<페이지 id>[&edit=1], #/roadmap?focus=<노드 id>). 정적 호스팅 어디서나 새로고침해도 같은 화면이 열립니다.

export type Route =
  | { name: 'home' }
  | { name: 'load' }
  | { name: 'source'; id: string | null }
  | { name: 'archive' }
  | { name: 'bundle' }
  | { name: 'about' }
  | { name: 'db'; open: string | null; edit: boolean }
  | { name: 'roadmap'; focus: string | null }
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
  const [pathname, search = ''] = path.split('?') as [string, string?];
  const clean = pathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(search);
  if (clean === '/') return { name: 'home' };
  if (clean === '/load') return { name: 'load' };
  if (clean === '/archive') return { name: 'archive' };
  if (clean === '/bundle') return { name: 'bundle' };
  if (clean === '/about') return { name: 'about' };
  if (clean === '/db') return { name: 'db', open: query.get('open'), edit: query.get('edit') === '1' };
  if (clean === '/roadmap') return { name: 'roadmap', focus: query.get('focus') };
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
