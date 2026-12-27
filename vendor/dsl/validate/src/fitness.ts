/**
 * 데이터 형식 적합성(로드맵 편집기 정책안 8.7). 레시피 검사(Q-4)와 방법 속성 폼의 미리보기, 사이트의 배지가 같은 함수를 씁니다.
 * 변환(role: transform)은 데이터의 일부 변수에만 씁니다(예: 원-핫 인코딩은 명목형에만). 그래서 받지 않는 유형이 섞여 있어도 되고,
 * 받을 수 있는 유형이 하나도 없을 때만 부적합입니다(L6-16).
 * Zod를 쓰지 않으므로 화면 묶음에서 바로 읽어도 됩니다.
 */

export interface FitnessMethod {
  readonly role?: string | undefined;
  readonly target?: readonly string[] | undefined;
  readonly features?: { readonly native: readonly string[]; readonly with_prep?: Readonly<Record<string, string>> | undefined } | undefined;
  readonly requires?: readonly string[] | undefined;
}

export interface FitnessProfile {
  readonly target: { readonly kind: string };
  /** 설명 변수 유형 → 개수 */
  readonly features: Readonly<Record<string, number>>;
  readonly missingRate?: number | undefined;
}

export interface FitnessState {
  /** 이미 충족된 데이터 조건(어휘 data_conditions) */
  readonly satisfied: ReadonlySet<string>;
  /** 앞에서 쓴 방법이 든 방법군(상위 방법군 포함). with_prep의 전처리를 이미 거쳤는지 봅니다 */
  readonly families: ReadonlySet<string>;
}

export type FitnessBadge = 'fit' | 'prep' | 'unfit';
export interface Fitness {
  readonly badge: FitnessBadge;
  /** 목표 변수 종류가 맞지 않음 */
  readonly target?: string;
  /** 어느 쪽에도 없는 변수 유형 */
  readonly unsupported: readonly string[];
  /** 전처리가 필요한 변수 유형 → 필요한 방법군 */
  readonly prep: Readonly<Record<string, string>>;
  /** 아직 충족되지 않은 데이터 조건 */
  readonly missing: readonly string[];
}

export const FITNESS_LABEL: Record<FitnessBadge, string> = { fit: '적합', prep: '준비 필요', unfit: '부적합' };

/** 데이터 프로필만으로 이미 충족된 조건: 결측이 없음, 명목형·순서형 변수가 없음 */
export function initialConditions(profile: FitnessProfile): Set<string> {
  const met = new Set<string>();
  if (profile.missingRate === 0) met.add('no-missing');
  if (!(profile.features.nominal ?? 0) && !(profile.features.ordinal ?? 0)) met.add('encoded');
  return met;
}

export function methodFitness(method: FitnessMethod, profile: FitnessProfile, state?: FitnessState): Fitness {
  const satisfied = state?.satisfied ?? initialConditions(profile);
  const families = state?.families ?? new Set<string>();
  const wrongTarget = method.target && !method.target.includes(profile.target.kind) ? profile.target.kind : undefined;
  const unsupported: string[] = [];
  const prep: Record<string, string> = {};
  if (method.features) {
    for (const [type, n] of Object.entries(profile.features)) {
      if (n <= 0 || method.features.native.includes(type)) continue;
      const family = method.features.with_prep?.[type];
      if (!family) unsupported.push(type);
      else if (!families.has(family)) prep[type] = family;
    }
  }
  if (method.role === 'transform') {
    const usable = Object.entries(profile.features).some(([type, n]) => n > 0 && !unsupported.includes(type));
    if (usable) unsupported.length = 0;
  }
  const missing = (method.requires ?? []).filter((condition) => !satisfied.has(condition));
  const badge: FitnessBadge = wrongTarget || unsupported.length ? 'unfit' : Object.keys(prep).length || missing.length ? 'prep' : 'fit';
  return { badge, ...(wrongTarget ? { target: wrongTarget } : {}), unsupported, prep, missing };
}

/** 적합성의 까닭을 화면의 문장으로. label은 어휘의 이름, familyTitle은 방법군의 제목을 돌려줍니다. */
export function fitnessReasons(fit: Fitness, label: (group: 'target_kinds' | 'var_types' | 'data_conditions', key: string) => string, familyTitle: (id: string) => string): string[] {
  return [
    ...(fit.target ? [`맞힐 값이 "${label('target_kinds', fit.target)}"이면 쓰지 않음`] : []),
    ...(fit.unsupported.length ? [`${fit.unsupported.map((type) => label('var_types', type)).join(', ')} 변수를 받지 않음`] : []),
    ...Object.entries(fit.prep).map(([type, family]) => `${label('var_types', type)} 변수는 "${familyTitle(family)}" 먼저`),
    ...(fit.missing.length ? [`먼저 채울 조건: ${fit.missing.map((key) => label('data_conditions', key)).join(', ')}`] : []),
  ];
}
