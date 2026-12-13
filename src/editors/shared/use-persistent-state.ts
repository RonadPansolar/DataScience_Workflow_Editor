import { useCallback, useState } from 'react';

// 화면 배치처럼 이 브라우저에만 남길 작은 설정. 키는 `dsl-editor:` 접두어를 씁니다.
// 저장된 값은 기본값과 같은 이름·같은 형식의 칸만 받아들입니다.

type Primitive = boolean | number | string;

function read<T extends Record<string, Primitive>>(key: string, defaults: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return defaults;
    const out: Record<string, Primitive> = { ...defaults };
    for (const name of Object.keys(defaults)) {
      const value = (parsed as Record<string, unknown>)[name];
      if (typeof value === typeof defaults[name]) out[name] = value as Primitive;
    }
    return out as T;
  } catch {
    return defaults;
  }
}

export function usePersistentState<T extends Record<string, Primitive>>(key: string, defaults: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => read(key, defaults));
  const update = useCallback(
    (next: T) => {
      setValue(next);
      try {
        window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // 저장하지 못해도 이번 화면에서는 그대로 씁니다.
      }
    },
    [key],
  );
  return [value, update];
}
