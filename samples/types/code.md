---
id: pandas-value-counts
title: 범주별 개수와 비율 세기
type: code
description: value_counts()로 범주형 열의 값마다 개수와 비율을 셉니다
status: draft
level: beginner
library: pandas
library_version: '3.0'
browser_runnable: true
theories:
  - exploratory-data-analysis
tags:
  - pandas
  - EDA
  - 기술-통계
aliases:
  - value_counts
  - 빈도표
created: 2026-12-14
---

## 목적

범주형 열에서 값마다 몇 번 나왔는지 셉니다. 비율로도 보고, 결측치가 몇 개인지도 함께 확인합니다.

## 언제 쓰나

- 데이터 탐색에서 범주형 열의 분포를 볼 때
- 같은 뜻인데 표기만 다른 값(예: "서울", "서울시")을 찾을 때
- 분류 문제에서 목표 변수의 클래스 비율을 확인할 때

## 코드

```python
import pandas as pd

df = pd.read_csv("customers.csv")

# 값마다 개수(결측치도 한 줄로 셉니다)
counts = df["region"].value_counts(dropna=False)

# 값마다 비율(결측치는 빼고 계산합니다)
ratio = df["region"].value_counts(normalize=True).round(3)

print(counts.head(10))
print(ratio.head(10))
```

^code

결과는 많이 나온 값부터 정렬된 Series입니다. Series 이름은 개수일 때 `count`, 비율일 때 `proportion`입니다.

## 입력·출력 예시

%% block output %%

| region | count |
| --- | ---: |
| 서울 | 4 |
| 부산 | 2 |
| 서울시 | 1 |
| NaN | 1 |

위 표는 8행짜리 작은 예시의 결과입니다. "서울"과 "서울시"가 따로 세어지므로, 고치기 전에 표기를 하나로 맞출지 정합니다.

%% /block %%

## 파라미터

| 파라미터 | 기본값 | 설명 |
| --- | --- | --- |
| `normalize` | `False` | `True`면 개수 대신 비율 |
| `dropna` | `True` | `False`면 결측치도 한 줄로 셈 |
| `sort` | `True` | 개수 순으로 정렬 |
| `ascending` | `False` | `True`면 적게 나온 값부터 |

## 버전 메모

pandas 2.0부터 결과 Series의 이름이 `count`(비율이면 `proportion`)이고, 인덱스 이름이 원래 열 이름입니다. 그 전 판에서는 Series 이름이 원래 열 이름이었습니다.
