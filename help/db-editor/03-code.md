---
id: code
title: 코드 작성
order: 3
summary: 인라인 코드와 코드 블록, 언어 이름, 코드 탭, Mermaid, 노트북 셀 같은 확장 블록을 쓰는 법입니다.
sources:
  - title: "GitHub Flavored Markdown Spec: Fenced code blocks"
    url: https://github.github.com/gfm/#fenced-code-blocks
  - title: "Obsidian 도움말: Basic formatting syntax(Code)"
    url: https://obsidian.md/help/syntax
  - title: "Shiki: Languages"
    url: https://shiki.style/languages
  - title: "Mermaid: About Mermaid"
    url: https://mermaid.js.org/intro/
  - title: "프로젝트 문서: 데이터베이스 편집기 시스템 정책 1/3(B-23~B-29, B-33), 2/3(X-1~X-7)"
---

코드는 **인라인 코드**와 **코드 블록** 두 가지로 씁니다. 코드 안의 글자는 편집기의 어떤 변환 규칙도 바꾸지 않으므로, 쓴 그대로 사이트에 보입니다.

## 인라인 코드

문장 안의 함수 이름, 열 이름, 파일 경로는 백틱 `` ` `` 하나로 감쌉니다.

```example
`df.isna().sum()`으로 열마다 결측치 개수를 셉니다. 파일은 `data/customers.csv`에 있습니다.
```

코드 안에 백틱이 있으면 백틱 두 개로 감싸고, 안쪽 앞뒤에 공백을 한 칸 둡니다.

```example
마크다운에서 인라인 코드는 `` `코드` ``처럼 씁니다.
```

## 코드 블록

여러 줄 코드는 백틱 세 개(```` ``` ````) 줄로 위아래를 감쌉니다. 여는 줄 바로 뒤에 **언어 이름**을 쓰면 사이트가 색을 입혀 보여 줍니다.

````example
```python
import pandas as pd

df = pd.read_csv("data/customers.csv", encoding="cp949")
print(df.shape)
```
````

- 닫는 줄의 백틱 수는 여는 줄보다 적으면 안 됩니다. 보통 같은 수로 씁니다.
- 언어 이름은 소문자로 씁니다. 대문자로 써도 저장할 때 소문자로 바뀝니다.
- 물결표 펜스(`~~~`)는 저장할 때 백틱 펜스로 바뀝니다.
- 네 칸 들여쓰기로 만든 코드는 사이트(MDX)가 받지 않아 언어 없는 코드 블록으로 바뀝니다. 처음부터 백틱 펜스로 씁니다.

### 코드 블록 안에 코드 블록 보이기

마크다운 사용법을 설명하느라 코드 블록 자체를 보여야 할 때는, 바깥 펜스를 안쪽보다 **백틱 하나 더 길게** 씁니다. 편집기는 저장할 때 바깥 펜스를 안쪽에서 가장 긴 백틱 줄보다 하나 길게 맞춥니다.

`````example
````markdown
```python
print("안쪽 코드 블록")
```
````
`````

## 언어 이름

사이트는 Shiki 4.6.1로 코드에 색을 입힙니다. 아래 이름(또는 별칭)을 쓰면 색이 들어가고, Shiki가 모르는 이름은 저장할 때 언어 없이 출력됩니다.

| 언어 | 이름 | 같은 뜻의 별칭 |
| --- | --- | --- |
| Python | `python` | `py` |
| R | `r` | |
| SQL | `sql` | |
| 셸(bash 등) | `shellscript` | `bash`, `sh`, `shell`, `zsh` |
| 셸 입력과 출력 | `shellsession` | `console` |
| PowerShell | `powershell` | `ps`, `ps1`, `pwsh` |
| JSON | `json`, `jsonc`, `jsonl` | |
| YAML | `yaml` | `yml` |
| TOML | `toml` | |
| INI | `ini` | `properties` |
| CSV, TSV | `csv`, `tsv` | |
| Markdown | `markdown` | `md` |
| LaTeX | `latex`, `tex` | |
| Dockerfile | `docker` | `dockerfile` |
| Diff | `diff` | |
| JavaScript | `javascript` | `js`, `cjs`, `mjs` |
| TypeScript | `typescript` | `ts`, `cts`, `mts` |
| HTML, CSS | `html`, `css` | |
| Julia | `julia` | `jl` |
| Java, Scala | `java`, `scala` | |
| C, C++ | `c`, `cpp` | `c++` |
| Mermaid | `mermaid` | `mmd` |
| 색 없는 글자 | `text` | `txt`, `plain` |

