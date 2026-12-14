---
id: pandas-valueerror-length-mismatch
title: 새 열에 넣은 값의 개수가 행 수와 다름
type: error
description: 리스트를 새 열로 넣을 때 개수가 행 수와 다르면 납니다. 행마다 계산해 넣어 고칩니다
status: draft
level: beginner
library: pandas
error_type: ValueError
error_message: Length of values (3) does not match length of index (4)
environment: Python 3.13, pandas 3.0
occurred: 2026-12-14
resolved: true
steps:
  - dp-construct-data
code: []
tags:
  - pandas
  - 특성-공학
aliases:
  - Length of values does not match length of index
created: 2026-12-14
---

## 증상

```text
ValueError: Length of values (3) does not match length of index (4)
```

## 환경

- Python 3.13, pandas 3.0, Jupyter

## 원인

DataFrame에 새 열을 만들 때 리스트나 배열을 그대로 넣으면, pandas는 값의 개수가 행 수와 같을 때만 받습니다. 아래는 행이 4개인데 값을 3개만 준 경우입니다. 값을 손으로 적었거나, 필터링해서 행이 줄어든 결과를 원래 표에 넣으려 할 때 자주 납니다.

```python
df = pd.DataFrame({"visits_30d": [3, 12, 0, 7]})
df["segment"] = ["낮음", "높음", "낮음"]  # 4행에 값 3개
```

## 해결

%% block fix %%

값을 손으로 적지 말고, 이미 있는 열에서 행마다 계산하게 만듭니다. 그러면 개수가 언제나 행 수와 같습니다.

```python
import numpy as np

df["segment"] = np.where(df["visits_30d"] >= 5, "높음", "낮음")
```

새 열을 일부 행에만 채우려면 같은 조건으로 `loc`을 씁니다. 처음 만드는 열이면 나머지 행은 결측치가 됩니다.

```python
active = df["visits_30d"] > 0
df.loc[active, "status"] = "활동"
```

%% /block %%

## 재발 방지

- 리스트를 열로 넣기 전에 `len(values) == len(df)`인지 확인합니다.
- 일부 행에서 계산한 Series를 넣을 때는 인덱스가 원래 표의 것인지 확인합니다. pandas는 Series를 인덱스로 맞춰 넣습니다.
