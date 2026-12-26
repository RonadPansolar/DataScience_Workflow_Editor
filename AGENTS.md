# 작업 안내 (AI 코딩 도구용)

이 저장소는 "DataScience 작업 프로세스 라이브러리"의 편집기 웹앱입니다. 서버 없이 브라우저에서 도는 공개 정적 웹앱이고, 사람용 설명은 README.md에 있습니다.

## 기준 문서

규칙의 기준은 claude.ai 프로젝트 "DataScience 작업 프로세스 라이브러리 - 관리자용 서버 구축"의 문서입니다. 작업을 시작하기 전에 먼저 읽습니다.

- `plan/편집기-웹앱-구축-계획.md`: 확정 사항, 구축 순서(7절)와 단계마다 넘어가는 기준, 점검표
- `db-editor/데이터베이스-편집기-시스템-정책-초안-1.md`~`-3.md`: 변환·미리보기·검사·반영 zip·적용·안전 규칙
- `roadmap-editor/로드맵-편집기-시스템-정책안-1.md`~`-6.md`: 로드맵 편집기, 공통 틀, 상태 표시, 출력, 공용 편집기

정책과 다르게 만들어야 하면 먼저 관리자에게 알리고, 정책을 고칠지 구현을 고칠지 결정을 받습니다.

## 반드시 지킬 것

- `main`에 직접 올리지 않고 Pull Request로만 올립니다. Pull Request를 합치지 않습니다(합치기는 관리자).
- 토큰, 키, 암호를 코드·문서·시험 자료에 넣지 않습니다. 편집기는 로그인과 GitHub 토큰이 없고 저장소에 쓰지 않습니다.
- 브라우저 코드(`src/`)는 Node 기능을 쓰지 않습니다. 네트워크 요청은 `api.github.com`과 `raw.githubusercontent.com`만 합니다. 새 연결이 필요하면 CSP(`vite/csp.ts`)와 정책을 함께 바꾸고 관리자의 결정을 받습니다.
- 들어오는 파일(zip, 작업 보관 파일, 붙여 넣은 글)은 `src/core/zip/read.ts`의 검사 층과 Zod 스키마를 거칩니다. 검사를 건너뛰는 길을 만들지 않습니다.
- 브라우저 저장 이름은 `dsl-editor`(IndexedDB)와 `dsl-editor:` 접두어를 씁니다. 라이브러리 사이트가 같은 출처(github.io)에서 쓰는 `dsl:roadmap:*` 키를 건드리지 않습니다.
- 화면 글과 문서는 한국어 합니다체로 씁니다. 메시지는 원인과 다음 행동을 말합니다(로드맵 편집기 정책안 13.5).
- 화면은 WCAG 2.2 AA를 지킵니다. 브라우저 시험의 axe 검사에서 위반이 없어야 합니다.
- 상대 경로 import에는 `.ts`/`.tsx` 확장자를 붙입니다(스크립트를 Node로 바로 돌리기 위해). enum, namespace, 매개변수 속성처럼 지워지지 않는 TypeScript 문법은 쓰지 않습니다.

## 화면 만들 때

화면 규칙(관리자 요청 2026-12-26). 새 화면과 고친 화면은 `tests/e2e/helpers.ts`의 `expectClearControls`를 지납니다(`tests/e2e/affordance.spec.ts`에 화면을 더함).

1. **누를 수 있는 것은 누를 수 있게 보인다.** 등급은 넷입니다: 주 단추(꽉 찬 강조색, 화면마다 하나, `.ps-button-primary`·`.btn-primary`), 보통 단추(테두리, 만들거나 바꾸는 일, `.ps-button`·`.btn-secondary`·`.obs-button`, 좁은 자리는 `-sm`·`-small`), 아이콘 단추(올리면 바탕, `aria-label` 필수), 밑줄 링크(**다른 자리로 가는 것만**, `.ps-link`·`.btn-link`·`.obs-link-button`). 커서는 `styles.css`의 바탕 규칙이 손 모양과 금지 모양을 정하므로 `cursor: default`로 덮지 않습니다. 못 누르는 것은 `title`이나 알림으로 까닭을 알립니다.
2. **한 정보는 한 자리에, 예외만 표시한다.** 같은 수나 이름을 두 곳에 적지 않습니다. 늘 같은 상태(쓰는 중, 연결됨, 편집 모드)는 적지 않고, 다를 때만 알립니다.
3. **화면마다 지금 하는 일에 쓰는 것만 연다.** 로드맵 편집기의 패널은 화면별로 따로 기억하고(`PANEL_KEY`), 표 화면은 표만으로 시작합니다.
4. **자주 고치는 것을 위에 펴 두고 나머지는 접는다.** 접는 칸은 `Fold`, 가끔 쓰는 일은 `MoreMenu`, 칸의 설명은 `useHint`("?" 단추)를 씁니다. 접은 칸의 제목 옆에는 안에 볼 것이 있는지(빈 필수 칸 수, 개수)를 적습니다.
5. **정책의 절 번호와 저장 이름은 화면에 적지 않는다.** 근거는 코드 주석에 적고, 저장 이름은 `<code>`로 감싸 "저장 이름 보이기"를 켤 때만 보이게 합니다. 규칙 번호(S-7 등)는 도움말로 이어지므로 적습니다.

