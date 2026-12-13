import licenses from 'virtual:dsl-licenses';
import { EDITOR_REPO_URL, EDITOR_VERSION } from '../app/build-info.ts';
import { Card, ExternalLink, ScreenHeader } from '../components/ui.tsx';
import { GITHUB_API, GITHUB_RAW } from '../core/source/github.ts';
import { getTips } from '../tips/index.ts';

export function AboutScreen() {
  const tips = getTips();
  const latestChecked = tips ? tips.tips.reduce((latest, tip) => (tip.checked > latest ? tip.checked : latest), '') : null;
  return (
    <>
      <ScreenHeader title="정보" description="이 편집기의 판, 안전 규칙, 쓰는 부품입니다." />
      <div className="grid gap-4">
        <Card title="이 편집기">
          <dl className="kv">
            <dt>판</dt>
            <dd>
              <code data-testid="about-version">v{EDITOR_VERSION}</code>
            </dd>
            <dt>소스</dt>
            <dd>
              <ExternalLink href={EDITOR_REPO_URL}>GitHub 저장소</ExternalLink> · 새 판과 빌드 파일은 릴리스에서 내려받습니다.
            </dd>
            <dt>라이선스</dt>
            <dd>MIT</dd>
            <dt>쓰는 브라우저</dt>
            <dd>Chrome이나 Edge 최신판을 권합니다. 파일을 두 번 눌러 여는 방식(file://)은 지원하지 않습니다.</dd>
          </dl>
        </Card>

        <Card title="안전과 개인정보">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>로그인이 없고, GitHub 토큰을 받거나 저장하지 않으며, 저장소에 쓰지 않습니다. 라이브러리에 들어가는 길은 반영 zip으로 연 Pull Request와 관리자의 합치기뿐입니다.</li>
            <li>
              작업은 이 브라우저의 원문 보관소(IndexedDB <code>dsl-editor</code>)에만 저장하고 어디에도 보내지 않습니다. 같은 주소(github.io)를 쓰는 다른 사이트와 저장 이름이 겹치지 않게 했습니다.
            </li>
            <li>
              네트워크로 나가는 곳은 <code>{GITHUB_API}</code>(커밋·파일 목록 읽기, 반영 zip을 내보내기 직전의 main 확인, 브랜치로 Pull Request 찾기)와 <code>{GITHUB_RAW}</code>(파일 받기)뿐이고, 콘텐츠 보안 정책(CSP)으로 그 밖의 연결과 인라인 스크립트를 막습니다. 분석·광고 스크립트가 없습니다.
            </li>
            <li>들어오는 zip과 파일은 믿지 않고 검사합니다: 풀기 전에 500개·200MB 상한, 안전하지 않은 경로, 같은 이름, 링크, 암호화, 겹친 자료를 확인하고, 풀 때 CRC와 해시를 맞춥니다.</li>
          </ul>
        </Card>

        <Card title="함께 넣은 자료">
          <p className="text-sm">
            {tips
              ? `오늘의 토막상식 ${tips.tips.length}개(${Object.keys(tips.categories).length}분야), 최근 확인 ${latestChecked}. 첫 화면 카드에 열 때마다 하나씩 보입니다.`
              : '토막상식 자료를 읽지 못했습니다.'}
          </p>
        </Card>

        <Card title="쓰는 부품">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">이름</th>
                <th scope="col">판</th>
                <th scope="col">라이선스</th>
              </tr>
            </thead>
            <tbody>
              {licenses.map((item) => (
                <tr key={item.name}>
                  <td>
                    <code>{item.name}</code>
                  </td>
                  <td>{item.version}</td>
                  <td>{item.license}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted mt-2 text-sm">서비스 워커는 Workbox(MIT)로 만듭니다. 빌드와 시험 도구의 라이선스는 저장소의 package.json에서 볼 수 있습니다.</p>
        </Card>
      </div>
    </>
  );
}
