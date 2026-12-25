# DataScience 작업 프로세스 라이브러리 편집기

[DataScience 작업 프로세스 라이브러리](https://github.com/RonadPansolar/DataScience_Workflow_Library)의 데이터베이스(지식 베이스 페이지)와 로드맵을 브라우저에서 고치고, 바꾼 내용을 반영 zip으로 내보내는 편집기 웹앱입니다. 서버 없이 브라우저에서만 돌고, 누구나 쓰고 내려받을 수 있습니다.

> **지금 판(1.0.0)은 반영 zip을 처음 내보낼 수 있는 판입니다(3단계).** 1·2단계(불러오기, 원본 묶음과 원문 보관소, 작업 보관 파일, 안전 규칙, 오프라인 열기, 첫 화면)에 더해, 데이터베이스 편집기에서 있는 페이지를 **편집 원문(Obsidian 표기)으로 고치고**, 편집 묶음으로 모아 **반영 zip으로 내보내고**, 적용·합치기 뒤 main을 다시 불러오면 묶음이 "합쳐짐"이 됩니다. 4단계의 변환기·역변환기 1.0.0이 들어 있습니다. 새 페이지 만들기, 실시간 미리보기, 이미지는 데이터베이스 편집기 1차(4단계 뒤쪽)에서, 로드맵 편집은 5단계에서 더해집니다. 아직 쓸 수 없는 메뉴와 도구는 흐리게 보이고, 누르면 언제 더해지는지 알려 줍니다.

## 화면

| 화면 | 주소 | 하는 일 |
| --- | --- | --- |
| 첫 화면 | `#/` | 두 편집기로 가는 큰 단추, 그 아래 오늘의 토막상식(열 때마다 다음 글, 60개를 겹치지 않고 한 바퀴, 이번 바퀴에서 본 글 목록), 로드맵 개요(단계 블록, 판·문제 수, 누르면 그 단계로), 데이터베이스 구조 요약(작성 현황·컬렉션·작업 단계·연결, 사이트와 같은 기준), 불러온 라이브러리, 저장 상태와 작업 보관 |
| 데이터베이스 편집기 | `#/db` | Obsidian과 같은 배치: 왼쪽 리본, 파일 탐색기와 찾기, 가운데 탭과 노트(제목·속성·본문), 오른쪽 개요와 연결(들어오는·나가는 링크), 아래 상태 표시줄. 빠른 전환(Ctrl/⌘+O), 명령 팔레트(Ctrl/⌘+P), 아주 작은 `?` 도움말 단추(글·표·코드·수식 작성, 편집 화면 쓰기). **편집(Ctrl/⌘+E)**: 실시간 미리보기와 원문 모드, 속성 칸, 자동완성(`[[`, `![[`, `#`, `> [!`), 이미지 끌어 놓기·붙여 넣기(WebP 변환), 빠른 미리보기 나란히, 검사 밑줄과 빠른 고침, 지난 상태(5분마다, 7일), 1초 뒤 초안 저장. 새 페이지(Ctrl/⌘+Alt+N), id 바꾸기·폴더 옮기기(F2), 폐기, 지우기. 같은 페이지는 한 탭에서만 고침. `#/db?open=<id>&edit=1`로 열면 바로 편집 |
| 로드맵 편집기 | `#/roadmap` | 포토샵과 같은 배치: 메뉴 막대(파일·편집·보기·도구·노드·엣지·배치·검사·창·도움말), 옵션 막대, 왼쪽 도구 상자, 개요·변경·찾기 패널, 캔버스(확대·축소, 미니맵, 흐름 보기, 미리보기 모드), 속성·슬롯·도움말 패널, 문제·변경 보고서·기록 패널, 상태 표시줄. 명령 팔레트와 단축키 안내. 작업 공간 색(어둡게가 기본, 밝게, 시스템 설정 따르기)은 보기 메뉴에서 바꿈. `#/roadmap?focus=<노드 id>`로 열면 그 노드를 60%로 보임 |
| 편집 묶음 | `#/bundle` | 편집 묶음 목록과 만들기, 바뀐 파일(새 페이지·새 이미지·수정·옮기기·지우기)과 내보내기 전 검사, 반영 zip·검토용 zip 내려받기(직전에 최신 main 확인), 기준 옮기기(세 방향 병합), 브랜치로 Pull Request 찾기(내보낸 묶음은 세션마다 한 번 저절로), 저장소 검사 보고서 넣기, 합쳐짐 확인. 아래 칸에서 받은 반영 zip을 열어 보고(zip 형식·경로·manifest·편집기 판·파일 해시 검사, 요약, 바뀌는 파일, 검사 결과, 커밋 메시지와 Pull Request 글, 차이, README) 편집 묶음으로 다시 가져옴 |
| 불러오기, 원본 묶음, 작업 보관, 정보 | `#/load`, `#/source`, `#/archive`, `#/about` | 1단계 기능 |

데이터베이스 편집기 도움말 글은 [`help/db-editor/`](help/db-editor)에 Markdown으로 있고, 빌드할 때 HTML로 바뀝니다. 수식은 라이브러리 사이트와 같은 판의 KaTeX(0.19.1)로 그리므로, 도움말에서 보이는 수식은 사이트에서도 읽힙니다.

## 쓰는 법

### 바로 쓰기

GitHub Pages 주소를 엽니다: <https://ronadpansolar.github.io/DataScience_Workflow_Editor/>

- 최신 Chrome이나 Edge를 권합니다. Firefox와 Safari에서도 동작합니다.
- 한 번 연 뒤에는 인터넷을 끊어도 열립니다. 브라우저의 "앱 설치"로 설치하면 바탕화면에서 바로 엽니다.
- 새 판이 배포되면 화면 위에 새로고침 안내가 뜹니다. 저장한 작업은 그대로 남습니다.

### 페이지를 고쳐 라이브러리에 반영하기

1. **불러오기**(`#/load`): GitHub에서 라이브러리 `main`을 불러옵니다.
2. **편집**: 데이터베이스 편집기에서 페이지를 열고 Ctrl/⌘+E. 새 페이지는 Ctrl/⌘+Alt+N(리본의 새 페이지 단추). 처음이면 편집 묶음(한국어 이름, 영문 요약)을 만듭니다. 그림은 편집 창에 끌어 놓거나 붙여 넣습니다. 고친 내용은 1초 뒤 초안으로 저장되고, 아래에 검사 결과(차단·경고·알림)가 보입니다. 자세한 것은 도움말 "편집 화면 쓰기"에 있습니다.
3. **내보내기**(`#/bundle`): 차단이 없으면 "반영 zip 내려받기". 편집기가 최신 `main`을 한 번 확인하고 `content-<날짜>-<영문 요약>.zip`을 내려받습니다.
4. **적용**: 새 Claude 세션에 zip을 올리고 프로젝트 문서 `plan/새-세션-시작-프롬프트.md`의 "반영 zip 적용 프롬프트"를 붙여 넣습니다(또는 zip 안 README대로 GitHub 웹에서 올림). 세션은 브랜치와 Pull Request만 만듭니다.
5. **확인과 합치기**: Pull Request의 검사를 보고 관리자가 합칩니다. 편집 묶음 화면에서 "브랜치로 Pull Request 찾기", 검사 보고서(check-report 산출물) 넣기를 할 수 있습니다.
6. **합쳐짐**: "main 다시 불러와 합쳐짐 확인"을 누르면 묶음이 "합쳐짐"으로 닫힙니다.

### 작업자 편집을 검토해 반영하기

라이브러리 사이트의 로드맵 화면(작업자 모드)에서 방문자가 "파일로 내보내기"로 받은 작업자 편집 파일(`*.dsl-roadmap-edit.json`)을 받으면:

1. 로드맵 편집기에서 편집 묶음을 열고 파일 → **작업자 편집 가져오기…**를 누르고, 창에 그 파일을 끌어다 놓거나 **파일 고르기**로 고른 뒤 **제안으로 보기**를 누릅니다. 형식이 맞지 않으면 받지 않고, 정본 판이 다르면 다시 얹은 뒤 뺀 항목을 보입니다.
2. 캔버스가 비교 보기로 바뀌고 제안이 파란 점선으로 깔립니다. 오른쪽 패널 "작업자 제안"에서 항목마다 받아들이거나 버립니다. 노드·연결선은 정본 id(`dec-…`, `b-…-yes` 등)로 바꿔 들어갑니다. 숨김은 참고로만 보입니다.
3. 그다음은 위의 "내보내기"부터 같습니다(로드맵 반영 zip, 판이 오름).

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
- **네트워크로 나가는 곳은 두 곳뿐입니다.** `https://api.github.com`(로그인 없이 시간당 60번 한도: 불러오기 한 번에 두 번, 반영 zip을 내보내기 직전의 main 확인 한두 번, 브랜치로 Pull Request 찾기 한 번. 내보낸 묶음을 편집 묶음 화면에서 열면 인터넷이 될 때 세션마다 한 번 저절로 찾음. 로드맵 묶음의 반영 zip을 내보내기 직전에는 열린 로드맵 Pull Request 확인(H-4)으로 열린 Pull Request 목록 한 번과 그 Pull Request마다 파일 목록 한 번)과 `https://raw.githubusercontent.com`(파일 받기). 콘텐츠 보안 정책(CSP)이 그 밖의 연결과 인라인 스크립트를 막고, 분석·광고 스크립트는 없습니다.
- **들어오는 파일은 믿지 않고 검사합니다.** zip은 풀기 전에 항목 수(500개)와 풀린 크기(200MB) 상한, `..`·절대 경로·Windows에서 못 쓰는 이름, 같은 이름, 링크, 암호화, 겹친 자료를 확인하고, 풀 때 CRC를 맞춥니다.

GitHub Pages의 편집기와 라이브러리 사이트는 같은 주소(`ronadpansolar.github.io`)를 쓰므로 브라우저 저장소의 출처가 같습니다. 편집기는 저장 이름을 `dsl-editor`로 나눠 라이브러리의 `dsl:roadmap:*` 저장 키와 겹치지 않게 했습니다. GitHub Pages는 응답 헤더를 바꿀 수 없어 CSP를 `<meta>`로 넣으므로, 다른 사이트가 편집기를 틀 안에 넣는 것을 막는 `frame-ancestors`는 걸 수 없습니다.

## 라이브러리 불러오기

| 방법 | 하는 일 | 인터넷 |
| --- | --- | --- |
| GitHub에서 | 브랜치(기본 `main`)의 커밋과 파일 목록을 API로 읽고, `content/`·`notebooks/`·`templates/` 파일을 raw 주소로 받아 Git blob SHA를 트리와 대조합니다 | 필요 |
| 저장소 zip | GitHub 저장소 화면의 Code → Download ZIP 파일을 엽니다. zip 설명에 GitHub가 적어 둔 커밋을 기준 커밋으로 씁니다 | 필요 없음 |

불러온 파일과 기준 커밋을 **원본 묶음**이라고 합니다. 원본 묶음마다 "경로와 SHA-256" 목록의 해시인 **지문**이 있어, 같은 커밋을 GitHub와 zip으로 불러오면 지문이 같은지 화면에서 바로 견줄 수 있습니다. 최근 묶음 다섯 개를 남기고, 합쳐지지 않은 편집 묶음이 기준으로 쓰는 묶음은 그보다 오래돼도 남깁니다.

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
| `pnpm check` | lint, 타입, 단위 시험, 토막상식 검사, 공용 부품 사본 확인을 한 번에 |
| `pnpm dsl:sync <커밋>` | 라이브러리 공용 부품(`packages/schema`·`validate`·`roadmap-ui`)을 그 커밋으로 받아 `vendor/dsl/`과 `dsl-packages.json`을 새로 씀(로드맵 편집기 정책안 24.7). `--check`는 사본이 잠금과 같은지만 봄 |
| `node tests/library/build-roadmap-sample.ts --repo <라이브러리 복제본>` | 로드맵 표본(판단 노드와 갈래 둘, 작업 순서 바꾸기)의 반영 zip을 만들어 적용. 그다음 복제본에서 `pnpm index`와 `pnpm build` |

### 폴더

```text
src/core/        브라우저 로직(화면과 무관): zip/(검사 층), source/(불러오기), store/(원문 보관소), archive/(작업 보관 파일),
                 bundle/(반영 zip: manifest 스키마, 쓰기, 다시 읽기, diff.patch, README),
                 convert/(변환기·역변환기: 편집 원문 ↔ 저장소 MDX, 규칙 P·B·I·L·C·T·A·X·U·R),
                 edit/(편집 묶음·초안·보관 원문, 내보내기 전 검사와 반영 zip, 다시 가져오기, 검사 보고서, main 확인),
                 kb/(속성 블록·본문 훑기·페이지 색인·구조 요약), roadmap/(로드맵 편집: 쓰기 규칙 write.ts, 조작 edit.ts, 검사 N·E·G·H rules.ts,
                 판과 바뀐 점 changes.ts, CHANGELOG·order 줄 files.ts, 내보내기 준비 prepare.ts, 배치·개요), library/(두 편집기가 쓰는 자료 만들기)
src/app/         상태 저장소, 주소(#/…) 처리, 표시 도우미, 편집기 자료 캐시, 저장 상태와 작업 보관 알림(save-status.ts),
                 변환기 색인과 KaTeX 수식 검사(convert-library.ts), 내보내기(단계·진행률·취소)·검사 보고서·Pull Request 찾기(edit-actions.ts),
                 로드맵 초안 저장과 순서 바꾸기(roadmap-actions.ts)
src/components/  위쪽 막대, 상태 표시줄, 알림, 확인 창, 토막상식 카드, 저장 상태 카드 등 화면 부품.
                 home/(첫 화면의 로드맵 개요와 데이터베이스 구조 요약, 늦게 불러옴)
src/screens/     첫 화면, 불러오기, 원본 묶음, 작업 보관, 편집 묶음(반영 zip 확인 포함), 정보
src/editors/     shared/(메뉴 막대, 명령 팔레트, 툴팁, 단축키, 패널 탭), db/(데이터베이스 편집기), roadmap/(로드맵 편집기), editors.css
src/help/        도움말 글 형식과 읽기
src/tips/        토막상식 스키마와 차례(localStorage `dsl-editor:tips`)
help/            도움말 글(Markdown). help/<편집기>/*.md
data/tips.json   오늘의 토막상식 60개
vite/            빌드 플러그인(CSP, 토막상식 검사, 부품 라이선스, 도움말)
tests/           unit/(Vitest), e2e/(Playwright), live/(라이브러리 추적), library/(라이브러리 빌드 시험 준비),
                 helpers/(시험용 라이브러리와 zip 만들기)
samples/         변환기의 모든 표기 표본과 기대 출력, Obsidian 표기 범위 표본, types/(유형별 표본 7개와 그림), extension/(견본 방법 3개와 어휘·템플릿, 라이브러리 시험 자료의 사본),
                 roadmap/(라이브러리 f1d89ff의 crisp-dm.json·CHANGELOG.md, 저장소 검사 조건 표본)
scripts/         토막상식 검사와 링크 점검, Shiki 언어 목록 만들기(gen-shiki-languages.ts), 공용 부품 받기(dsl-sync.ts)
vendor/dsl/      라이브러리 공용 부품(@dsl/schema, @dsl/validate, @dsl/roadmap-ui)의 고정 사본. 손으로 고치지 않음(dsl-packages.json)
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
| 라이브러리 빌드 시험(`library-build.yml`) | 변환기·표본·적용 도구를 바꾼 Pull Request, main | 기준 커밋의 라이브러리에 유형별 표본 7개와 그림을 반영 zip으로 만들어 적용 도구로 적용하고, 기존 페이지를 모두 왕복한 뒤 `pnpm index`와 사이트 빌드가 통과하는지 봄(데이터베이스 편집기 정책 13.2) |
| 라이브러리 추적(`library-track.yml`) | 매일 03:17 | 라이브러리 main을 불러와 GitHub와 zip의 묶음이 같은지, 두 편집기가 실제 로드맵·페이지를 읽는지, 편집기가 따르는 라이브러리 파일이 기준 커밋과 같은지 보고, main으로 라이브러리 빌드 시험을 돌림 |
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