- 편집기 화면은 `src/editors/`에 있습니다. 메뉴 막대, 도구 상자, 명령 팔레트, 단축키 안내는 한 명령 목록(`Command`)에서 만듭니다. 새 기능은 명령 목록에 먼저 더하고, 아직 동작하지 않으면 `disabledReason`에 언제 더해지는지 적습니다.
- 한 글자 단축키는 `keyScope: 'canvas'`로 두어 캔버스·도구 상자에 포커스가 있을 때만 동작하게 합니다(WCAG 2.1.4). 키는 `KeyboardEvent.code`로 비교합니다(`src/editors/shared/keys.ts`).
- 화면 영역은 `data-region` 속성으로 찾습니다. 렌더 중에 ref를 읽거나 쓰지 않습니다(eslint `react-hooks/refs`).
- 인라인 `style` 속성 문자열과 `<style>` 요소는 CSP가 막습니다. 모양은 클래스(`src/editors/editors.css`)로 주고, 위치·색 같은 값만 React `style` 객체(CSSOM)로 넣습니다.
- 첫 화면의 요약 숫자(`src/core/kb/summary.ts`, `src/core/roadmap/overview.ts`)는 라이브러리 사이트가 보여 주는 기준과 같게 셉니다. 사이트의 목록 규칙(`components/kb/collection-view.tsx`)이 바뀌면 함께 고칩니다.
- 도움말 글은 `help/<편집기>/*.md`(머리말: id, title, order, summary, sources)에 씁니다. ```` ```example ````은 입력과 결과, ```` ```source ````는 입력만, ```` ```bad ````는 쓰지 않는 표기입니다. 수식은 KaTeX가 읽지 못하면 빌드가 멈춥니다. 링크는 `https://` 주소나 `#help-<글 id>`만 씁니다.

치는 동안 저장하는 입력칸은 `PropsEditor.tsx`의 `TextField`를 쓰고, 소문자로 바꾸거나 공백을 빼는 칸은 `src/editors/shared/tidy-input.ts`의 `tidyInput`을 씁니다. 포커스가 있는 칸의 값을 바깥에서 바꿔 끼우면 커서가 맨 뒤로 가고 친 글자가 사라집니다(`tests/e2e/caret.spec.ts`).


## 반영 zip과 적용 도구

- 반영 zip의 형식은 `src/core/bundle/manifest.ts`의 스키마 하나로 정합니다. 편집기(쓰기·다시 읽기)와 적용 도구(`tools/apply-bundle/apply.ts`)가 같은 코드를 쓰므로, 형식을 바꾸면 `CHANGE_BUNDLE_SCHEMA_VERSION`과 정책(데이터베이스 편집기 정책 12.9)을 함께 고치고 관리자의 결정을 받습니다.
- 적용 도구는 라이브러리 복제본에 브랜치와 커밋만 만듭니다. 올리기, Pull Request 열기, 합치기를 도구에 넣지 않습니다. `git`은 `execFileSync`에 인자 배열로만 부릅니다(셸 문자열 금지).
- 반영 zip을 적용해 달라는 부탁을 받으면 claude.ai 프로젝트 문서 `plan/새-세션-시작-프롬프트.md`의 "반영 zip 적용 프롬프트"를 따릅니다.

## 변환기와 편집 묶음

