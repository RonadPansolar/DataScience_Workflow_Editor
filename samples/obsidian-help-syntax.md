---
id: obsidian-syntax-sample
title: Obsidian 표기 범위 표본
type: theory
description: Obsidian 도움말이 다루는 표기를 한 쪽에 모은 시험용 문서입니다
status: draft
level: beginner
domain: statistics
prerequisites:
  - data-types
sources:
  - https://help.obsidian.md/syntax
  - title: 고급 서식
    url: https://help.obsidian.md/advanced-syntax
tags:
  - 통계
aliases:
  - 표기 표본
created: 2026-12-14
---

이 문서는 편집기가 Obsidian 표기를 모두 정해진 규칙(4~9절)으로 처리하는지 보는 시험용입니다. 도움말의 예를 우리 말로 다시 썼습니다.

# 제목 1
## 제목 2
### 제목 3
#### 제목 4
##### 제목 5
###### 제목 6

## 글 서식

**굵게**, __굵게__, *기울임*, _기울임_, ***굵은 기울임***, ~~취소선~~, ==형광펜==, `코드 조각`.
**굵게 안의 _기울임_**과 \*별표 그대로\*, \#해시 그대로, \[대괄호\].
첫 줄  
둘째 줄(줄 끝 공백 두 칸)

## 목록

- 첫째
- 둘째
  - 들여 쓴 하위
    - 더 들여 쓴 하위
* 별표 목록
+ 더하기 목록

1. 하나
2. 둘
   1. 하위 번호

- [ ] 할 일
- [x] 한 일
- [?] 다른 표시

## 인용과 구분선

> 인용 한 줄
> 둘째 줄
>
> > 안의 인용

---

***

## 링크

[[data-types]], [[data-types|별칭으로 보이기]], [[data-types#명목형]], [[data-types#^summary]], [[data-types#명목형|제목 링크 별칭]].
같은 페이지 제목 [[#글 서식]], 바깥 링크 [Obsidian 도움말](https://help.obsidian.md), 그냥 주소 <https://obsidian.md>, 자동 주소 https://obsidian.md 입니다.
지식 베이스 주소 [데이터 유형](/kb/theory/statistics/data-types)과 마크다운 내부 링크 [유형](data-types.md)도 씁니다.

## 각주

문장에 각주를 답니다[^1]. 이름 붙인 각주도 씁니다[^note].

[^1]: 첫째 각주입니다.
[^note]: 이름 붙인 각주입니다.

## 삽입

![[data-types#^summary]]

![[obsidian-syntax-sample--figure.png|그림 설명 문장]]

![[obsidian-syntax-sample--figure.png|폭을 정한 그림|300]]

## 콜아웃

> [!note]
> 기본 콜아웃

> [!tip] 제목을 단 팁
> 본문 **서식**도 됩니다.

> [!warning]- 접힌 경고
> 펼치면 보입니다.

> [!question]+ 펼친 질문
> > [!info] 안에 넣은 콜아웃
> > 중첩도 됩니다.

> [!example] 예
> - 목록
> - 도 됩니다

## 표

| 왼쪽 | 가운데 | 오른쪽 |
| :--- | :---: | ---: |
| 가 | 나 | 다 |
| [[data-types\|별칭]] | `코드` | **굵게** |

## 코드

```python
import pandas as pd
df = pd.DataFrame({"x": [1, 2]})
```

~~~sql
SELECT 1;
~~~

    네 칸 들여 쓴 코드

## 수식

인라인 수식 $e^{i\pi} + 1 = 0$과

$$
\bar{x} = \frac{1}{n}\sum_{i=1}^{n} x_i
$$

## 다이어그램

```mermaid
graph TD
  A[데이터] --> B[전처리]
```

## 주석과 태그

%%한 줄 주석%%은 사이트에 보이지 않습니다.

%%
여러 줄
주석
%%

#통계 #nested/tag 는 태그입니다.

## 블록 id

블록 id를 단 문단입니다. ^para-block

> 인용 블록에 단 id

^quote-block

## HTML

<kbd>Ctrl</kbd>+<kbd>C</kbd>, H<sub>2</sub>O, x<sup>2</sup>, 줄바꿈<br>다음 줄.

<details>
<summary>펼치기</summary>

안의 글
</details>
