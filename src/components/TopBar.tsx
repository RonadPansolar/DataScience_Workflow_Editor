import type { ReactNode } from 'react';
import { href, type Route } from '../app/router.ts';
import { MoreMenu } from './MoreMenu.tsx';

interface NavItem {
  readonly path: string;
  readonly label: string;
  readonly match: Route['name'];
}

/** 편집을 한 바퀴 도는 데 쓰는 화면(불러오기 → 고치기 → 편집 묶음으로 내보내기) */
const NAV: readonly NavItem[] = [
  { path: '/', label: '첫 화면', match: 'home' },
  { path: '/db', label: '데이터베이스 편집기', match: 'db' },
  { path: '/roadmap', label: '로드맵 편집기', match: 'roadmap' },
  { path: '/bundle', label: '편집 묶음', match: 'bundle' },
  { path: '/load', label: '불러오기', match: 'load' },
];
/** 가끔 보는 화면 */
const MORE: readonly NavItem[] = [
  { path: '/source', label: '원본 묶음', match: 'source' },
  { path: '/archive', label: '작업 보관', match: 'archive' },
  { path: '/about', label: '정보', match: 'about' },
];

const LINK = 'inline-flex min-h-9 items-center gap-1 rounded-md px-3 text-sm';
const CURRENT = 'bg-teal-50 font-semibold text-teal-900 dark:bg-teal-950 dark:text-teal-100';
const PLAIN = 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800';

/** 위쪽 막대(로드맵 편집기 정책안 13.4의 공통 틀). 불러온 기준은 아래 상태 표시줄에만 적습니다. */
export function TopBar({ route }: { route: Route }) {
  const link = (item: NavItem, className: string): ReactNode => (
    <a key={item.path} href={href(item.path)} aria-current={route.name === item.match ? 'page' : undefined} className={className}>
      {item.label}
    </a>
  );
  const hidden = MORE.find((item) => item.match === route.name);
  return (
    <header className="border-b border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
        <a href={href('/')} className="flex items-center gap-2 font-semibold">
          <img src="./icons/favicon.svg" alt="" width={24} height={24} />
          <span>DSL 편집기</span>
        </a>
        <nav aria-label="주 메뉴" className="flex-1">
          <ul className="flex flex-wrap gap-1">
            {NAV.map((item) => (
              <li key={item.path}>{link(item, `${LINK} ${route.name === item.match ? CURRENT : PLAIN}`)}</li>
            ))}
            <li>
              <MoreMenu label={hidden ? hidden.label : '더 보기'} align="left" className={`${LINK} ${hidden ? CURRENT : PLAIN}`} testId="nav-more">
                {MORE.map((item) => link(item, route.name === item.match ? 'font-semibold' : ''))}
              </MoreMenu>
            </li>
          </ul>
        </nav>
      </div>
    </header>
  );
}