- 변환 규칙의 기준은 데이터베이스 편집기 정책 4~9절입니다. 규칙을 바꾸면 `CONVERTER_VERSION`(`src/core/convert/types.ts`)을 올리고 규칙 표본(`tests/unit/convert-rules.test.ts`), 역변환·왕복 시험, `samples/all-syntax*.md`를 함께 고칩니다. 실제 라이브러리 왕복은 `pnpm test:live`가, 표본을 넣은 라이브러리 빌드는 `library-build.yml`(`tests/library/build-samples.ts`)이 봅니다.
- 코드 언어 목록(`src/core/convert/shiki-languages.ts`)은 `pnpm languages`로 만듭니다. 라이브러리의 Shiki 판이 바뀌면 devDependencies의 `shiki`를 같은 판으로 맞추고 다시 만듭니다(`pnpm languages --check`로 확인).
- 편집 묶음·초안·보관 원문은 `src/core/edit/`에 있습니다. 반영 zip은 편집기 화면이 아니라 `planBundle`·`exportBundle`이 만들고, 내려받기 전에 `readChangeBundle`로 다시 읽어 검사합니다.
- 원문 보관소 판(`DB_VERSION`)을 올릴 때는 upgrade에서 앞 판의 저장소를 지우지 않고, 작업 보관 파일의 `schemaVersion`과 앞 판 파일 읽기를 함께 고칩니다.
- 브라우저가 GitHub API를 부르는 곳은 불러오기, 최신 main 확인, 내보내기 직전 main 확인, 브랜치로 Pull Request 찾기입니다. 새 호출을 더하면 README의 횟수 안내와 정책을 함께 고치고 관리자의 결정을 받습니다.
- 시험용 라이브러리(`tests/helpers/fixture-library.ts`)의 지식 베이스 페이지는 변환기의 정규형으로 써 둡니다. 고치지 않은 페이지의 출력이 파일과 같아야 "바꾼 것 없음" 시험이 맞습니다.

## 편집 화면(4단계)

- 편집기는 CodeMirror 6이고 `src/editors/db/cm/`에 있습니다. CSP가 `<style>` 요소를 막으므로 편집기를 섀도 DOM 안에 두고(스타일은 `adoptedStyleSheets`), 모양은 `cm/theme.ts`의 `EditorView.theme`으로만 줍니다. 브라우저 시험의 locator는 섀도 DOM을 뚫으므로 그대로 씁니다.
- 빠른 미리보기는 `src/core/preview/`의 `srcdoc` 틀입니다. `sandbox`에 `allow-same-origin`을 넣지 않고, 틀의 스크립트·스타일(`FRAME_SCRIPT`·`FRAME_STYLE`)은 CSP 해시로 허용합니다(`vite/csp.ts`). 둘을 고치면 해시가 저절로 바뀌고, 단위 시험이 CSP와 맞는지 봅니다. 틀과는 `postMessage`로만 주고받습니다.
- 원문 보관소는 3판(`assets`·`snapshots`), 작업 보관 파일은 3판입니다. 이미지 해시는 IndexedDB 트랜잭션을 열기 전에 계산합니다(트랜잭션 안에서 기다리면 트랜잭션이 닫힘). 여러 초안·이미지를 바꾸는 일은 `applyDraftChanges` 하나로 묶고, 실패하면 아무것도 쓰지 않습니다.
- Mermaid는 문법 검사에만 쓰고 처음 쓸 때 내려받습니다. `vite/lazy-chunks.ts`가 Mermaid 묶음을 PWA 미리 저장에서 빼므로, 새로 늦게 불러오는 큰 부품도 같은 방식으로 뺍니다.
- 같은 페이지는 한 탭에서만 고칩니다(`src/app/edit-lock.ts`, Web Locks). 초안을 쓰는 코드는 잠금을 잡은 탭에서만 돌게 합니다.

## 로드맵 편집기(5단계)

