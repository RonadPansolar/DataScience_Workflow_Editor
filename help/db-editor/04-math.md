---
id: math
title: 수식 작성
order: 4
summary: LaTeX로 인라인 수식과 블록 수식을 쓰는 법, 기본 문법, 데이터 과학 수식 모음, 사이트(KaTeX)에서 막히는 명령을 다룹니다.
sources:
  - title: "KaTeX: Supported Functions"
    url: https://katex.org/docs/supported.html
  - title: "KaTeX: Support Table"
    url: https://katex.org/docs/support_table.html
  - title: "KaTeX: Common Issues"
    url: https://katex.org/docs/issues.html
  - title: "Obsidian 도움말: Advanced formatting syntax(Math)"
    url: https://obsidian.md/help/advanced-syntax
  - title: "프로젝트 문서: 데이터베이스 편집기 시스템 정책 1/3(3.2절, B-30~B-32, I-18~I-19)"
---

수식은 LaTeX 문법으로 씁니다. Obsidian은 MathJax로, 라이브러리 사이트는 **KaTeX 0.16.47**로 수식을 그립니다. 두 엔진은 대부분 같은 명령을 읽지만, MathJax에서만 되는 명령은 사이트에서 그려지지 않으므로 편집기가 막습니다. 이 도움말의 결과는 사이트와 같은 판의 KaTeX로 읽어 그린 것이라, 여기서 보이는 식은 사이트에서도 읽힙니다. 글꼴은 브라우저에 따라 조금 다르게 보일 수 있습니다.

## 수식을 넣는 두 가지 방법

| 종류 | 쓰는 법 | 쓰임 |
| --- | --- | --- |
| 인라인 수식 | 문장 안에서 `$…$` | 짧은 기호, 변수 이름 |
| 블록 수식 | `$$` 줄, 수식, `$$` 줄 | 한 줄을 다 쓰는 식, 여러 줄 식 |

```example
표본 평균 $\bar{x}$는 관측값의 합을 개수 $n$으로 나눈 값입니다.

$$
\bar{x} = \frac{1}{n} \sum_{i=1}^{n} x_i
$$
```

블록 수식은 `$$`를 **각각 한 줄에 따로** 씁니다. 문장 안에 쓴 `$$…$$`는 저장할 때 문단을 나눠 블록 수식으로 바뀝니다.

## 인라인 수식의 규칙

`$`가 아래 세 조건을 모두 맞출 때만 수식입니다. 조건에 맞지 않는 `$`는 글자입니다.

1. 여는 `$` 바로 뒤가 공백이 아닙니다.
2. 닫는 `$` 바로 앞이 공백이 아닙니다.
3. 닫는 `$` 바로 뒤가 숫자가 아닙니다.

```example
$x^2$는 수식입니다. $ x^2 $는 안쪽 공백 때문에 글자입니다.
```

돈이나 변수 표시처럼 `$`를 글자로 쓸 때는 `\$`로 씁니다. 편집기도 수식이 아닌 `$`를 저장할 때 `\$`로 바꿉니다.

```example
요금은 \$5에서 \$10 사이입니다.
```

## 기본 문법

### 위첨자와 아래첨자

`^`는 위첨자, `_`는 아래첨자입니다. 두 글자 이상이면 반드시 `{}`로 묶습니다.

| 쓰는 법 | 결과 |
| --- | --- |
| `x^2` | $x^2$ |
| `x^{10}` | $x^{10}$ |
| `x_i` | $x_i$ |
| `x_{i,j}` | $x_{i,j}$ |
| `e^{-\lambda t}` | $e^{-\lambda t}$ |

### 분수, 루트, 이항 계수

| 쓰는 법 | 결과 |
| --- | --- |
| `\frac{a}{b}` | $\frac{a}{b}$ |
| `\dfrac{a}{b}` | $\dfrac{a}{b}$ |
| `\sqrt{x}` | $\sqrt{x}$ |
| `\sqrt[3]{x}` | $\sqrt[3]{x}$ |
| `\binom{n}{k}` | $\binom{n}{k}$ |

