import { z } from 'zod';

// 오늘의 토막상식 차례(계획 6절): 60개를 섞은 순서를 브라우저 localStorage에 두고
// 첫 화면을 열 때마다 다음 글을 보입니다. 다 보면 다시 섞되 직전 글이 첫 글이 되지 않게 합니다.

export const TIPS_STORAGE_KEY = 'dsl-editor:tips';

const stateSchema = z.strictObject({
  v: z.literal(1),
  order: z.array(z.string()),
  /** 지금 보이는 글의 자리. -1이면 아직 보인 글이 없음 */
  index: z.number().int().min(-1),
  /** 이 순서로 한 바퀴를 몇 번째 도는지(1부터) */
  round: z.number().int().positive(),
});

export type RotationState = z.infer<typeof stateSchema>;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** 새로 섞되, `avoidFirst`가 첫 자리에 오면 다른 글과 자리를 바꿉니다. */
export function reshuffle(ids: readonly string[], random: () => number, avoidFirst: string | null): string[] {
  const order = shuffle(ids, random);
  if (avoidFirst !== null && order.length > 1 && order[0] === avoidFirst) {
    const swap = 1 + Math.floor(random() * (order.length - 1));
    [order[0], order[swap]] = [order[swap]!, order[0]!];
  }
  return order;
}

export interface RoundProgress {
  /** 이번 바퀴에서 본 글 id(본 차례대로) */
  readonly seen: readonly string[];
  /** 이번 바퀴에서 아직 보지 않은 글 수 */
  readonly remaining: number;
  /** 이번 바퀴에서 두 번 이상 나온 글 id. 차례가 바르면 늘 비어 있습니다 */
  readonly repeated: readonly string[];
}

/** 이번 바퀴의 진행(계획 7절 2단계 "60개가 겹치지 않고 한 바퀴 돎"을 화면에서 확인하는 데 씀) */
export function roundProgress(state: RotationState): RoundProgress {
  const seen = state.order.slice(0, Math.max(0, state.index + 1));
  const counts = new Map<string, number>();
  for (const id of seen) counts.set(id, (counts.get(id) ?? 0) + 1);
  return {
    seen,
    remaining: state.order.length - seen.length,
    repeated: [...counts].filter(([, count]) => count > 1).map(([id]) => id),
  };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return set.size === b.length && b.every((id) => set.has(id));
}

export class TipRotation {
  private readonly ids: readonly string[];
  private readonly storage: KeyValueStorage | null;
  private readonly random: () => number;
  private state: RotationState;
  private readonly listeners = new Set<() => void>();

  constructor(ids: readonly string[], storage: KeyValueStorage | null, random: () => number = Math.random) {
    this.ids = ids;
    this.storage = storage;
    this.random = random;
    this.state = this.read() ?? { v: 1, order: reshuffle(ids, random, null), index: -1, round: 1 };
  }

  private read(): RotationState | null {
    try {
      const raw = this.storage?.getItem(TIPS_STORAGE_KEY);
      if (!raw) return null;
      const parsed = stateSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return null;
      // 글이 더해지거나 빠졌으면 새로 섞되, 직전 글이 첫 글이 되지 않게 합니다.
      if (!sameSet(parsed.data.order, this.ids)) {
        const last = parsed.data.order[parsed.data.index] ?? null;
        return { v: 1, order: reshuffle(this.ids, this.random, last), index: -1, round: 1 };
      }
      if (parsed.data.index >= parsed.data.order.length) return { ...parsed.data, index: parsed.data.order.length - 1 };
      return parsed.data;
    } catch {
      return null;
    }
  }

  private write(): void {
    try {
      this.storage?.setItem(TIPS_STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // 저장하지 못해도(사생활 보호 모드 등) 이번 화면에서는 차례대로 보입니다.
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): RotationState => this.state;

  /** 지금 보이는 글 id. 아직 없으면 null */
  current(): string | null {
    return this.state.order[this.state.index] ?? null;
  }

  /** 다음 글로 넘깁니다. 한 바퀴를 다 돌면 다시 섞습니다. */
  next(): string | null {
    if (this.ids.length === 0) return null;
    let { order, index, round } = this.state;
    index += 1;
    if (index >= order.length) {
      order = reshuffle(this.ids, this.random, order[order.length - 1] ?? null);
      index = 0;
      round += 1;
    }
    this.state = { v: 1, order, index, round };
    this.write();
    for (const listener of this.listeners) listener();
    return order[index] ?? null;
  }
}

export function browserStorage(): KeyValueStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
