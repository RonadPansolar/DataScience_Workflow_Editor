import { isMap, isScalar, isSeq, parseDocument, visit } from 'yaml';
import type { ConvertContext, PageKind } from './types.ts';
import { Reporter } from './types.ts';

// 속성(P 규칙, 정책 4.2)과 속성 태그(T-1~T-4). 값의 형식은 라이브러리 lib/kb-schema.ts를 따릅니다.

export type FieldType = 'string' | 'id' | 'enum' | 'int' | 'bool' | 'date' | 'list' | 'idlist' | 'sources' | 'data';

export interface FieldSpec {
  readonly type: FieldType;
  readonly required?: boolean;
}

const COMMON: Record<string, FieldSpec> = {
  id: { type: 'id', required: true },
  title: { type: 'string', required: true },
  type: { type: 'enum', required: true },
  description: { type: 'string', required: true },
  status: { type: 'enum', required: true },
  level: { type: 'enum' },
  tags: { type: 'list' },
  aliases: { type: 'list' },
  cover: { type: 'string' },
  created: { type: 'date', required: true },
  former_ids: { type: 'idlist' },
  replaced_by: { type: 'id' },
};

const BY_KIND: Record<Exclude<PageKind, 'hub'>, Record<string, FieldSpec>> = {
  step: {
    phase: { type: 'enum', required: true },
    order: { type: 'int', required: true },
    crisp_task: { type: 'string', required: true },
    outputs: { type: 'list', required: true },
    theories: { type: 'idlist' },
    code: { type: 'idlist' },
  },
  theory: { domain: { type: 'enum', required: true }, sources: { type: 'sources' }, prerequisites: { type: 'idlist' } },
  code: {
    library: { type: 'string', required: true },
    library_version: { type: 'string' },
    notebook: { type: 'string' },
    browser_runnable: { type: 'bool' },
    theories: { type: 'idlist' },
  },
  error: {
    library: { type: 'string', required: true },
    error_type: { type: 'string', required: true },
    error_message: { type: 'string', required: true },
    environment: { type: 'string', required: true },
    occurred: { type: 'date', required: true },
    resolved: { type: 'bool', required: true },
    steps: { type: 'idlist' },
    code: { type: 'idlist' },
  },
  term: { term_en: { type: 'string', required: true }, abbreviation: { type: 'string' }, theory: { type: 'id' } },
  // 구조 속성(로드맵 편집기 정책안 8.3)의 모양은 @dsl/schema/extension이 정하고, 값은 규칙 M-2·M-6·M-7이 봅니다.
  // data는 묶음과 목록이 든 값으로, 뜻을 바꾸지 않고 템플릿과 같은 모양으로만 씁니다.
  method: {
    role: { type: 'string', required: true },
    problem: { type: 'string' },
    target: { type: 'data' },
    features: { type: 'data' },
    requires: { type: 'data' },
    ensures: { type: 'data' },
    fit: { type: 'bool' },
    params: { type: 'data' },
    params_note: { type: 'string' },
    contexts: { type: 'data' },
    impl: { type: 'data' },
    direction: { type: 'string' },
    range: { type: 'data' },
    theories: { type: 'idlist' },
    sources: { type: 'sources' },
  },
  family: { order: { type: 'int', required: true }, theory: { type: 'id' } },
  guide: { dataset: { type: 'string', required: true }, duration_min: { type: 'int', required: true }, steps: { type: 'idlist' } },
};

const HUB: Record<string, FieldSpec> = {
  id: { type: 'id' },
  type: { type: 'enum', required: true },
  phase: { type: 'enum' },
  title: { type: 'string', required: true },
  description: { type: 'string', required: true },
  status: { type: 'enum' },
  tags: { type: 'list' },
  aliases: { type: 'list' },
};

export function fieldSpecs(kind: PageKind): Record<string, FieldSpec> {
  return kind === 'hub' ? HUB : { ...COMMON, ...BY_KIND[kind] };
}

