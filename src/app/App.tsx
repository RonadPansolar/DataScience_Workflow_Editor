import { lazy, Suspense, useEffect, useRef } from 'react';
import { StatusBar } from '../components/StatusBar.tsx';
import { Toasts } from '../components/Toasts.tsx';
import { TopBar } from '../components/TopBar.tsx';
import { UpdatePrompt } from '../components/UpdatePrompt.tsx';
import { Card, ScreenHeader } from '../components/ui.tsx';
import { AboutScreen } from '../screens/AboutScreen.tsx';
import { ArchiveScreen } from '../screens/ArchiveScreen.tsx';
import { HomeScreen } from '../screens/HomeScreen.tsx';
import { LoadScreen } from '../screens/LoadScreen.tsx';
import { SourceScreen } from '../screens/SourceScreen.tsx';
import { href, parseRoute, usePath, type Route } from './router.ts';
import { appStore, useAppState } from './store.ts';
import { useStrayDropGuard } from './stray-drop.ts';

// 두 편집기는 처음 열 때 내려받습니다(첫 화면을 가볍게). 오프라인 캐시에는 함께 들어갑니다.
const DbEditor = lazy(() => import('../editors/db/DbEditor.tsx').then((module) => ({ default: module.DbEditor })));
const RoadmapEditor = lazy(() => import('../editors/roadmap/RoadmapEditor.tsx').then((module) => ({ default: module.RoadmapEditor })));
// 편집 묶음 화면(변환기가 들어 있음)도 처음 열 때 내려받습니다.
const BundleScreen = lazy(() => import('../screens/BundleScreen.tsx').then((module) => ({ default: module.BundleScreen })));

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'home':
      return <HomeScreen />;
    case 'load':
      return <LoadScreen />;
    case 'source':
      return <SourceScreen key={route.id ?? 'active'} id={route.id} />;
    case 'archive':
      return <ArchiveScreen />;
    case 'bundle':
      return (
        <Suspense fallback={<p className="text-sm">화면을 여는 중…</p>}>
          <BundleScreen />
        </Suspense>
      );
    case 'about':
      return <AboutScreen />;
    case 'db':
    case 'roadmap':
      return null;
    case 'not-found':
      return (
        <>
          <ScreenHeader title="없는 화면입니다" />
          <Card title="주소를 확인하세요">
            <p className="text-sm">
              <code>{route.path}</code> 화면이 없습니다.{' '}
              <a className="btn-link" href={href('/')}>
                첫 화면으로
              </a>
            </p>
          </Card>
        </>
      );
  }
}

export function App() {
  const path = usePath();
  const route = parseRoute(path);
  const state = useAppState();
  const firstRender = useRef(true);
  useStrayDropGuard();

  useEffect(() => {
    void appStore.init();
  }, []);

  // 화면이 바뀌면 그 화면의 제목으로 포커스를 옮겨 화면 낭독기가 새 화면을 읽게 합니다.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    document.getElementById('main-heading')?.focus();
  }, [path]);

  const skipLink = (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:shadow dark:focus:bg-slate-900"
      onClick={(event) => {
        event.preventDefault();
        document.getElementById('main-heading')?.focus();
      }}
    >
      본문으로 건너뛰기
    </a>
  );
  const versionBanner = state.versionChanged ? (
    <div role="alert" className="border-b border-red-400 bg-red-50 px-4 py-2 text-sm text-red-950 dark:border-red-700 dark:bg-red-950 dark:text-red-50">
      다른 탭에서 편집기 새 판이 저장소를 올렸습니다. 이 탭을 새로고침하세요.
    </div>
  ) : null;

  if (route.name === 'db' || route.name === 'roadmap') {
    return (
      <div className="flex h-dvh flex-col overflow-hidden">
        {skipLink}
        {versionBanner}
        <UpdatePrompt />
        <div id="main" className="min-h-0 flex-1">
          <Suspense fallback={<p className="p-6 text-sm">편집기를 여는 중…</p>}>
            {route.name === 'db' ? <DbEditor open={route.open} edit={route.edit} /> : <RoadmapEditor focus={route.name === 'roadmap' ? route.focus : null} />}
          </Suspense>
        </div>
        <Toasts />
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      {skipLink}
      {versionBanner}
      <UpdatePrompt />
      <TopBar route={route} />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Screen route={route} />
      </main>
      <StatusBar />
      <Toasts />
    </div>
  );
}
