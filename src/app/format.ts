import type { SourceBundle } from '../core/source/types.ts';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** 이 브라우저의 지역 시각으로 "2026-12-13 14:05" 모양 */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "방금", "3분 전", "2시간 전", "5일 전" */
export function formatRelative(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return '방금';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.round(hours / 24);
  return `${days}일 전`;
}

export function shortSha(sha: string | null, length = 7): string {
  return sha ? sha.slice(0, length) : '모름';
}

export function viaLabel(via: SourceBundle['via']): string {
  return via === 'github' ? 'GitHub에서 불러옴' : '저장소 zip으로 엶';
}

export function rootCounts(bundle: SourceBundle): { root: string; count: number; size: number }[] {
  return bundle.roots.map((root) => {
    const files = bundle.files.filter((file) => file.path.startsWith(root));
    return { root, count: files.length, size: files.reduce((sum, file) => sum + file.size, 0) };
  });
}

export function totalSize(bundle: SourceBundle): number {
  return bundle.files.reduce((sum, file) => sum + file.size, 0);
}

export function commitUrl(bundle: SourceBundle): string | null {
  if (!bundle.commit) return null;
  return `https://github.com/${encodeURIComponent(bundle.repo.owner)}/${encodeURIComponent(bundle.repo.name)}/commit/${bundle.commit}`;
}

/** 파일 바이트를 내려받게 합니다. */
export function saveBytes(bytes: Uint8Array<ArrayBuffer>, fileName: string, type = 'application/zip'): void {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