/** templates/<유형>.mdx를 읽지 못했을 때의 순서(라이브러리 f1d89ff의 템플릿) */
export const DEFAULT_TEMPLATE_ORDER: Record<PageKind, readonly string[]> = {
  step: ['id', 'title', 'type', 'description', 'status', 'level', 'phase', 'order', 'crisp_task', 'outputs', 'theories', 'code', 'tags', 'aliases', 'created'],
  theory: ['id', 'title', 'type', 'description', 'status', 'level', 'domain', 'prerequisites', 'sources', 'tags', 'aliases', 'created'],
  code: ['id', 'title', 'type', 'description', 'status', 'level', 'library', 'library_version', 'notebook', 'browser_runnable', 'theories', 'tags', 'aliases', 'created'],
  error: ['id', 'title', 'type', 'description', 'status', 'level', 'library', 'error_type', 'error_message', 'environment', 'occurred', 'resolved', 'steps', 'code', 'tags', 'aliases', 'created'],
  term: ['id', 'title', 'type', 'description', 'status', 'term_en', 'theory', 'tags', 'aliases', 'created'],
  guide: ['id', 'title', 'type', 'description', 'status', 'level', 'dataset', 'duration_min', 'steps', 'tags', 'aliases', 'created'],
  method: ['id', 'title', 'type', 'description', 'status', 'level', 'role', 'problem', 'target', 'features', 'requires', 'fit', 'params', 'contexts', 'theories', 'sources', 'tags', 'aliases', 'created'],
  family: ['id', 'title', 'type', 'description', 'status', 'order', 'tags', 'aliases', 'created'],
  hub: ['id', 'type', 'phase', 'title', 'description', 'status', 'aliases'],
};

