---
id: data-types
title: 자료형과 척도
type: theory
description: 표본 문서입니다
status: draft
domain: statistics
tags:
  - pandas
  - EDA
created: 2026-12-10
---

## 글과 강조

**굵게**, *기울임*, **밑줄 굵게**, *밑줄 기울임*, ***굵은 기울임***, ~~취소선~~, <mark style={{backgroundColor: 'rgba(234, 179, 8, 0.3)', color: 'inherit'}}>형광펜</mark>, <mark style={{backgroundColor: 'rgba(239, 68, 68, 0.3)', color: 'inherit'}}>빨간 형광펜</mark>.
<strong>결측치(NaN)</strong>는 빈 값이고, **태그 굵게**와 <kbd>Ctrl</kbd>도 씁니다.<br />
줄 끝 공백 두 칸은 줄바꿈이고 {/* 보이지 않는 메모 */}는 주석이 됩니다.

글자 \{중괄호}, 부등호 \<, 달러 \$ 기호, 1\~5점, 수식 $x^2 + y^2$은 그대로입니다.

## 목록

- 글머리 별표
- 글머리 더하기
  - 탭으로 들여 쓴 하위 항목

3. 셋째부터
4. 다음 번호

- [ ] 할 일
- [x] 끝낸 일

## 인용과 콜아웃

> 인용문
> 이어지는 줄

<Callout type="idea" title="팁 제목">

콜아웃 본문

</Callout>

<details>
<summary>접힌 경고</summary>

접힌 본문

</details>

## 표와 코드

| 척도 | 예 |
| :--- | ---: |
| [[data-types\|자료형]] | 만족도 1\~5점 |

```python
df.describe()
```

$$
\bar{x} = \frac{1}{n}\sum x_i
$$

## 링크와 블록

[[data-types]], [[missing-values#summary|요약]], [[data-types#글과 강조|글과 강조]], [[missing-values|결측치]].
[https://pandas.pydata.org](https://pandas.pydata.org)

<Block id="key-point">

핵심 문단입니다

</Block>

![[missing-values#summary]]

<NotebookCell src="notebooks/pandas/pandas-fillna.ipynb#fillna-median" hideCode />

각주[^i1]도 됩니다.

[^i1]: 인라인 각주
