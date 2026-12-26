import { Database, Workflow } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { useLibrarySummary } from '../app/library-summary.ts';
import { href, navigate } from '../app/router.ts';
import { appStore, useActiveSource, useAppState } from '../app/store.ts';
import { SaveStatusCard } from '../components/SaveStatusCard.tsx';
import { SourceSummary } from '../components/SourceSummary.tsx';
import { TipCard } from '../components/TipCard.tsx';
import { FileDrop } from '../components/FileDrop.tsx';
import { Card, ScreenHeader } from '../components/ui.tsx';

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
          <span className="launch-desc">지식 베이스 페이지를 Obsidian처럼 탐색하고 고칩니다. 글·표·코드·수식과 편집 화면 도움말이 들어 있습니다.</span>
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
            <li>
              데이터베이스 편집기에서 페이지와 속성, 개요, 링크를 보고, 편집(<kbd>Mod+E</kbd>)으로 페이지를 편집 원문(Obsidian 표기)으로 고칩니다. 고친 내용은 1초 뒤 초안으로 저장되고, 변환 규칙 검사와 출력(MDX)을 바로 봅니다.
            </li>
            <li>로드맵 편집기에서 편집 묶음을 열고 판단·최종 산출물·화살표를 더하고 고칩니다. 화살표는 방향, 꺾이는 자리, 글자 자리를 끌어서 정합니다. 라이브러리 사이트에서 받은 작업자 편집 파일도 가져와 항목마다 받아들입니다.</li>
            <li>로드맵 편집기의 "분류 체계" 탭에서 방법군과 방법을 만들고 옮기고, 방법의 역할·받는 데이터·파라미터를 폼으로 채웁니다. 본문은 데이터베이스 편집기에서 씁니다.</li>
            <li>작업마다 슬롯을 두어 고를 방법군을 정하고, 커버리지 표에서 고를 방법이 모자란 곳을 봅니다. 방법과 슬롯이 함께 쓰는 통제 어휘도 어휘 표에서 더하고 폐기합니다.</li>
            <li>작업 보관 파일로 이 브라우저의 작업을 내보내고 다른 브라우저에서 가져옵니다. 한 번 연 뒤에는 인터넷을 끊어도 편집기가 열립니다.</li>
            <li>
              <a className="btn-link" href={href('/bundle')}>
                편집 묶음
              </a>
              에서 고친 페이지를 반영 zip으로 내보내고(Claude 세션이나 GitHub 웹으로 적용), Pull Request를 찾고 저장소 검사 보고서를 넣습니다. 합친 뒤 main을 다시 불러오면 묶음이 "합쳐짐"이 됩니다. 받은 반영 zip을 열어 보거나 편집 묶음으로 다시 가져올 수도 있습니다.
            </li>
          </ul>
          <p className="muted mt-3 text-sm">
            지금 쓸 수 없는 메뉴와 도구는 흐리게 보이고, 누르면 까닭을 알려 줍니다.
          </p>
        </Card>
      </div>
    </>
  );
}
