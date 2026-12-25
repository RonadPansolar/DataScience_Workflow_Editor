import { useCallback, useEffect, useRef, useState } from 'react';

// 한 페이지는 같은 브라우저의 한 탭에서만 고칩니다(데이터베이스 편집기 정책 12.3 넷째 줄).
// 브라우저의 Web Locks API로 페이지마다 잠금을 잡고, 다른 탭이 잡고 있으면 읽기 전용으로 두었다가
// "여기서 편집"을 누르면 넘겨받습니다. 넘겨주는 탭은 BroadcastChannel로 알림을 받아 초안을 먼저 저장합니다.

export type LockState = 'acquiring' | 'held' | 'other' | 'unsupported';

const CHANNEL = 'dsl-editor:edit-lock';

interface LockMessage {
  readonly type: 'taking';
  readonly name: string;
}

function lockName(key: string): string {
  return `dsl-editor:edit:${key}`;
}

/** 이 탭이 잡고 있는 잠금 이름 */
const heldHere = new Set<string>();

/** 여러 파일을 한꺼번에 바꾸기 전에: 다른 탭이 고치고 있는 초안 key를 돌려줍니다. 브라우저가 잠금을 모르면 빈 목록 */
export async function lockedElsewhere(keys: readonly string[]): Promise<string[]> {
  if (typeof navigator === 'undefined' || !('locks' in navigator)) return [];
  const held = new Set(((await navigator.locks.query()).held ?? []).map((lock) => lock.name));
  return keys.filter((key) => held.has(lockName(key)) && !heldHere.has(lockName(key)));
}

/**
 * key(초안 key) 잠금. enabled가 false면 잠그지 않습니다. onYield는 다른 탭이 넘겨받기 직전에 부릅니다(초안 저장).
 * generation은 잠금을 새로 잡을 때마다 늘어납니다(넘겨받은 뒤 초안을 다시 읽는 신호).
 */
export function useEditLock(key: string, enabled: boolean, onYield: () => void): { state: LockState; generation: number; takeOver: () => void } {
  const supported = typeof navigator !== 'undefined' && 'locks' in navigator && typeof BroadcastChannel !== 'undefined';
  const [state, setState] = useState<LockState>(supported ? 'acquiring' : 'unsupported');
  const [generation, setGeneration] = useState(0);
  const release = useRef<(() => void) | null>(null);
  const yieldRef = useRef(onYield);
  useEffect(() => {
    yieldRef.current = onYield;
  });

  const hold = useCallback(
    (steal: boolean) => {
      const name = lockName(key);
      const options: LockOptions = steal ? { steal: true } : { ifAvailable: true };
      navigator.locks
        .request(name, options, (lock) => {
          if (!lock) {
            setState('other');
            return undefined;
          }
          setState('held');
          heldHere.add(name);
          setGeneration((value) => value + 1);
          return new Promise<void>((resolve) => {
            release.current = () => {
              heldHere.delete(name);
              resolve();
            };
          });
        })
        .catch(() => {
          // 다른 탭이 넘겨받으면(steal) 이 탭의 잠금 요청이 AbortError로 끝납니다.
          release.current = null;
          heldHere.delete(name);
          setState('other');
        });
    },
    [key],
  );

  useEffect(() => {
    if (!supported || !enabled) return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent<LockMessage>) => {
      if (event.data?.type === 'taking' && event.data.name === lockName(key) && release.current) yieldRef.current();
    };
    hold(false);
    return () => {
      channel.close();
      release.current?.();
      release.current = null;
    };
  }, [supported, enabled, key, hold]);

  const takeOver = useCallback(() => {
    if (!supported) return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ type: 'taking', name: lockName(key) } satisfies LockMessage);
    channel.close();
    // 넘겨주는 탭이 초안을 저장할 틈을 줍니다.
    window.setTimeout(() => hold(true), 300);
  }, [supported, key, hold]);

  return { state: !supported ? 'unsupported' : !enabled ? 'acquiring' : state, generation, takeOver };
}