### 그리스 문자

| 쓰는 법 | 결과 | 쓰는 법 | 결과 |
| --- | --- | --- | --- |
| `\alpha` | $\alpha$ | `\mu` | $\mu$ |
| `\beta` | $\beta$ | `\sigma` | $\sigma$ |
| `\gamma` | $\gamma$ | `\Sigma` | $\Sigma$ |
| `\epsilon`, `\varepsilon` | $\epsilon$, $\varepsilon$ | `\theta` | $\theta$ |
| `\lambda` | $\lambda$ | `\pi` | $\pi$ |
| `\rho` | $\rho$ | `\phi`, `\varphi` | $\phi$, $\varphi$ |

대문자는 첫 글자를 대문자로 씁니다(`\Delta` → $\Delta$).

### 관계와 연산 기호

| 쓰는 법 | 결과 | 쓰는 법 | 결과 |
| --- | --- | --- | --- |
| `\le`, `\ge` | $\le$, $\ge$ | `\times`, `\cdot` | $\times$, $\cdot$ |
| `\ne` | $\ne$ | `\pm` | $\pm$ |
| `\approx` | $\approx$ | `\infty` | $\infty$ |
| `\sim` | $\sim$ | `\partial` | $\partial$ |
| `\propto` | $\propto$ | `\nabla` | $\nabla$ |
| `\in`, `\notin` | $\in$, $\notin$ | `\to`, `\Rightarrow` | $\to$, $\Rightarrow$ |
| `\mid` | $P(A \mid B)$ | `\cdots`, `\ldots` | $\cdots$, $\ldots$ |

### 합, 곱, 적분, 극한

| 쓰는 법 | 결과 |
| --- | --- |
| `\sum_{i=1}^{n} x_i` | $\sum_{i=1}^{n} x_i$ |
| `\prod_{i=1}^{n} p_i` | $\prod_{i=1}^{n} p_i$ |
| `\int_{a}^{b} f(x)\,dx` | $\int_{a}^{b} f(x)\,dx$ |
| `\lim_{n \to \infty} a_n` | $\lim_{n \to \infty} a_n$ |

블록 수식에서는 위아래 범위가 기호 위아래에 붙습니다.

```example
$$
\sum_{i=1}^{n} x_i \qquad \int_{0}^{\infty} e^{-x}\,dx = 1
$$
```

### 괄호 크기

`\left(`와 `\right)`를 짝으로 쓰면 괄호가 안쪽 높이에 맞춰 커집니다. 짝이 맞지 않으면 오류입니다.

```example
$$
\left( \frac{a}{b} \right)^2 \quad \left[ x \right] \quad \left\{ y \right\} \quad \left\lvert z \right\rvert
$$
```

### 모자, 막대, 화살표 장식

| 쓰는 법 | 결과 | 흔한 쓰임 |
| --- | --- | --- |
| `\hat{y}` | $\hat{y}$ | 예측값, 추정값 |
| `\bar{x}` | $\bar{x}$ | 평균 |
| `\tilde{x}` | $\tilde{x}$ | 변환한 값 |
| `\vec{v}` | $\vec{v}$ | 벡터 |
| `\dot{x}` | $\dot{x}$ | 시간 미분 |
| `\overline{AB}` | $\overline{AB}$ | 긴 막대 |

### 글꼴과 글자

