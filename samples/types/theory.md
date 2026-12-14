---
id: variance-and-standard-deviation
title: 분산과 표준편차
type: theory
description: 값들이 평균에서 얼마나 흩어져 있는지를 숫자 하나로 나타냅니다
status: draft
level: beginner
domain: statistics
prerequisites:
  - descriptive-statistics
sources:
  - title: NIST/SEMATECH e-Handbook — Measures of Scale
    url: https://itl.nist.gov/div898/handbook/eda/section3/eda356.htm
  - title: pandas 문서 — Series.var
    url: https://pandas.pydata.org/docs/reference/api/pandas.Series.var.html
  - title: NumPy 문서 — numpy.var
    url: https://numpy.org/doc/stable/reference/generated/numpy.var.html
tags:
  - 기술-통계
aliases:
  - 표준편차
  - standard deviation
  - 베셀 보정
created: 2026-12-14
---

## 핵심 요약

**분산**은 각 값이 평균에서 떨어진 거리를 제곱해 평균한 값이고, **표준편차**는 분산의 제곱근입니다. 표준편차는 원래 데이터와 단위가 같아서 "값들이 평균에서 보통 이만큼 떨어져 있다"고 읽을 수 있습니다. 표본으로 더 큰 집단의 퍼짐을 짐작할 때는 $n$ 대신 $n-1$로 나눕니다. pandas의 `var()`와 `std()`는 기본이 $n-1$이고, NumPy의 `np.var()`와 `np.std()`는 기본이 $n$입니다. ^summary

## 왜 필요한가

평균이 같아도 데이터가 퍼진 정도는 크게 다를 수 있습니다. 아래 그림의 두 분포는 평균(점선)이 같지만, 주황색 분포의 값들은 파란색보다 평균에서 훨씬 멀리 흩어져 있습니다. 평균만 보고하면 이 차이가 사라집니다.

![[variance-and-standard-deviation--spread-comparison.png|평균이 같아도 퍼짐이 크면 평균 ± 표준편차 구간이 넓어집니다|720]]

그림 아래의 막대는 분포마다 평균 ± 표준편차 구간입니다. 퍼짐이 큰 분포일수록 구간이 넓습니다.

## 원리

%% block formula %%

표본 분산과 표본 표준편차($n$은 값의 개수, $\bar{x}$는 표본 평균):

$$
s^2 = \frac{1}{n-1}\sum_{i=1}^{n} (x_i - \bar{x})^2,
\qquad
s = \sqrt{s^2}
$$

집단 전체의 값을 모두 가지고 있을 때는 $n$으로 나눈 모분산 $\sigma^2$를 씁니다.

%% /block %%

$n-1$로 나누는 까닭은 표본 평균 $\bar{x}$가 이미 그 표본에 맞춰져 있어서, $n$으로 나누면 더 큰 집단의 분산을 조금 작게 짐작하기 때문입니다. 이렇게 바로잡는 것을 **베셀 보정**이라고 부릅니다.

## 방법 비교

%% block compare %%

| 계산 | 나누는 수 | pandas | NumPy | 언제 쓰나 |
| --- | --- | --- | --- | --- |
| 표본 분산·표준편차 | $n-1$ | `var()`, `std()`의 기본값 | `ddof=1` | 데이터가 더 큰 집단의 일부일 때(대부분) |
| 모분산·모표준편차 | $n$ | `ddof=0` | `var()`, `std()`의 기본값 | 집단 전체를 모두 가지고 있을 때 |

%% /block %%

> [!warning] 같은 데이터, 다른 숫자
> pandas와 NumPy로 같은 열의 표준편차를 구하면 기본값이 달라 결과가 조금 다릅니다. 보고서에는 어느 쪽으로 계산했는지(`ddof`)를 함께 적습니다.

## 주의점

- **분산의 단위는 원래 단위의 제곱입니다.** 나이(세)의 분산은 단위가 "세²"라서 읽기 어렵습니다. 보고할 때는 표준편차를 씁니다.
- **극단값에 민감합니다.** 거리를 제곱하므로 999 같은 입력 오류 하나가 표준편차를 크게 부풀립니다. 이상치가 의심되면 사분위범위(IQR)를 함께 봅니다. [[outlier-detection]]
- **단위가 다른 열끼리 비교할 때는 변동계수를 씁니다.** 변동계수는 표준편차를 평균으로 나눈 값입니다.[^cv]

[^cv]: 평균이 0에 가깝거나 음수가 섞인 데이터에서는 변동계수가 뜻이 없습니다.
