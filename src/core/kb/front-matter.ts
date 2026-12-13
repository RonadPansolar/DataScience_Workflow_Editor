import { parse } from 'yaml';

export interface FrontMatter {
  /** 속성 블록을 읽은 값. 속성 블록이 없거나 읽지 못하면 null */
  readonly data: Record<string, unknown> | null;
  /** 속성 블록을 읽지 못한 까닭 */
  readonly error: string | null;
  /** 속성 블록 원문(`---` 줄 제외). 없으면 null */
  readonly raw: string | null;
  readonly body: string;
  /** 본문이 시작하는 줄 번호(1부터) */
  readonly bodyLine: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 페이지 맨 앞의 `---` 속성 블록(YAML)을 떼어 읽습니다.
 * YAML 1.2 core 스키마라 날짜(`2026-12-10`)는 글자 그대로 남습니다.
 */
export function readFrontMatter(text: string): FrontMatter {
  const source = text.replace(/^\uFEFF/, '');
  const lines = source.split('\n');
  const isFence = (line: string | undefined) => line !== undefined && line.replace(/\r$/, '').trimEnd() === '---';
  const none: FrontMatter = { data: null, error: null, raw: null, body: source, bodyLine: 1 };
  if (!isFence(lines[0])) return none;
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (isFence(lines[i])) {
      close = i;
      break;
    }
  }
  if (close < 0) return { ...none, error: '속성 블록을 닫는 --- 줄이 없습니다.' };
  const raw = lines
    .slice(1, close)
    .map((line) => line.replace(/\r$/, ''))
    .join('\n');
  const body = lines.slice(close + 1).join('\n');
  const bodyLine = close + 2;
  if (raw.trim() === '') return { data: {}, error: null, raw, body, bodyLine };
  try {
    const value: unknown = parse(raw, { schema: 'core', maxAliasCount: 50, prettyErrors: false, logLevel: 'error' });
    if (value === null || value === undefined) return { data: {}, error: null, raw, body, bodyLine };
    if (!isPlainObject(value)) return { data: null, error: '속성 블록이 "이름: 값" 모양이 아닙니다.', raw, body, bodyLine };
    return { data: value, error: null, raw, body, bodyLine };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message.split('\n')[0]! : String(cause);
    return { data: null, error: `속성 블록(YAML)을 읽지 못했습니다: ${message}`, raw, body, bodyLine };
  }
}

/** 속성 값 하나를 화면에 보일 글자로 바꿉니다. */
export function propertyText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(propertyText).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function stringProp(data: Record<string, unknown> | null, key: string): string | null {
  const value = data?.[key];
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

export function numberProp(data: Record<string, unknown> | null, key: string): number | null {
  const value = data?.[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) return Number(value);
  return null;
}

export function listProp(data: Record<string, unknown> | null, key: string): string[] {
  const value = data?.[key];
  if (Array.isArray(value)) return value.map(propertyText).filter((item) => item !== '');
  if (typeof value === 'string' && value.trim() !== '') return [value];
  return [];
}