| 쓰는 법 | 결과 | 흔한 쓰임 |
| --- | --- | --- |
| `\mathbf{x}` | $\mathbf{x}$ | 벡터, 행렬 |
| `\boldsymbol{\beta}` | $\boldsymbol{\beta}$ | 굵은 그리스 문자 |
| `\mathbb{R}` | $\mathbb{R}$ | 실수 집합 |
| `\mathbb{E}` | $\mathbb{E}$ | 기댓값 |
| `\mathcal{L}` | $\mathcal{L}$ | 손실 함수 |
| `\mathrm{d}x` | $\mathrm{d}x$ | 바로 선 글자 |
| `\text{정확도}` | $\text{정확도}$ | 수식 안의 낱말 |
| `\operatorname{Var}(X)` | $\operatorname{Var}(X)$ | 함수 이름 |
| `\log`, `\exp`, `\max` | $\log$, $\exp$, $\max$ | 정해진 함수 이름 |

수식 안의 **한글은 꼭 `\text{…}` 안에** 씁니다. 그냥 쓰면 KaTeX가 경고를 내고 글자 사이 간격이 어긋납니다.

### 띄어쓰기

수식 안의 공백 글자는 무시됩니다. 간격은 명령으로 넣습니다.

| 쓰는 법 | 결과 |
| --- | --- |
| `a\,b` | $a\,b$ |
| `a\;b` | $a\;b$ |
| `a\quad b` | $a\quad b$ |
| `a\qquad b` | $a\qquad b$ |

## 여러 줄 수식

### 등호를 맞춘 여러 줄(`aligned`)

블록 수식 안에서 `\begin{aligned}`와 `\end{aligned}` 사이에 씁니다. `&`는 맞출 자리, `\\`는 줄바꿈입니다.

```example
$$
\begin{aligned}
\text{정밀도} &= \frac{TP}{TP + FP} \\
\text{재현율} &= \frac{TP}{TP + FN} \\
F_1 &= 2 \cdot \frac{\text{정밀도} \cdot \text{재현율}}{\text{정밀도} + \text{재현율}}
\end{aligned}
$$
```

### 경우 나누기(`cases`)

```example
$$
\operatorname{ReLU}(x) =
\begin{cases}
x & x > 0 \\
0 & \text{그 밖}
\end{cases}
$$
```

### 행렬

| 환경 | 괄호 |
| --- | --- |
| `pmatrix` | 둥근 괄호 |
| `bmatrix` | 대괄호 |
| `vmatrix` | 세로 막대(행렬식) |
| `matrix` | 괄호 없음 |

```example
$$
\text{혼동 행렬} =
\begin{bmatrix}
TP & FN \\
FP & TN
\end{bmatrix}
\qquad
\begin{vmatrix} a & b \\ c & d \end{vmatrix} = ad - bc
$$
```

### 식 번호

블록 수식 끝에 `\tag{1}`을 붙이면 오른쪽에 번호가 붙습니다. 인라인 수식에는 쓸 수 없습니다. 본문에서는 "식 (1)"처럼 글로 가리킵니다.

```example
$$
\hat{y} = \beta_0 + \beta_1 x \tag{1}
$$
```

## 데이터 과학 수식 모음

자주 쓰는 식을 그대로 복사해 고쳐 쓸 수 있게 모았습니다.

| 이름 | 쓰는 법 |
| --- | --- |
| 표본 분산 | `s^2 = \frac{1}{n-1} \sum_{i=1}^{n} (x_i - \bar{x})^2` |
| 표준화 | `z = \frac{x - \mu}{\sigma}` |
| 선형 회귀 | `\hat{y} = \beta_0 + \beta_1 x_1 + \cdots + \beta_p x_p` |
| 최소제곱 해 | `\hat{\boldsymbol{\beta}} = (\mathbf{X}^\top \mathbf{X})^{-1} \mathbf{X}^\top \mathbf{y}` |
| 시그모이드 | `\sigma(z) = \frac{1}{1 + e^{-z}}` |
| 소프트맥스 | `\operatorname{softmax}(\mathbf{z})_k = \frac{e^{z_k}}{\sum_{j=1}^{K} e^{z_j}}` |
| 평균 제곱근 오차 | `\mathrm{RMSE} = \sqrt{\frac{1}{n} \sum_{i=1}^{n} (y_i - \hat{y}_i)^2}` |
| 베이즈 정리 | `P(A \mid B) = \frac{P(B \mid A)\, P(A)}{P(B)}` |
| 분산의 정의 | `\operatorname{Var}(X) = \mathbb{E}\left[(X - \mathbb{E}[X])^2\right]` |

