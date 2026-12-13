---
title: 자료형과 척도
id: data-types
type: theory
status: draft
description: 표본 문서입니다
domain: statistics
tags: pandas, EDA
created: 2026-12-10
---

# 자료형과 척도

## 글과 강조

**굵게**, *기울임*, __밑줄 굵게__, _밑줄 기울임_, ***굵은 기울임***, ~~취소선~~, ==형광펜==, ==🔴빨간 형광펜==.
**결측치(NaN)**는 빈 값이고, <b>태그 굵게</b>와 <kbd>Ctrl</kbd>도 씁니다.  
줄 끝 공백 두 칸은 줄바꿈이고 %%보이지 않는 메모%%는 주석이 됩니다.

글자 {중괄호}, 부등호 <, 달러 $ 기호, 1~5점, 수식 $x^2 + y^2$은 그대로입니다.

## 목록

* 글머리 별표
+ 글머리 더하기
	- 탭으로 들여 쓴 하위 항목

3) 셋째부터
7) 다음 번호

- [ ] 할 일
- [X] 끝낸 일

## 인용과 콜아웃

> 인용문
이어지는 줄

> [!tip] 팁 제목
> 콜아웃 본문

> [!warning]- 접힌 경고
> 접힌 본문

## 표와 코드

|척도|예|
|:-|-:|
|[[data-types\|자료형]]|만족도 1~5점|

~~~Python
df.describe()
~~~

$$
\bar{x} = \frac{1}{n}\sum x_i
$$

## 링크와 블록

[[Data-Types]], [[missing-values#^summary|요약]], [[#글과 강조]], [결측치](missing-values.md).
<https://pandas.pydata.org>

핵심 문단입니다 ^key-point

![[missing-values#^summary]]

```notebook
src: notebooks/pandas/pandas-fillna.ipynb#fillna-median
hideCode: true
```

각주^[인라인 각주]도 됩니다.
