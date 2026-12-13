import { useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { appStore } from '../app/store.ts';

const HOUR = 60 * 60 * 1000;

/**
 * 서비스 워커를 등록합니다. 처음 등록이 끝나면 인터넷 없이도 열 수 있다고 알리고,
 * 새 판이 배포되면 새로고침을 안내합니다(로드맵 편집기 정책안 22.1).
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      // 오래 열어 둔 탭도 새 판을 알 수 있게 한 시간마다 확인합니다.
      setInterval(() => {
        if (navigator.onLine) void registration.update().catch(() => undefined);
      }, HOUR);
    },
    onRegisterError() {
      // 서비스 워커를 쓸 수 없는 환경이면(사생활 보호 창 등) 오프라인 열기만 빠지고 나머지는 그대로 동작합니다.
    },
  });

  useEffect(() => {
    if (!offlineReady) return;
    appStore.toast('info', '이제 인터넷 없이도 이 편집기를 열 수 있습니다.');
    setOfflineReady(false);
  }, [offlineReady, setOfflineReady]);

  if (!needRefresh) return null;
  return (
    <div role="status" className="border-b border-amber-300 bg-amber-50 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-50">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-2">
        <span>
          <span aria-hidden="true">▲ </span>편집기 새 판이 있습니다. 새로고침하면 바뀝니다. 저장한 작업은 그대로 남습니다.
        </span>
        <button type="button" className="btn btn-primary" onClick={() => void updateServiceWorker(true)}>
          새로고침
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => setNeedRefresh(false)}>
          나중에
        </button>
      </div>
    </div>
  );
}
