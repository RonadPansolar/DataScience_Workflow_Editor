# DataScience 작업 프로세스 라이브러리 편집기

[DataScience 작업 프로세스 라이브러리](https://github.com/RonadPansolar/DataScience_Workflow_Library)의 데이터베이스(지식 베이스 페이지)와 로드맵을 브라우저에서 고치고, 바꾼 내용을 반영 zip으로 내보내는 편집기 웹앱입니다. 서버 없이 브라우저에서만 돌고, 누구나 쓰고 내려받을 수 있습니다.

> **지금 판(0.1.0)은 1단계 골격과 2단계 첫 화면, 두 편집기의 화면 틀에 3단계의 바탕(반영 zip 형식, 반영 zip 확인 화면, 적용 도구)을 더한 판입니다.** 라이브러리 불러오기, 원본 묶음과 원문 보관소, 작업 보관 파일, 안전 규칙(CSP, zip 검사), 오프라인 열기, 첫 화면의 로드맵 개요·데이터베이스 구조 요약·저장 상태·오늘의 토막상식, 시험과 배포 작업이 들어 있고, 데이터베이스 편집기와 로드맵 편집기는 불러온 라이브러리를 **읽기 전용**으로 보여 줍니다. 편집 묶음을 만들어 반영 zip으로 내보내는 일은 페이지 편집(4단계), 로드맵 편집(5단계)과 함께 더해집니다. 아직 쓸 수 없는 메뉴와 도구는 흐리게 보이고, 누르면 언제 더해지는지 알려 줍니다.

## 화면

| 화면 | 주소 | 하는 일 |
| --- | --- | --- |
| 첫 화면 | `#/` | 두 편집기로 가는 큰 단추, 그 아래 오늘의 토막상식(열 때마다 다음 글, 60개를 겹치지 않고 한 바퀴, 이번 바퀴에서 본 글 목록), 로드맵 개요(단계 블록, 판·문제 수, 누르면 그 단계로), 데이터베이스 구조 요약(작성 현황·컬렉션·작업 단계·연결, 사이트와 같은 기준), 불러온 라이브러리, 저장 상태와 작업 보관 |
| 데이터베이스 편집기 | `#/db` | Obsidian과 같은 배치: 왼쪽 리본, 파일 탐색기와 찾기, 가운데 탭과 노트(제목·속성·본문), 오른쪽 개요와 연결(들어오는·나가는 링크), 아래 상태 표시줄. 빠른 전환(Ctrl/⌘+O), 명령 팔레트(Ctrl/⌘+P), 아주 작은 `?` 도움말 단추(글·표·코드·수식 작성) |
| 로드맵 편집기 | `#/roadmap` | 포토샵과 같은 배치: 메뉴 막대(파일·편집·보기·도구·노드·엣지·배치·검사·창·도움말), 옵션 막대, 왼쪽 도구 상자, 개요·변경·찾기 패널, 캔버스(확대·축소, 미니맵, 흐름 보기, 미리보기 모드), 속성·슬롯·도움말 패널, 문제·변경 보고서·기록 패널, 상태 표시줄. 명령 팔레트와 단축키 안내. 작업 공간 색(어둡게가 기본, 밝게, 시스템 설정 따르기)은 보기 메뉴에서 바꿈. `#/roadmap?focus=<노드 id>`로 열면 그 노드를 60%로 보임 |
| 반영 zip 확인 | `#/bundle` | 반영 zip을 적용하기 전에 엶: zip 형식·경로·manifest·편집기 판·파일 해시 검사, 요약(적용할 수 있는지, 기준 커밋, 브랜치, 라벨), 바뀌는 파일, 검사 결과, 커밋 메시지와 Pull Request 글(복사 단추), 기준 커밋과의 차이, README. 아무것도 저장하거나 바꾸지 않음 |
| 불러오기, 원본 묶음, 작업 보관, 정보 | `#/load`, `#/source`, `#/archive`, `#/about` | 1단계 기능 |

데이터베이스 편집기 도움말 글은 [`help/db-editor/`](help/db-editor)에 Markdown으로 있고, 빌드할 때 HTML로 바뀝니다. 수식은 라이브러리 사이트와 같은 판의 KaTeX(0.16.47)로 그리므로, 도움말에서 보이는 수식은 사이트에서도 읽힙니다.

## 쓰는 법

### 바로 쓰기

GitHub Pages 주소를 엽니다: <https://ronadpansolar.github.io/DataScience_Workflow_Editor/>

- 최신 Chrome이나 Edge를 권합니다. Firefox와 Safari에서도 동작합니다.
- 한 번 연 뒤에는 인터넷을 끊어도 열립니다. 브라우저의 "앱 설치"로 설치하면 바탕화면에서 바로 엽니다.
- 새 판이 배포되면 화면 위에 새로고침 안내가 뜹니다. 저장한 작업은 그대로 남습니다.

### 내려받아 쓰기

[릴리스](https://github.com/RonadPansolar/DataScience_Workflow_Editor/releases)에서 판마다 빌드 결과 zip과 SHA-256 파일을 받을 수 있습니다.

1. `DataScience_Workflow_Editor-vX.Y.Z.zip`과 `.zip.sha256`을 받습니다.
2. SHA-256이 같은지 확인합니다. Windows PowerShell은 `Get-FileHash .\DataScience_Workflow_Editor-vX.Y.Z.zip -Algorithm SHA256`, macOS·Linux는 `shasum -a 256 DataScience_Workflow_Editor-vX.Y.Z.zip`.
3. 풀어서 나온 폴더를 정적 웹 호스팅이나 정적 웹 서버에 올려 엽니다. 어느 하위 주소에 올려도 됩니다.

브라우저 보안 때문에 파일을 두 번 눌러 여는 방식(`file://`)은 지원하지 않습니다.

### 소스로 빌드하기

Node.js 22.18 이상(CI는 24)과 pnpm 10이 필요합니다.

```sh
pnpm install --frozen-lockfile
pnpm build      # dist/ 에 정적 파일이 생깁니다
```

## 하는 일과 하지 않는 일

- **로그인과 토큰이 없고, 저장소에 쓰지 않습니다.** 편집한 결과는 반영 zip으로 내려받고, 처음에는 Claude 세션이, 익숙해지면 관리자가 GitHub 웹으로 라이브러리 저장소에 Pull Request를 엽니다. 합치기는 관리자만 합니다.
- **작업은 이 브라우저에만 저장합니다.** 원문 보관소는 브라우저 IndexedDB(`dsl-editor`)이고 어디에도 보내지 않습니다. 다른 기기나 브라우저로 옮길 때는 작업 보관 파일을 씁니다.
- **네트워크로 나가는 곳은 두 곳뿐입니다.** `https://api.github.com`(커밋과 파일 목록 읽기: 불러오기 한 번에 두 번, 로그인 없이 시간당 60번 한도)과 `https://raw.githubusercontent.com`(파일 받기). 콘텐츠 보안 정책(CSP)이 그 밖의 연결과 인라인 스크립트를 막고, 분석·광고 스크립트는 없습니다.
- **들어오는 파일은 믿지 않고 검사합니다.** zip은 풀기 전에 항목 수(500개)와 풀린 크기(200MB) 상한, `..`·절대 경로·Windows에서 못 쓰는 이름, 같은 이름, 링크, 암호화, 겹친 자료를 확인하고, 풀 때 CRC를 맞춥니다.

GitHub Pages의 편집기와 라이브러리 사이트는 같은 주소(`ronadpansolar.github.io`)를 쓰므로 브라우저 저장소의 출처가 같습니다. 편집기는 저장 이름을 `dsl-editor`로 나눠 라이브러리의 `dsl:roadmap:*` 저장 키와 겹치지 않게 했습니다. GitHub Pages는 응답 헤더를 바꿀 수 없어 CSP를 `<meta>`로 넣으므로, 다른 사이트가 편집기를 틀 안에 넣는 것을 막는 `frame-ancestors`는 걸 수 없습니다.

## 라이브러리 불러오기

| 방법 | 하는 일 | 인터넷 |
| --- | --- | --- |
| GitHub에서 | 브랜치(기본 `main`)의 커밋과 파일 목록을 API로 읽고, `content/`·`notebooks/`·`templates/` 파일을 raw 주소로 받아 Git blob SHA를 트리와 대조합니다 | 필요 |
| 저장소 zip | GitHub 저장소 화면의 Code → Download ZIP 파일을 엽니다. zip 설명에 GitHub가 적어 둔 커밋을 기준 커밋으로 씁니다 | 필요 없음 |

불러온 파일과 기준 커밋을 **원본 묶음**이라고 합니다. 원본 묶음마다 "경로와 SHA-256" 목록의 해시인 **지문**이 있어, 같은 커밋을 GitHub와 zip으로 불러오면 지문이 같은지 화면에서 바로 견줄 수 있습니다. 최근 묶음 다섯 개를 남깁니다.

## 개발

| 명령 | 하는 일 |
| --- | --- |
| `pnpm dev` | 개발 서버 |
| `pnpm build` | 정적 빌드(`dist/`). 빌드할 때 `data/tips.json`을 스키마로 검사하고, `help/`의 도움말을 HTML로 바꿉니다(수식을 KaTeX가 읽지 못하면 빌드가 멈춤) |
| `pnpm lint`, `pnpm typecheck` | 코드 검사와 타입 검사 |
| `pnpm test` | 단위 시험(zip 검사, 불러오기, 원문 보관소, 작업 보관 파일, 반영 zip 쓰기·다시 읽기·변조 거부, diff.patch, 적용 도구(임시 Git 저장소), 토막상식 차례, 페이지 색인, 로드맵 배치·검사, 첫 화면 요약 숫자, 작업 보관 알림, 도움말 그리기, 단축키) |
| `pnpm apply-bundle <반영 zip> --repo <라이브러리 복제본>` | 반영 zip 적용 도구(아래 "반영 zip 적용 도구") |
| `pnpm test:e2e` | 브라우저 시험. 먼저 `pnpm build`와 `pnpm exec playwright install chromium firefox webkit` |
| `pnpm test:live` | 실제 라이브러리 main을 불러오는 추적 시험(인터넷 필요) |
| `pnpm tips:check`, `pnpm tips:links` | 토막상식 스키마 검사, 링크 점검 |
| `pnpm check` | lint, 타입, 단위 시험, 토막상식 검사를 한 번에 |

### 폴더

```text
src/core/        브라우저 로직(화면과 무관): zip/(검사 층), source/(불러오기), store/(원문 보관소), archive/(작업 보관 파일),
                 bundle/(반영 zip: manifest 스키마, 쓰기, 다시 읽기, diff.patch, README),
                 kb/(속성 블록·본문 훑기·페이지 색인·구조 요약), roadmap/(로드맵 스키마·배치·검사·개요), library/(두 편집기가 쓰는 자료 만들기)
src/app/         상태 저장소, 주소(#/…) 처리, 표시 도우미, 편집기 자료 캐시, 저장 상태와 작업 보관 알림(save-status.ts)
src/components/  위쪽 막대, 상태 표시줄, 알림, 확인 창, 토막상식 카드, 저장 상태 카드 등 화면 부품.
                 home/(첫 화면의 로드맵 개요와 데이터베이스 구조 요약, 늦게 불러옴)
src/screens/     첫 화면, 불러오기, 원본 묶음, 작업 보관, 반영 zip 확인, 정보
src/editors/     shared/(메뉴 막대, 명령 팔레트, 툴팁, 단축키, 패널 탭), db/(데이터베이스 편집기), roadmap/(로드맵 편집기), editors.css
src/help/        도움말 글 형식과 읽기
src/tips/        토막상식 스키마와 차례(localStorage `dsl-editor:tips`)
help/            도움말 글(Markdown). help/<편집기>/*.md
data/tips.json   오늘의 토막상식 60개
vite/            빌드 플러그인(CSP, 토막상식 검사, 부품 라이선스, 도움말)
tests/           unit/(Vitest), e2e/(Playwright), live/(라이브러리 추적), helpers/(시험용 라이브러리와 zip 만들기)
scripts/         토막상식 검사와 링크 점검
tools/           apply-bundle/(반영 zip 적용 도구. Node에서 돌고, 웹앱에는 들어가지 않음)
```

### 반영 zip 적용 도구

반영 zip을 라이브러리 저장소 복제본에 적용하는 Node 스크립트입니다(데이터베이스 편집기 정책 12.10). Claude 세션이 쓰고, 관리자 PC에는 설치하지 않습니다. 브라우저 편집기와 같은 코드(`src/core/bundle/`)로 zip을 검사합니다.

```sh
pnpm install --frozen-lockfile   # 편집기 저장소에서 한 번(도구가 zod·fflate를 씀)
# 라이브러리 복제본은 최신 main에, 커밋하지 않은 변경이 없어야 합니다
git -C ../DataScience_Workflow_Library fetch origin && git -C ../DataScience_Workflow_Library switch main && git -C ../DataScience_Workflow_Library pull --ff-only
node tools/apply-bundle/apply.ts content-2026-12-20-feature-scaling.zip --repo ../DataScience_Workflow_Library --dry-run
node tools/apply-bundle/apply.ts content-2026-12-20-feature-scaling.zip --repo ../DataScience_Workflow_Library
```

- 확인하는 것: zip 검사 층과 manifest 스키마, `applicable`, 편집기 판(도구보다 새로우면 멈춤), 파일 목록과 SHA-256, 복제본의 저장소 이름, 깨끗한 작업 트리, `main`과 `origin/main`이 같은지, 기준 커밋 뒤 `main`에서 묶음의 파일이 바뀌지 않았는지(manifest의 `baseSha256`), 브랜치가 이미 있는지, 경로의 심볼릭 링크, 로드맵 묶음이면 열린 로드맵 Pull Request
- 하는 것: manifest의 브랜치를 `main`에서 만들고, 추가·수정·삭제·이름 바꾸기를 한 뒤 manifest의 커밋 메시지로 커밋 하나를 만듭니다. 커밋 전에 넣을 파일 목록과 내용을 manifest와 다시 맞춥니다.
- 로드맵 묶음(`content/roadmap/`을 바꾸는 묶음)은 `content/roadmap/`을 바꾸는 다른 열린 Pull Request가 있으면 멈춥니다(로드맵 편집기 정책안 H-4). 열린 Pull Request는 `gh api`(REST)로 읽습니다.
- 하지 않는 것: 올리기(push), Pull Request 열기, 합치기. 끝나면 다음 차례(적용 전 검사 `pnpm index --report`, `git push`, `gh api …/pulls`로 Pull Request 열기와 라벨)를 알려 줍니다. Claude 세션에서는 GraphQL을 쓰는 `gh pr create`를 쓸 수 없어 REST 호출을 적습니다.
- `--onto-existing`: 저장소 검사가 실패해 고쳐서 다시 내보낸 zip을 이미 있는 묶음 브랜치에 커밋으로 더합니다. 그 브랜치에 묶음 밖의 변경이 있으면 멈춥니다.
- 끝 코드: 0 적용함(또는 `--dry-run` 통과), 1 사용법 오류, 2 zip을 적용할 수 없음, 3 저장소 상태나 충돌로 멈춤. `--json`은 결과를 JSON으로 냅니다.

### GitHub Actions

| 작업 | 언제 | 하는 일 |
| --- | --- | --- |
| 시험(`ci.yml`) | Pull Request(쌓아 올린 것 포함), main | 코드 검사와 단위 시험(적용 도구 포함), 빌드, 브라우저 시험(Chromium·Firefox·WebKit) |
| Pages 배포(`pages.yml`) | main | 검사 뒤 빌드해 GitHub Pages에 올림 |
| 릴리스(`release.yml`) | 태그 `vX.Y.Z` | 빌드 zip과 SHA-256을 릴리스에 올림 |
| 라이브러리 추적(`library-track.yml`) | 매일 03:17 | 라이브러리 main을 불러와 GitHub와 zip의 묶음이 같은지, 두 편집기가 실제 로드맵·페이지를 읽는지, 편집기가 따르는 라이브러리 파일이 기준 커밋과 같은지 봄 |
| 토막상식 링크 점검(`tips-links.yml`) | 매주 월요일 09:41 | 응답이 없거나 4xx·5xx인 링크를 이슈로 올림 |

### 새 판 내기

1. `package.json`의 `version`과 `CHANGELOG.md`를 고치는 Pull Request를 합칩니다.
2. GitHub의 Releases → Draft a new release에서 새 태그 `vX.Y.Z`(package.json과 같은 판)로 릴리스를 만듭니다.
3. 릴리스 작업이 빌드 zip과 SHA-256을 그 릴리스에 붙입니다.

## 기여

- 모든 변경은 Pull Request로 올리고, 시험이 통과해야 합칩니다. 합치기는 관리자가 합니다.
- 규칙의 기준은 claude.ai 프로젝트 "DataScience 작업 프로세스 라이브러리 - 관리자용 서버 구축"의 문서(`plan/편집기-웹앱-구축-계획.md`, 데이터베이스 편집기 정책, 로드맵 편집기 정책안)입니다. AI 코딩 도구는 [AGENTS.md](AGENTS.md)를 먼저 읽습니다.

## 라이선스

[MIT](LICENSE)
