import { Database, Workflow } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { useLibrarySummary } from '../app/library-summary.ts';
import { href, navigate } from '../app/router.ts';
import { appStore, useActiveSource, useAppState } from '../app/store.ts';
import { SaveStatusCard } from '../components/SaveStatusCard.tsx';
import { SourceSummary } from '../components/SourceSummary.tsx';
import { TipCard } from '../components/TipCard.tsx';
import { Card, FilePickerButton, ScreenHeader } from '../components/ui.tsx';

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
          <span className="launch-desc">지식 베이스 페이지를 Obsidian처럼 탐색하고 고칩니다. 글·표·코드·수식 도움말이 들어 있습니다.</span>
          <span className="launch-meta">{dbMeta}</span>
        </span>
      </a>
      <a href={href('/roadmap')} className="launch launch-roadmap" data-testid="open-roadmap-editor">
        <span className="launch-icon" aria-hidden="true">
          <Workflow className="size-8" />
        </span>
        <span className="launch-text">
          <span className="launch-title">로드맵 편집기</span>
          <span className="launch-desc">CRISP-DM 로드맵을 포토샵처럼 메뉴·도구 상자·패널로 다룹니다. 쓸 수 있는 기능이 한눈에 보입니다.</span>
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
        <FilePickerButton
          label="저장소 zip 열기"
          accept=".zip,application/zip"
          disabled={busy}
          onFile={(file) => {
            navigate('/load');
            void appStore.loadFromZip(file);
          }}
        />
        <a className="btn btn-secondary" href={href('/archive')}>
          작업 보관 파일 가져오기
        </a>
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
        description="DataScience 작업 프로세스 라이브러리를 브라우저에서 불러와 고치고, 반영 zip으로 내보내는 편집기입니다. 서버와 로그인이 없고, 작업은 이 브라우저에만 저장됩니다."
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
                <a className="btn btn-secondary" href={href('/source')}>
                  파일 목록 보기
                </a>
                <button type="button" className="btn btn-secondary" disabled={Boolean(state.task)} onClick={() => void appStore.checkLatestMain()}>
                  최신 {state.target.ref} 확인
                </button>
                <a className="btn btn-secondary" href={href('/load')}>
                  다시 불러오기
                </a>
              </>
            }
          >
            <SourceSummary bundle={active} />
          </Card>
        ) : null}
        <SaveStatusCard />
        <Card title="이 판에서 할 수 있는 일">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>GitHub에서 라이브러리 main을 불러오고, 받은 파일의 해시가 저장소와 같은지 확인합니다. 저장소 zip을 열어 같은 커밋의 묶음과 지문을 견줍니다.</li>
            <li>첫 화면에서 로드맵 개요(단계 블록)와 데이터베이스 구조 요약을 보고, 단계나 페이지를 눌러 편집기의 그 자리로 갑니다.</li>
            <li>데이터베이스 편집기에서 페이지와 속성, 개요, 들어오고 나가는 링크를 보고 글·표·코드·수식 도움말을 읽습니다(읽기 전용).</li>
            <li>로드맵 편집기에서 불러온 로드맵을 캔버스에 그려 보고, 메뉴·도구 상자·명령 팔레트로 쓸 수 있는 기능을 둘러봅니다(읽기 전용). 작업 공간 색은 보기 메뉴에서 바꿉니다.</li>
            <li>작업 보관 파일로 이 브라우저의 작업을 내보내고 다른 브라우저에서 가져옵니다. 한 번 연 뒤에는 인터넷을 끊어도 편집기가 열립니다.</li>
            <li>
              <a className="btn-link" href={href('/bundle')}>
                반영 zip 확인
              </a>
              에서 반영 zip을 열어 적용하기 전에 파일 목록, 검사 결과, 커밋 메시지와 Pull Request 글, 기준 커밋과의 차이를 봅니다.
            </li>
          </ul>
          <p className="muted mt-3 text-sm">
            편집 묶음을 만들어 반영 zip으로 내보내는 일은 페이지 편집(4단계), 로드맵 편집(5단계)과 함께 더해집니다. 아직 쓸 수 없는 메뉴와 도구는 흐리게 보이고, 누르면 언제 더해지는지 알려 줍니다.
          </p>
        </Card>
      </div>
    </>
  );
}
