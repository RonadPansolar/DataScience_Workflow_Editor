import { Database, Workflow } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { formatRelative, shortSha } from '../app/format.ts';
import { useLibrarySummary } from '../app/library-summary.ts';
import { href, navigate } from '../app/router.ts';
import { appStore, useActiveSource, useAppState } from '../app/store.ts';
import { SaveStatusCard } from '../components/SaveStatusCard.tsx';
import { TipCard } from '../components/TipCard.tsx';
import { FileDrop } from '../components/FileDrop.tsx';
import { Card, FoldCard, ScreenHeader, StatusChip } from '../components/ui.tsx';

// 로드맵 개요와 데이터베이스 구조 요약은 페이지 속성을 읽는 코드가 커서 늦게 불러옵니다.
const LibraryCards = lazy(() => import('../components/home/LibraryCards.tsx'));

/** 두 편집기로 바로 들어가는 큰 단추 */
function EditorLaunchers() {
  const active = useActiveSource();
  const ready = useLibrarySummary(active);
  const dbMeta = ready ? `지식 베이스 ${ready.pages}쪽 · 템플릿 ${ready.templates}개` : active ? '페이지를 읽는 중…' : '라이브러리를 불러오면 페이지가 보입니다';
  const roadmapMeta = ready?.nodes !== null && ready?.nodes !== undefined
    ? `노드 ${ready.nodes} · 엣지 ${ready.edges}`
    : ready?.roadmapError
      ? '로드맵을 읽지 못함'
      : active
        ? '로드맵을 읽는 중…'
        : '라이브러리를 불러오면 로드맵이 그려집니다';
  return (
    <nav aria-label="편집기 열기" className="grid gap-4 sm:grid-cols-2">
      <a href={href('/db')} className="launch launch-db" data-testid="open-db-editor">
        <span className="launch-icon" aria-hidden="true">
          <Database className="size-8" />
        </span>
        <span className="launch-text">
          <span className="launch-title">데이터베이스 편집기</span>
          <span className="launch-desc">지식 베이스 페이지를 Obsidian처럼 탐색하고 고칩니다.</span>
          <span className="launch-meta">{dbMeta}</span>
        </span>
      </a>
      <a href={href('/roadmap')} className="launch launch-roadmap" data-testid="open-roadmap-editor">
        <span className="launch-icon" aria-hidden="true">
          <Workflow className="size-8" />
        </span>
        <span className="launch-text">
          <span className="launch-title">로드맵 편집기</span>
          <span className="launch-desc">로드맵과 방법, 슬롯, 어휘를 포토샵처럼 다룹니다.</span>
          <span className="launch-meta">{roadmapMeta}</span>
        </span>
      </a>
    </nav>
  );
}

function EmptyState() {
  const state = useAppState();
  const busy = Boolean(state.task) || Boolean(state.dbError);
  return (
    <Card title="시작하기">
      <p data-testid="empty-state">아직 불러온 라이브러리가 없습니다.</p>
      <p className="muted mt-1 text-sm">
        GitHub에서 라이브러리 main을 불러오거나, GitHub에서 내려받은 저장소 zip을 여세요. 다른 브라우저에서 내보낸 작업 보관 파일을 가져와도 됩니다.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => {
            navigate('/load');
            void appStore.loadFromGitHub();
          }}
        >
          GitHub에서 불러오기
        </button>
        <a className="btn btn-secondary" href={href('/archive')}>
          작업 보관 파일 가져오기
        </a>
      </div>
      <div className="mt-4">
        <FileDrop
          testId="home-zip-drop"
          label="저장소 zip 고르기"
          hint="GitHub의 라이브러리 저장소 화면에서 Code → Download ZIP으로 받은 파일입니다. 풀지 말고 그대로 엽니다."
          accept=".zip,application/zip"
          disabled={busy}
          onFile={(file) => {
            navigate('/load');
            void appStore.loadFromZip(file);
          }}
        />
      </div>
    </Card>
  );
}

export function HomeScreen() {
  const state = useAppState();
  const active = useActiveSource();
  return (
    <>
      <ScreenHeader
        title="첫 화면"
        description="라이브러리를 불러와 고치고, 반영 zip으로 내보냅니다. 작업은 이 브라우저에만 저장됩니다."
      />
      <div className="grid gap-4">
        <EditorLaunchers />
        <TipCard />
        {!state.ready ? <p className="muted">원문 보관소를 여는 중…</p> : null}
        {state.ready && !active ? <EmptyState /> : null}
        {active ? (
          <Suspense
            fallback={
              <Card title="로드맵 개요와 데이터베이스 구조 요약">
                <p className="muted">요약 화면을 여는 중…</p>
              </Card>
            }
          >
            <LibraryCards bundle={active} />
          </Suspense>
        ) : null}
        {active ? (
          <Card
            title="불러온 라이브러리"
            actions={
              <>
                <button type="button" className="btn btn-secondary" disabled={Boolean(state.task)} onClick={() => void appStore.checkLatestMain()}>
                  최신 {state.target.ref} 확인
                </button>
                <a className="btn btn-secondary" href={href('/load')}>
                  다시 불러오기
                </a>
              </>
            }
          >
            <p className="text-sm">
              기준{' '}
              <code>
                {active.ref ?? 'zip'}@{shortSha(active.commit)}
              </code>{' '}
              · {formatRelative(active.loadedAt)} 불러옴 · 파일 {active.files.length}개{' '}
              <a className="btn-link" href={href('/source')}>
                파일 목록과 해시 보기
              </a>
            </p>
            {active.warnings.length > 0 ? (
              <p className="mt-2 text-sm">
                <StatusChip tone="warn">확인할 점 {active.warnings.length}개</StatusChip> 원본 묶음 화면에서 봅니다.
              </p>
            ) : null}
          </Card>
        ) : null}
        <SaveStatusCard />
        <FoldCard id="home-about" title="편집기에서 할 수 있는 일">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>
              <strong>불러오기</strong>: GitHub의 라이브러리 main이나 저장소 zip을 열고, 파일의 해시가 저장소와 같은지 확인합니다.
            </li>
            <li>
              <strong>데이터베이스 편집기</strong>: 페이지와 속성을 Obsidian 표기로 고칩니다(<kbd>Mod+E</kbd>). 1초 뒤 초안으로 저장하고, 변환 규칙을 바로 검사합니다.
            </li>
            <li>
              <strong>로드맵 편집기</strong>: 판단, 최종 산출물, 화살표를 고치고, 방법군과 방법, 작업의 슬롯, 통제 어휘를 만듭니다. 커버리지 표에서 방법이 모자란 곳을 봅니다.
            </li>
            <li>
              <strong>편집 묶음</strong>: 고친 것을 반영 zip으로 내보내고, Pull Request와 저장소 검사 결과를 이어 봅니다.
            </li>
            <li>
              <strong>작업 보관</strong>: 이 브라우저의 작업을 파일로 옮깁니다. 한 번 연 뒤에는 인터넷이 끊겨도 편집기가 열립니다.
            </li>
          </ul>
          <p className="muted mt-3 text-sm">지금 쓸 수 없는 단추는 흐리게 보이고, 올리거나 누르면 까닭을 알려 줍니다.</p>
        </FoldCard>
      </div>
    </>
  );
}