- 로드맵 스키마·저장소 검사 규칙·배치 계산은 라이브러리의 공용 부품(`@dsl/schema`, `@dsl/validate`, `@dsl/roadmap-ui`)을 씁니다. 사본은 `vendor/dsl/`에 있고 `package.json`의 `link:` 의존으로 붙습니다. 사본을 손으로 고치지 않습니다. 라이브러리에서 고친 뒤 `pnpm dsl:sync <커밋>`으로 받고, `pnpm check`가 사본과 `dsl-packages.json`을 견줍니다. 부품은 편집기와 같은 엄격한 타입 설정으로 검사됩니다(라이브러리 `packages/tsconfig.json`).
- 로드맵 초안은 편집 묶음의 글 초안(`content/roadmap/crisp-dm.json`, `kind: 'text'`)입니다. 쓰기는 `src/core/roadmap/write.ts`(정책안 21.2) 하나로만 하고, main 파일을 읽어 그대로 쓰면 바이트가 같아야 합니다(`tests/unit/roadmap-edit.test.ts`, `pnpm test:live`). main과 같아지면 초안을 지웁니다.
- 순서 바꾸기는 작업 단계 페이지를 `order:` 줄만 바꾼 글 초안으로 같은 묶음에 넣습니다(정책안 4.2, 21.2의 10). 데이터베이스 편집기에서 그 페이지를 열면 역변환해 편집 원문으로 보이고, 고치면 페이지 초안이 됩니다.
- 판과 CHANGELOG는 편집할 때가 아니라 내보낼 때 main 기준으로 정합니다(`src/core/roadmap/prepare.ts`, 정책안 11절). CHANGELOG 한 줄을 고치면 CHANGELOG.md 글 초안에 그 줄을 둡니다.
- 검사 규칙은 저장소 검사와 같은 것(12.6)은 `@dsl/validate`의 결과와 문장을 그대로 쓰고, 나머지 N·E·G·H는 `src/core/roadmap/rules.ts`에 둡니다. 규칙 번호를 더하거나 바꾸면 도움말의 규칙 설명(정책안 20.4)도 함께 고칩니다. 확장 규칙(S·M·K·Q)은 6단계입니다.
- 캔버스는 `src/editors/roadmap/FlowCanvas.tsx`(React Flow 13.1)이고, 노드·엣지 그림은 공용 부품 `@dsl/roadmap-ui`를 그대로 씁니다. 편집용 표시(문제 수, 잇기 손잡이, 상자 크기 손잡이, 화면 낭독기 이름의 앞뒤)는 감싸는 쪽에서 얹고, 공용 부품을 고쳐야 하면 라이브러리에 Pull Request를 올립니다. 모양은 `editors.css`의 `--rm-*`·`--phase-*` 변수로 맞춥니다(`styles.css`의 `@theme inline`이 Fumadocs 색 이름을 잇습니다).
- 캔버스 조작은 모두 `src/core/roadmap/edit.ts`의 함수와 `runEdit` 하나를 거쳐 초안이 되고, 되돌리기 한 번으로 셉니다. 끌기·손잡이 같은 마우스 길을 더하면 끌지 않는 길(패널 입력란, 메뉴, 키)도 함께 둡니다(정책안 16.1).
- 5.1 엣지 규칙과 작업자 편집(작업자 편집 파일 스키마, 다시 얹기)은 공용 부품(`@dsl/validate/edges`, `@dsl/validate/roadmap-edit-check`, `@dsl/schema/roadmap-edit`)에 있고 라이브러리 사이트의 작업자 모드가 같은 코드를 씁니다. 로드맵 편집기 판(`ROADMAP_EDITOR_VERSION`, 커밋의 `Roadmap-Editor:` 줄)은 공용 부품의 값을 쓰고, 편집기 웹앱의 판(`package.json`)과 따로 올립니다(정책안 22.1, 24.7).
- 작업자 편집 가져오기(정책안 24.6)는 `src/core/roadmap/worker-import.ts`와 `src/editors/roadmap/WorkerImport.tsx`입니다. 받아들였는지는 초안에서 세므로(되돌리기와 어긋나지 않음) 따로 저장하지 않습니다. 받아들이기는 비교 보기에서도 `runEdit(…, anyMode)`로 하고, 편집 묶음·탭 잠금 규칙은 그대로입니다.
- 브라우저 시험의 axe 검사는 캔버스 노드(React Flow `data-id`)의 누를 크기(target-size)만 뺍니다. 개요 나무가 같은 일을 하는 단추이기 때문입니다(WCAG 2.5.8의 예외, `tests/e2e/helpers.ts`).

## 올리기 전에

```sh
pnpm check                      # lint, 타입, 단위 시험, 토막상식 검사
pnpm build && pnpm test:e2e     # 브라우저 시험
```

라이브러리의 검사 스크립트·스키마·MDX 설정·컴포넌트·템플릿을 따르는 코드를 바꿨으면 `tests/live/library-baseline.json`의 기준 커밋과 함께 확인합니다.

## 단계를 마칠 때

계획 7절의 "넘어가는 기준"을 관리자가 GitHub Pages 주소에서 직접 해 볼 수 있는 방법을 Pull Request 본문에 적습니다. 정책과 다르게 만든 점은 목록으로 따로 적습니다.
