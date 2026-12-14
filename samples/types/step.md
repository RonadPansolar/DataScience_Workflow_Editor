---
id: du-explore-data
title: 데이터 탐색하기
type: step
description: 요약 통계와 그래프로 분포와 관계를 살피고, 분석에서 확인할 가설을 세웁니다
status: published
level: beginner
phase: du
order: 3
crisp_task: Explore Data
outputs:
  - 데이터 탐색 보고서
theories:
  - exploratory-data-analysis
  - descriptive-statistics
code:
  - pandas-describe
  - pandas-value-counts
  - matplotlib-distribution-plots
tags:
  - EDA
  - 기술-통계
  - 시각화
aliases:
  - Explore Data
  - EDA 하기
  - 데이터 탐색
created: 2026-12-10
---

## 한눈에 보기

요약 통계와 그래프로 데이터가 **무엇을 말하는지** 듣는 작업입니다. 흔히 말하는 [[term-eda|EDA]]가 이 작업입니다. 결과물은 멋진 그래프가 아니라, 다음 단계에서 확인할 **가설 목록**과 품질 검증에서 확인할 **의심 목록**입니다.

## 선행 조건

```prerequisites
```

- 한글 그래프를 그릴 수 있는 matplotlib 설정 ([[matplotlib-glyph-missing-korean-font]])

## 목표

- [ ] 수치형 열의 요약 통계를 보고 이상한 열을 고르세요.
- [ ] 범주형 열의 빈도를 세어 표기가 다른 같은 값이 있는지 보세요.
- [ ] 주요 수치형 열의 분포를 그래프로 확인하세요.
- [ ] 목표 변수(churned)가 그룹마다 어떻게 다른지 보세요.
- [ ] 발견한 것을 가설과 의심 목록으로 정리하세요.

## 진행 가이드

![[exploratory-data-analysis#^summary]]

### 1. 요약 통계로 이상한 열 고르기

![[pandas-describe#^code]]

평균과 중앙값(50%)을 비교하고, 최솟값과 최댓값이 말이 되는지 봅니다.

![[descriptive-statistics#^compare]]

이 데이터에서는 age의 최댓값 999와 최솟값 0, 그리고 평균보다 훨씬 큰 total_spent의 최댓값이 눈에 띕니다.

### 2. 범주형 열의 빈도 세기

![[pandas-describe#^output]]

"서울", "서울시", "Seoul"이 따로 세어졌습니다. 고치지 말고 의심 목록에 적습니다. 값마다 개수와 비율을 함께 세는 코드는 [[pandas-value-counts]]에 있습니다.

### 3. 분포 그래프 그리기

변수 종류에 맞는 그래프를 고릅니다.

![[exploratory-data-analysis#^compare]]

나이 분포는 히스토그램으로 봅니다.

![[matplotlib-distribution-plots#^code]]

### 4. 목표 변수와의 관계 보기

이탈 여부(0/1)의 그룹별 평균은 그룹별 이탈률입니다.

![[matplotlib-distribution-plots#^output]]

### 5. 가설과 의심 목록 정리하기

그래프 하나마다 "그래서 무엇이 보이는가"를 한 문장으로 적습니다. 적을 수 없다면 그 그래프는 보고서에 넣지 않습니다.

> [!tip] 가설과 의심을 나눠 적기
> 데이터의 성질에 대한 추측은 가설 목록에, 데이터가 잘못 들어왔다는 추측은 의심 목록에 적습니다. 가설은 모델링 단계에서, 의심은 품질 검증 단계에서 확인합니다.

## 산출물

### 데이터 탐색 보고서

**가설 목록** (모델링 단계에서 확인)

| 번호 | 발견 | 가설 | 확인 방법 |
| --- | --- | --- | --- |
| H1 | basic 요금제 이탈률 약 55%, premium 약 19% | 요금제가 낮을수록 이탈 가능성이 높다 | 다른 변수를 함께 넣은 모델에서도 요금제의 영향이 남는지 확인 |
| H2 | 이탈 고객의 평균 방문 수 6.0회, 유지 고객 9.2회 | 최근 방문이 적을수록 이탈한다 | basic 고객은 방문 수도 적으므로(평균 5.8회) 요금제와 방문 수를 함께 넣은 모델로 영향을 나눠 본다 |
| H3 | 결제액 평균이 중앙값보다 크게 높음(오른쪽으로 긴 분포) | 오래 이용한 고객일수록 결제액이 크고 덜 이탈한다 | 가입 기간 변수를 만들어 이탈률 비교 |

H2의 숫자는 `df.groupby('churned')['visits_30d'].mean()` 한 줄로 확인할 수 있습니다. H1과 H2처럼 **서로 얽힌 가설**을 찾아 두면, 모델링 단계에서 변수를 고를 때 도움이 됩니다.

**의심 목록** (품질 검증에서 확인)

| 열 | 의심 | 근거 |
| --- | --- | --- |
| age | 입력 오류 | 최솟값 0, 최댓값 999 |
| region | 표기 불일치 | 서울, 서울시, Seoul |
| total_spent | 극단값 | 최댓값이 중앙값의 약 19배 |
| customer_id | 중복 | 고유 값 500개, 행 511개 |