- 실행 결과나 로그처럼 색이 필요 없는 글은 `text`로 씁니다.
- 언어 이름이 `math`인 코드 블록은 `text`로 바뀝니다. 수식은 `$$`로 씁니다([수식 작성](#help-math) 참고).
- 언어 이름 뒤에는 아래 `tab="…"`만 남고, 다른 정보 글자는 지워집니다.

## 코드 탭

같은 일을 하는 코드를 여러 언어로 보일 때는 `tab="이름"`을 붙인 코드 블록을 빈 줄만 사이에 두고 연달아 씁니다. 사이트에서 탭 하나로 묶여 보입니다.

````source
```python tab="pandas"
df["age"] = df["age"].fillna(0)
```

```sql tab="SQL"
SELECT COALESCE(age, 0) AS age FROM customers;
```
````

## Mermaid 흐름도

언어 이름이 `mermaid`인 코드 블록은 사이트에서 그림으로 그려집니다. 사이트의 Mermaid가 읽지 못하는 그림은 막힙니다.

````source
```mermaid
flowchart LR
  A[데이터 수집] --> B{품질 충분?}
  B -- 예 --> C[데이터 준비]
  B -- 아니오 --> A
```
````

Mermaid 노드에 붙인 `internal-link` 클래스는 Obsidian에서만 링크가 되고, 사이트에서는 링크가 되지 않습니다.

## 라이브러리 전용 코드 블록

라이브러리 사이트에만 있는 기능은 정해진 언어 이름의 코드 블록에 YAML로 씁니다. Obsidian에서 열어도 코드 블록으로 보일 뿐 내용이 깨지지 않습니다.

### 노트북 셀(`notebook`)

노트북 파일의 라벨 붙은 셀을 코드와 실행 결과째 보여 줍니다. 결과를 손으로 붙여 넣지 않고 노트북 셀을 씁니다.

````source
```notebook
src: notebooks/pandas/pandas-read-csv.ipynb#read-basic
hideCode: true
```
````

| 키 | 뜻 |
| --- | --- |
| `src`(꼭) | `노트북 경로#라벨`. 본문이 경로 한 줄뿐이면 `src`로 봅니다 |
| `hideCode` | `true`면 코드를 숨기고 결과만 |
| `hideOutput` | `true`면 결과를 숨기고 코드만 |

파일이나 라벨이 없거나 모르는 키가 있으면 막힙니다.

### 선행 조건(`prerequisites`)

작업 단계 페이지에서 앞 작업과 가져올 산출물을 보여 주는 자리입니다. 내용 없이 씁니다.

````source
```prerequisites
```
````

### 목록 뷰(`collection`)와 카드 묶음(`cards`)

````source
```collection
collection: step
layout: table
filter:
  phase: du
columns: [title, crisp_task, outputs, status]
```

```cards
- title: 작업 단계
  href: /kb/steps
  text: 이 단계에서 무엇을 해야 하나?
```
````

`collection`은 `all`, `step`, `theory`, `code`, `error`, `term`, `guide` 가운데 하나이고, `layout`은 `table`, `board`, `gallery`, `list` 가운데 하나입니다. 카드의 `page`에 페이지 id를 쓰면 그 페이지의 사이트 주소로 바뀝니다.

## 좋은 코드 블록을 위한 습관

- 코드 블록 하나에는 한 가지 일만 담고, 위에 한 문장으로 무엇을 하는 코드인지 적습니다.
- `import`는 처음 나오는 코드 블록에 모아 씁니다.
- 공개 저장소에 올라가므로 토큰, 비밀번호, 개인 경로(`C:\Users\이름\…`)를 코드에 넣지 않습니다.
- 실행 결과가 길면 노트북 셀(`notebook`)로 보이고, 짧은 출력은 `text` 블록으로 따로 둡니다.
