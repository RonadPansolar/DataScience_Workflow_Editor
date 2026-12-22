import { useEffect, useState } from 'react';
import { dataUrl } from './image-import.ts';
import { readWorkspaceBytes, type Workspace } from './workspace.ts';

// 미리보기와 실시간 미리보기가 쓰는 이미지 data: 주소. 경로와 내용 해시로 한 번만 만듭니다.

const MIME: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml' };
const cache = new Map<string, string | null>();

function keyOf(workspace: Workspace, path: string): string | null {
  const asset = workspace.assets.find((item) => item.path === path);
  if (asset) return asset.deleted ? null : `${path}@${asset.sha256}`;
  const file = workspace.source.files.find((item) => item.path === path);
  return file ? `${path}@${file.sha256}` : null;
}

/** 이미 읽은 이미지의 data: 주소. 아직 읽지 않았거나 없으면 null */
export function imageUrl(workspace: Workspace, name: string): string | null {
  const path = workspace.overlay.library.index.assets.get(name);
  if (!path) return null;
  const key = keyOf(workspace, path);
  return key ? (cache.get(key) ?? null) : null;
}

/** 이름들의 이미지를 읽어 둡니다. 새로 읽은 것이 있으면 true */
export async function loadImageUrls(workspace: Workspace, names: readonly string[]): Promise<boolean> {
  let changed = false;
  for (const name of names) {
    const path = workspace.overlay.library.index.assets.get(name);
    if (!path) continue;
    const key = keyOf(workspace, path);
    if (!key || cache.has(key)) continue;
    const bytes = await readWorkspaceBytes(workspace, path);
    cache.set(key, bytes ? dataUrl(bytes, MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream') : null);
    changed = true;
  }
  if (cache.size > 300) {
    const keys = [...cache.keys()];
    for (const key of keys.slice(0, keys.length - 200)) cache.delete(key);
  }
  return changed;
}

/** 글에 든 이미지를 읽고, 새로 읽을 때마다 늘어나는 번호를 돌려줍니다. */
export function useImageUrls(workspace: Workspace | null, names: readonly string[]): number {
  const [version, setVersion] = useState(0);
  const key = names.join('\u0000');
  useEffect(() => {
    if (!workspace || !key) return;
    let cancelled = false;
    void loadImageUrls(workspace, key.split('\u0000')).then((changed) => {
      if (changed && !cancelled) setVersion((value) => value + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [workspace, key]);
  return version;
}
