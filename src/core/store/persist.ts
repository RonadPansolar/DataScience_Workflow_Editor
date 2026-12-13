// 브라우저 저장 공간의 영구 저장 상태(데이터베이스 편집기 정책 12.2, 로드맵 편집기 정책안 18.3).

export interface StorageStatus {
  /** 이 브라우저가 StorageManager를 지원하는가 */
  readonly supported: boolean;
  /** 영구 저장이면 true, 브라우저가 지울 수 있는 임시 저장이면 false, 알 수 없으면 null */
  readonly persisted: boolean | null;
  readonly usage: number | null;
  readonly quota: number | null;
}

export async function getStorageStatus(): Promise<StorageStatus> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage) return { supported: false, persisted: null, usage: null, quota: null };
  const [persisted, estimate] = await Promise.all([
    typeof storage.persisted === 'function' ? storage.persisted().catch(() => null) : Promise.resolve(null),
    typeof storage.estimate === 'function' ? storage.estimate().catch(() => null) : Promise.resolve(null),
  ]);
  return { supported: true, persisted, usage: estimate?.usage ?? null, quota: estimate?.quota ?? null };
}

/** 영구 저장을 요청합니다. 브라우저가 거절할 수 있습니다. 지원하지 않으면 null. */
export async function requestPersistentStorage(): Promise<boolean | null> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage || typeof storage.persist !== 'function') return null;
  try {
    return await storage.persist();
  } catch {
    return null;
  }
}