```example
$$
\mathcal{L} = -\frac{1}{n} \sum_{i=1}^{n} \left[ y_i \log \hat{p}_i + (1 - y_i) \log (1 - \hat{p}_i) \right]
$$

$$
f(x) = \frac{1}{\sigma \sqrt{2\pi}} \exp\left( -\frac{(x - \mu)^2}{2\sigma^2} \right)
$$

$$
J(\boldsymbol{\beta}) = \sum_{i=1}^{n} \left( y_i - \mathbf{x}_i^\top \boldsymbol{\beta} \right)^2 + \lambda \lVert \boldsymbol{\beta} \rVert_2^2
$$

$$
\hat{\theta} = \operatorname*{arg\,max}_{\theta} \sum_{i=1}^{n} \log p(x_i \mid \theta)
$$
```

## 사이트에서 막히는 명령

아래 명령은 Obsidian(MathJax)에서는 보이지만 사이트의 KaTeX가 읽지 못해 편집기가 막습니다. 오른쪽 표기로 바꿔 씁니다.

| 쓰지 않는 명령 | 대신 쓰는 것 |
| --- | --- |
| `\require{…}` | 지웁니다. KaTeX는 `\cancel` 같은 확장 명령을 처음부터 읽습니다 |
| `\DeclareMathOperator{\Tr}{Tr}` | 쓰는 자리마다 `\operatorname{Tr}` |
| `\label{…}`, `\eqref{…}` | 블록 수식의 `\tag{1}`과 본문의 "식 (1)" |
| `\bbox[…]{x}`, `\enclose{…}{x}` | `\boxed{x}`, 줄을 그을 때는 `\cancel{x}` |
| `\class{…}{x}`, `\cssId{…}{x}` | 지웁니다 |
| `\mbox{…}` | `\text{…}` |
| `\unicode{…}` | 글자를 그대로 `\text{…}` 안에 |
| `\href{…}{…}` | 수식 밖에서 `[글자](주소)` 링크로 |

`\newcommand`로 명령을 새로 만드는 것도 피합니다. 이미 있는 이름(`\R` 등)을 다시 만들면 오류이고, 사이트에서는 한 수식에서 만든 명령이 다른 수식으로 이어지지 않습니다. 명령은 쓰는 자리마다 그대로 씁니다.

## 자주 하는 실수

| 증상 | 원인 | 고치는 법 |
| --- | --- | --- |
| $x^10$처럼 1만 올라감 | 두 글자 이상을 `{}`로 묶지 않음 | `x^{10}` |
| 수식 뒤가 사라짐 | `%`는 LaTeX에서 주석의 시작 | `\%` |
| 표가 칸으로 쪼개짐 | 표 안에서 절댓값 `\|x\|`을 씀 | `\lvert x \rvert` |
| `\\`가 줄을 바꾸지 않음 | 여러 줄 환경 밖에서 씀 | `aligned`, `cases`, 행렬 안에서만 |
| `{align}` 오류 | 인라인 수식에 `align`을 씀 | 블록 수식 안의 `aligned` |
| `\tag` 오류 | 인라인 수식에 번호를 붙임 | 블록 수식으로 바꿈 |
| 괄호 오류 | `\left(`와 `\right)`의 짝이 없음 | 짝을 맞춤. 한쪽만 필요하면 `\right.` |
| 한글 간격이 어긋남 | 수식 안에 한글을 그냥 씀 | `\text{…}` |
| `\text{a_b}` 오류 | `\text` 안의 `_` | `\text{a\_b}` |

긴 식은 KaTeX 누리집의 시험 상자(katex.org)에 붙여 넣어 먼저 확인하면 빠릅니다.