/** 템플릿 머리말의 속성 이름을 순서대로 읽습니다. 주석으로 둔 속성(`# notebook:`)도 셉니다. */
export function templateKeys(text: string): string[] {
  const match = /^---\n([\s\S]*?)\n---/.exec(text.replace(/\r\n?/g, '\n'));
  if (!match) return [];
  const keys: string[] = [];
  for (const line of match[1]!.split('\n')) {
    const key = /^(?:#\s*)?([a-z_]+):/.exec(line)?.[1];
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

const OBSIDIAN_ONLY = ['cssclasses', 'cssclass', 'publish', 'permalink', 'image'];
const RESERVED = /^(true|false|yes|no|on|off|y|n|null|~)$/i;
const NUMBERISH = /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$|^0x[0-9a-f]+$|^0o[0-7]+$|^[-+]?\.(?:inf|nan)$|^\d+(?::\d+)+$/i;
const DATEISH = /^\d{4}-\d{1,2}-\d{1,2}/;

/** P-3: 따옴표가 필요한 문자열인지 */
export function needsQuote(value: string, asDate = false): boolean {
  if (value === '') return true;
  if (RESERVED.test(value) || NUMBERISH.test(value)) return true;
  if (!asDate && DATEISH.test(value)) return true;
  if (/: |:$| #|\t/.test(value)) return true;
  if (/^[-?:,[\]{}#&*!|>'"%@`\s]/.test(value) || /\s$/.test(value)) return true;
  return /['"\\]/.test(value);
}

export function yamlString(value: string, asDate = false): string {
  return needsQuote(value, asDate) ? `'${value.replace(/'/g, "''")}'` : value;
}

export interface FrontMatterResult {
  /** 출력 YAML(--- 줄 없이, 끝 줄바꿈 포함). 비었으면 '' */
  readonly yaml: string;
  readonly data: Record<string, unknown>;
}

interface ParsedYaml {
  readonly data: Record<string, unknown>;
  /** 문자열 칸으로 읽어야 하는 숫자의 원래 글자(library_version: 3.0 → '3.0') */
  readonly rawScalars: Map<string, string>;
  readonly hadComments: boolean;
}

function parseYaml(raw: string, report: Reporter, line: number): ParsedYaml | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed) as unknown;
      if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error('객체가 아님');
      report.norm('P-1');
      return { data: data as Record<string, unknown>, rawScalars: new Map(), hadComments: false };
    } catch {
      report.error('P-1', 'JSON으로 쓴 속성 블록을 읽지 못했습니다.', line);
      return null;
    }
  }
  const doc = parseDocument(raw, { prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length > 0) {
    report.error('P-1', `속성 블록(YAML)을 읽지 못했습니다: ${doc.errors[0]!.message.split('\n')[0]}`, line);
    return null;
  }
  let hadComments = Boolean(doc.commentBefore || doc.comment);
  visit(doc, {
    Node(_key, node) {
      if ((node as { comment?: string | null }).comment || (node as { commentBefore?: string | null }).commentBefore) hadComments = true;
    },
    Pair(_key, pair) {
      const value = pair.value as { commentBefore?: string | null } | null;
      if (value?.commentBefore) hadComments = true;
    },
  });
  const rawScalars = new Map<string, string>();
  if (isMap(doc.contents)) {
    for (const item of doc.contents.items) {
      const key = isScalar(item.key) ? String(item.key.value) : null;
      if (key && isScalar(item.value) && item.value.range && typeof item.value.value === 'number' && item.value.type === 'PLAIN') {
        rawScalars.set(key, raw.slice(item.value.range[0], item.value.range[1]).trim());
      }
    }
  }
  const data = doc.toJS({ maxAliasCount: 0 }) as unknown;
  if (data === null || data === undefined) return { data: {}, rawScalars, hadComments };
  if (typeof data !== 'object' || Array.isArray(data) || isSeq(doc.contents)) {
    report.error('P-1', '속성 블록은 "이름: 값" 줄이어야 합니다.', line);
    return null;
  }
  return { data: data as Record<string, unknown>, rawScalars, hadComments };
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

function stripWiki(value: string): string {
  const match = /^\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*$/.exec(value);
  return match ? match[1]!.trim() : value.trim();
}

/** T-1~T-4: 속성 태그를 등록된 모양으로 */
export function normalizeTag(name: string, registered: readonly string[]): { tag: string; known: boolean; nested: boolean } {
  let tag = name.trim().replace(/^#/, '').replace(/\s+/g, '-');
  const nested = tag.includes('/');
  tag = tag.replace(/\//g, '-');
  const found = registered.find((item) => item.toLowerCase() === tag.toLowerCase());
  return { tag: found ?? tag, known: found !== undefined, nested };
}

/**
 * 편집 원문의 속성 블록을 출력 YAML로 바꿉니다(P-1~P-15, T-1~T-4).
 * bodyTags는 본문에서 찾은 태그(T-5, T-6)로, 속성 tags에 더합니다.
 */
export function convertFrontMatter(raw: string | null, ctx: ConvertContext, report: Reporter, bodyTags: readonly string[]): FrontMatterResult {
  const line = 2;
  const parsed = raw === null ? { data: {}, rawScalars: new Map<string, string>(), hadComments: false } : parseYaml(raw, report, line);
  if (!parsed) return { yaml: raw ?? '', data: {} };
  if (raw !== null && /^\s*[A-Za-z_][\w-]*:\s*[|>][-+0-9]*\s*$/m.test(raw)) {
    report.error('P-14', '여러 줄 문자열(| 또는 >)은 쓸 수 없습니다. 한 줄로 합치세요.', line, ['한 줄로 합치기']);
  }
  if (parsed.hadComments) report.notice('P-4', '속성 블록의 YAML 주석(#)은 출력에서 지웁니다.', line);
  const specs = fieldSpecs(ctx.kind);
  const data: Record<string, unknown> = { ...parsed.data };

  // P-9: Obsidian 1.4 이전 이름
  for (const [old, now] of [['tag', 'tags'], ['alias', 'aliases']] as const) {
    if (old in data) {
      const merged = [...toList(data[now]), ...toList(data[old])];
      delete data[old];
      data[now] = merged;
      report.norm('P-9');
    }
  }
  // P-10: Obsidian·Publish 전용 속성
  for (const key of OBSIDIAN_ONLY) {
    if (key in data) {
      delete data[key];
      report.notice('P-10', `Obsidian 전용 속성 ${key}는 사이트에서 쓰지 않아 출력에서 지웁니다.`, line);
    }
  }
  if (bodyTags.length > 0) data.tags = [...toList(data.tags), ...bodyTags];

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    const spec = specs[key];
    if (!spec) {
      report.error('P-11', `명세에 없는 속성 ${key}입니다.`, line, ['지우기']);
      continue;
    }
    if (isEmpty(value)) {
      // 빈 목록은 []로 남깁니다(P-3). 방법의 requires: []는 "필요한 조건 없음"이라는 뜻이고 공개 기준(M-6)이 봅니다.
      if (spec.type === 'list' || spec.type === 'idlist' || spec.type === 'sources' || (spec.type === 'data' && Array.isArray(value))) {
        if (Array.isArray(value)) out[key] = [];
        else report.norm('P-12');
      } else if (spec.required) {
        report.error('P-12', `필수 속성 ${key}가 비어 있습니다.`, line);
      } else report.norm('P-12');
      continue;
    }
    out[key] = normalizeValue(key, value, spec, ctx, report, parsed.rawScalars.get(key), line);
  }

  // P-15: 새 페이지의 created
  if (ctx.kind !== 'hub' && !('created' in out) && ctx.isNew) {
    out.created = ctx.today;
    report.norm('P-15');
  }
  // 필수 속성과 id(P-12, P-13)
  for (const [key, spec] of Object.entries(specs)) {
    if (spec.required && !(key in out) && !(key in data)) report.error('P-12', `필수 속성 ${key}가 없습니다.`, line);
  }
  // 방법군은 파일 이름이 index라 id를 파일 이름과 견주지 않습니다(M-1이 fam- 모양을 봄).
  if (ctx.kind !== 'hub' && ctx.kind !== 'family' && typeof out.id === 'string' && out.id !== ctx.fileId) {
    report.error('P-13', `id(${out.id})가 파일 이름(${ctx.fileId})과 다릅니다.`, line, ['id를 파일 이름으로']);
  }
  if (typeof out.type === 'string' && out.type !== ctx.kind) {
    report.error('P-13', `type(${out.type})이 페이지 폴더의 유형(${ctx.kind})과 다릅니다.`, line);
  }

  const order = (ctx.templateOrder[ctx.kind] ?? DEFAULT_TEMPLATE_ORDER[ctx.kind]).filter((key) => key in specs);
  const keys: string[] = [];
  const extras = ['cover', 'former_ids', 'replaced_by'];
  for (const key of order) {
    if (key in out) keys.push(key);
    if (key === 'created') for (const extra of extras) if (extra in out && !order.includes(extra)) keys.push(extra);
  }
  // 템플릿에 없는 그 밖의 속성은 스키마 순서에서 바로 앞 속성 다음에 둡니다(예: term의 abbreviation은 term_en 다음).
  const schemaOrder = Object.keys(specs);
  for (const key of schemaOrder) {
    if (!(key in out) || keys.includes(key)) continue;
    let at = keys.length;
    for (let p = schemaOrder.indexOf(key) - 1; p >= 0; p--) {
      const found = keys.indexOf(schemaOrder[p]!);
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    keys.splice(at, 0, key);
  }
  // 순서만 바뀐 것도 정규화로 적습니다(편집 묶음 화면의 "정규화만" 표시).
  if (Object.keys(out).join('\n') !== keys.join('\n')) report.norm('P-2');
  const lines: string[] = [];
  for (const key of keys) lines.push(...renderField(key, out[key], specs[key]!));
  return { yaml: lines.length > 0 ? `${lines.join('\n')}\n` : '', data: out };
}

function toList(value: unknown): unknown[] {
  if (value === null || value === undefined || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

function normalizeValue(
  key: string,
  value: unknown,
  spec: FieldSpec,
  ctx: ConvertContext,
  report: Reporter,
  rawScalar: string | undefined,
  line: number,
): unknown {
  switch (spec.type) {
    case 'int': {
      if (typeof value === 'string' && /^[-+]?\d+$/.test(value.trim())) {
        report.norm('P-7');
        return Number(value.trim());
      }
      return value;
    }
    case 'bool': {
      if (typeof value === 'string' && /^(true|false)$/i.test(value.trim())) {
        report.norm('P-7');
        return value.trim().toLowerCase() === 'true';
      }
      return value;
    }
    case 'date': {
      const text = String(value instanceof Date ? value.toISOString() : value).trim();
      const match = /^(\d{4}-\d{2}-\d{2})[T ]\d/.exec(text);
      if (match) {
        report.notice('P-8', `날짜 속성 ${key}의 시간은 지우고 날짜만 씁니다.`, line);
        return match[1];
      }
      return text;
    }
    case 'id':
    case 'string':
    case 'enum': {
      if (typeof value === 'number' && rawScalar !== undefined) return rawScalar;
      if (typeof value !== 'string') return String(value);
      if (spec.type === 'id' && /\[\[/.test(value)) {
        report.norm('P-5');
        return stripWiki(value);
      }
      return value;
    }
    case 'list':
    case 'idlist': {
      let items = toList(value);
      if (!Array.isArray(value) && typeof value === 'string') {
        items = value.split(',').map((item) => item.trim()).filter(Boolean);
        report.norm('P-6');
      }
      let strings = items.map((item) => (typeof item === 'string' ? item : String(item)));
      if (spec.type === 'idlist') {
        strings = strings.map((item) => {
          if (/\[\[/.test(item)) report.norm('P-5');
          return stripWiki(item);
        });
      }
      if (key === 'tags') {
        const seen = new Set<string>();
        const tags: string[] = [];
        for (const item of strings) {
          const { tag, known, nested } = normalizeTag(item, ctx.tags);
          if (nested) report.notice('T-3', `중첩 태그 ${item}는 ${tag}로 씁니다.`, line);
          if (!known) report.error('T-4', `등록되지 않은 태그 ${tag}입니다. content/tags.json에 먼저 등록하세요.`, line, ['tags.json에 등록', '비슷한 등록 태그로 바꾸기']);
          if (tag !== item) report.norm('T-1');
          if (!seen.has(tag)) {
            seen.add(tag);
            tags.push(tag);
          }
        }
        return tags;
      }
      return strings;
    }
    case 'sources':
      return toList(value);
    case 'data':
      return value;
  }
}

/** 한 줄 모양({ a: 1 }, [a, b]) 안의 값. 쉼표와 괄호가 든 글자도 따옴표로 감쌉니다. */
function flow(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(flow).join(', ')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length === 0 ? '{}' : `{ ${entries.map(([k, v]) => `${yamlString(k)}: ${flow(v)}`).join(', ')} }`;
  }
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const text = String(value);
  return /[,[\]{}]/.test(text) ? `'${text.replace(/'/g, "''")}'` : yamlString(text);
}

/**
 * 묶음과 목록이 든 값(type: data)을 templates/method.mdx의 모양으로 씁니다. 값만 든 목록은 한 줄([a, b]),
 * 묶음의 목록(params)은 항목마다 여러 줄, 셋째 층부터의 묶음(advice의 값)은 한 줄({ value: 3, reason: … })입니다.
 */
function renderData(key: string, value: unknown, indent: string, depth: number): string[] {
  const name = `${indent}${yamlString(key)}:`;
  const isMap = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  if (isMap(value) && Object.keys(value).length > 0 && depth < 2) {
    return [name, ...Object.entries(value).flatMap(([k, v]) => renderData(k, v, `${indent}  `, depth + 1))];
  }
  if (Array.isArray(value) && value.length > 0 && value.every((item) => isMap(item) && Object.keys(item).length > 0)) {
    const lines = [name];
    for (const item of value as Record<string, unknown>[]) {
      const inner = Object.entries(item).flatMap(([k, v]) => renderData(k, v, `${indent}    `, depth + 1));
      inner[0] = `${indent}  - ${inner[0]!.trimStart()}`;
      lines.push(...inner);
    }
    return lines;
  }
  if (value === null || typeof value === 'object') return [`${name} ${flow(value)}`];
  return [`${name} ${scalar(value, false)}`];
}

function renderField(key: string, value: unknown, spec: FieldSpec): string[] {
  if (spec.type === 'data') return renderData(key, value, '', 0);
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${key}: []`];
    const lines = [`${key}:`];
    for (const item of value) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const entries = Object.entries(item as Record<string, unknown>);
        const ordered = [...entries].sort(([a], [b]) => (a === 'title' ? -1 : b === 'title' ? 1 : 0));
        ordered.forEach(([innerKey, innerValue], index) => {
          lines.push(`${index === 0 ? '  - ' : '    '}${innerKey}: ${scalar(innerValue, false)}`);
        });
      } else lines.push(`  - ${scalar(item, false)}`);
    }
    return lines;
  }
  return [`${key}: ${scalar(value, spec.type === 'date')}`];
}

function scalar(value: unknown, asDate: boolean): string {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return "''";
  return yamlString(String(value), asDate);
}
