---
id: guide-customer-data-quality
title: 고객 데이터 품질 점검 따라 하기
type: guide
description: 실습 고객 데이터에서 결측치·중복·표기 불일치를 찾아 품질 점검표를 만듭니다
status: draft
level: beginner
dataset: notebooks/data/customers.csv
duration_min: 45
steps:
  - du-verify-data-quality
  - dp-clean-data
tags:
  - 데이터-품질
  - 결측치
  - 중복
aliases:
  - 데이터 품질 점검 실습
created: 2026-12-14
---

## 만들 결과물

열마다 문제와 처리 방침을 적은 **품질 점검표** 한 장입니다. 데이터를 고치는 일은 이 표를 보고 다음 단계에서 합니다.

## 데이터셋

실습 고객 데이터(`notebooks/data/customers.csv`)를 씁니다. 열 설명은 [[du-describe-data]]에 있습니다.

## 단계별 진행

```mermaid
flowchart LR
  A[결측치 세기] --> B[중복 찾기]
  B --> C[표기 불일치 찾기]
  C --> D[점검표 정리]
```

### 1. 결측치 세기

![[pandas-missing-summary#^code]]

열마다 결측 비율을 보고, 비율이 높은 열은 왜 비었는지 먼저 생각합니다.

![[missing-values#^summary]]

### 2. 중복 찾기

![[pandas-duplicated#^code]]

완전 중복과 키 중복을 따로 셉니다.

### 3. 표기 불일치 찾기

범주형 열은 `value_counts()`로 값마다 개수를 세어, 같은 뜻인데 표기만 다른 값을 찾습니다. 코드는 [[pandas-value-counts]]에 있습니다.

### 4. 점검표 정리

| 열 | 문제 | 처리 방침 | 고치는 단계 |
| --- | --- | --- | --- |
| age | 0, 999 같은 입력 오류 | 결측치로 바꾼 뒤 채우기 | [[dp-clean-data]] |
| region | 서울, 서울시, Seoul | 한 표기로 맞추기 | [[dp-clean-data]] |
| customer_id | 키 중복 | 가장 최근 기록 하나만 남기기 | [[dp-clean-data]] |

> [!tip] 고치기 전에 적기
> 품질 검증([[du-verify-data-quality]])에서는 데이터를 고치지 않습니다. 발견한 것을 점검표에 적고, 고치는 일은 정제 단계에서 합니다.

## 마무리

결측치·중복·표기 불일치는 대부분의 실무 데이터에 있습니다. 다음에는 [[dp-clean-data]]에서 이 점검표대로 데이터를 고쳐 봅니다.
