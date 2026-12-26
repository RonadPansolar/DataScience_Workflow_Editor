import { Lock, Plus, X } from 'lucide-react';
import { Fold } from '../shared/Fold.tsx';
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { PageKind } from '../../core/convert/types.ts';
import { readProperties } from '../../core/edit/page-ops.ts';
import type { KbIndex } from '../../core/kb/kb-index.ts';
import { propertyFields, TYPE_LABEL, type PropertyField } from '../../core/kb/page-schema.ts';

// 속성 화면(데이터베이스 편집기 정책 3.1, Obsidian 속성 보기). 편집 원문의 머리말을 칸마다 고칩니다.
// 고른 값·관계·태그·출처(객체 목록)를 화면에서 고치고, 원문 모드에서는 YAML을 바로 고칩니다.
// id와 만든 날은 잠겨 있습니다(id 바꾸기, 정책 12.4 "고치기").

/** 늘 보이는 속성 */
const FIRST: ReadonlySet<string> = new Set(['title', 'description', 'status']);

export interface PropertyEditorProps {
  readonly text: string;
  readonly kind: PageKind;
  readonly order: readonly string[] | undefined;
  readonly kb: KbIndex;
  readonly tags: readonly string[];
  readonly readOnly?: boolean;
  readonly onPatch: (patch: Record<string, unknown>) => void;
  /** 방법·방법군: 구조 속성을 고치는 로드맵 편집기의 그 자리로 */
  readonly onOpenStructure?: () => void;
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value];
}

function display(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function TextField({ id, value, type = 'text', readOnly, onCommit }: { id: string; value: string; type?: string; readOnly: boolean; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      id={id}
      className="obs-input obs-prop-input"
      type={type}
      value={draft ?? value}
      readOnly={readOnly}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') setDraft(null);
      }}
    />
  );
}

function Chips({
  id,
  items,
  label,
  render,
  suggestions,
  readOnly,
  placeholder,
  onChange,
}: {
  id: string;
  items: readonly string[];
  label: string;
  render?: (item: string) => ReactNode;
  suggestions?: readonly { value: string; label: string }[];
  readOnly: boolean;
  placeholder: string;
  onChange: (items: string[]) => void;
}) {
  const [input, setInput] = useState('');
  const listId = `${id}-list`;
  const add = () => {
    const value = input.trim();
    if (!value || items.includes(value)) {
      setInput('');
      return;
    }
    onChange([...items, value]);
    setInput('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add();
    } else if (event.key === 'Backspace' && !input && items.length > 0) onChange(items.slice(0, -1));
  };
  return (
    <div className="obs-chips">
      {items.map((item) => (
        <span key={item} className="obs-pill obs-chip">
          {render ? render(item) : item}
          {readOnly ? null : (
            <button type="button" className="obs-chip-remove" aria-label={`${label}에서 ${item} 빼기`} onClick={() => onChange(items.filter((other) => other !== item))}>
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
        </span>
      ))}
      {readOnly ? null : (
        <>
          <input
            id={id}
            className="obs-input obs-chip-input"
            value={input}
            list={suggestions ? listId : undefined}
            placeholder={placeholder}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            onBlur={add}
          />
          {suggestions ? (
            <datalist id={listId}>
              {suggestions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </datalist>
          ) : null}
        </>
      )}
    </div>
  );
}

function SourcesField({ id, value, readOnly, onChange }: { id: string; value: unknown; readOnly: boolean; onChange: (value: unknown[]) => void }) {
  const items = asList(value).map((item) =>
    item && typeof item === 'object' ? { title: String((item as Record<string, unknown>).title ?? ''), url: String((item as Record<string, unknown>).url ?? '') } : { title: '', url: String(item) },
  );
  const write = (next: { title: string; url: string }[]) => onChange(next.map((item) => (item.title.trim() ? { title: item.title.trim(), url: item.url.trim() } : item.url.trim())));
  return (
    <div className="obs-sources" id={id}>
      {items.map((item, index) => (
        <div key={index} className="obs-source-row">
          <TextField id={`${id}-${index}-title`} value={item.title} readOnly={readOnly} onCommit={(title) => write(items.map((other, i) => (i === index ? { ...other, title } : other)))} />
          <TextField id={`${id}-${index}-url`} value={item.url} type="url" readOnly={readOnly} onCommit={(url) => write(items.map((other, i) => (i === index ? { ...other, url } : other)))} />
          {readOnly ? null : (
            <button type="button" className="obs-icon-tab" aria-label={`출처 ${index + 1} 빼기`} onClick={() => write(items.filter((_, i) => i !== index))}>
              <X className="size-3.5" aria-hidden="true" />
            </button>
          )}
          <span className="sr-only">
            <label htmlFor={`${id}-${index}-title`}>출처 {index + 1} 제목</label>
            <label htmlFor={`${id}-${index}-url`}>출처 {index + 1} 주소</label>
          </span>
        </div>
      ))}
      {readOnly ? null : (
        <button type="button" className="obs-button obs-button-small" onClick={() => write([...items, { title: '', url: 'https://' }])}>
          <Plus className="size-3.5" aria-hidden="true" /> 출처 더하기
        </button>
      )}
    </div>
  );
}

export function PropertyEditor({ text, kind, order, kb, tags, readOnly = false, onPatch, onOpenStructure }: PropertyEditorProps) {
  const base = useId();
  const props = readProperties(text);
  const fields = propertyFields(kind, order);
  if (props.error) {
    return (
      <section className="obs-props obs-props-edit" aria-label="속성">
        <p className="obs-props-heading">속성</p>
        <p className="obs-error">속성 블록을 읽지 못했습니다: {props.error} 편집 막대의 "원문 모드"로 바꿔 YAML을 고치세요.</p>
      </section>
    );
  }
  const data = props.data ?? {};
  const candidates = (kinds: readonly PageKind[]) =>
    kb.pages.filter((page) => page.root === 'content/kb' && !page.isIndex && page.type !== null && kinds.includes(page.type as PageKind)).map((page) => ({ value: page.id, label: page.title }));
  const titled = (id: string) => {
    const page = kb.byId.get(id);
    return page ? (
      <span title={id}>{page.title}</span>
    ) : (
      <span className="obs-wikilink-missing" title="없는 페이지">
        {id}
      </span>
    );
  };
  const control = (field: PropertyField): ReactNode => {
    const id = `${base}-${field.key}`;
    const value = data[field.key];
    if (field.locked) {
      return (
        <span className="obs-prop-locked" title={field.locked}>
          <Lock className="size-3" aria-hidden="true" /> {display(value) || '비어 있음'}
          <span className="sr-only">({field.locked})</span>
        </span>
      );
    }
    switch (field.type) {
      case 'enum':
        return (
          <select id={id} className="obs-input obs-prop-input" value={display(value)} disabled={readOnly} onChange={(event) => onPatch({ [field.key]: event.target.value || undefined })}>
            {field.required ? null : <option value="">(없음)</option>}
            {value !== undefined && !field.options?.some((option) => option.value === display(value)) ? <option value={display(value)}>{display(value)}(모르는 값)</option> : null}
            {field.options?.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        );
      case 'bool':
        return <input id={id} type="checkbox" className="obs-checkbox" checked={value === true} disabled={readOnly} onChange={(event) => onPatch({ [field.key]: event.target.checked })} />;
      case 'int':
        return <TextField id={id} type="number" value={display(value)} readOnly={readOnly} onCommit={(next) => onPatch({ [field.key]: next.trim() === '' ? undefined : Number(next) })} />;
      case 'date':
        return <TextField id={id} type="date" value={display(value)} readOnly={readOnly} onCommit={(next) => onPatch({ [field.key]: next || undefined })} />;
      case 'list':
        return (
          <Chips
            id={id}
            label={field.label}
            items={asList(value).map(display)}
            readOnly={readOnly}
            placeholder={field.key === 'tags' ? '태그 이름' : '더할 값'}
            {...(field.key === 'tags' ? { suggestions: tags.map((tag) => ({ value: tag, label: tag })) } : {})}
            onChange={(items) => onPatch({ [field.key]: items })}
          />
        );
      case 'idlist':
        return (
          <Chips
            id={id}
            label={field.label}
            items={asList(value).map(display)}
            readOnly={readOnly}
            placeholder="페이지 id"
            render={titled}
            suggestions={candidates(field.relation ?? [])}
            onChange={(items) => onPatch({ [field.key]: items })}
          />
        );
      case 'id':
        return (
          <Chips
            id={id}
            label={field.label}
            items={asList(value).map(display).slice(0, 1)}
            readOnly={readOnly}
            placeholder="페이지 id"
            render={titled}
            suggestions={candidates(field.relation ?? [])}
            onChange={(items) => onPatch({ [field.key]: items.length ? items[items.length - 1] : undefined })}
          />
        );
      case 'sources':
        return <SourcesField id={id} value={value} readOnly={readOnly} onChange={(items) => onPatch({ [field.key]: items })} />;
      default:
        return <TextField id={id} value={display(value)} readOnly={readOnly} onCommit={(next) => onPatch({ [field.key]: next === '' && !field.required ? undefined : next })} />;
    }
  };
  const known = new Set(fields.map((field) => field.key));
  const extra = Object.keys(data).filter((key) => !known.has(key));
  const row = (field: PropertyField) => (
    <div key={field.key} className="obs-prop-row" data-key={field.key}>
      <dt className="obs-prop-key">
        <label htmlFor={`${base}-${field.key}`} title={`${field.key}${field.help ? ` — ${field.help}` : ''}`}>
          {field.label}
          {field.required ? <span aria-label="필수"> *</span> : null}
        </label>
      </dt>
      <dd className="obs-prop-value">{control(field)}</dd>
    </div>
  );
  const first = fields.filter((field) => FIRST.has(field.key));
  const rest = fields.filter((field) => !FIRST.has(field.key));
  const empty = rest.filter((field) => field.required && !field.locked && (data[field.key] === undefined || data[field.key] === '' || (Array.isArray(data[field.key]) && (data[field.key] as unknown[]).length === 0)));
  return (
    <section className="obs-props obs-props-edit" aria-label="속성" data-testid="property-editor">
      <p className="obs-props-heading">
        속성 <span className="obs-hint">· {TYPE_LABEL[kind]}</span>
        {onOpenStructure ? (
          <button type="button" className="obs-link-button" onClick={onOpenStructure}>
            구조 속성은 로드맵 편집기에서 고치기
          </button>
        ) : null}
      </p>
      <dl className="obs-props-list">
        {first.map(row)}
        {extra.map((key) => (
          <div key={key} className="obs-prop-row is-extra">
            <dt className="obs-prop-key">{key}</dt>
            <dd className="obs-prop-value">
              <span className="obs-warn">명세에 없는 속성입니다(P-11). 원문 모드에서 지우거나 고치세요.</span>
            </dd>
          </div>
        ))}
      </dl>
      {/* 자주 고치는 제목·설명·상태만 늘 보이고, 나머지는 펴서 봅니다. */}
      {rest.length > 0 ? (
        <Fold
          id="db-properties"
          className="ps-fold obs-fold"
          title="다른 속성"
          note={empty.length ? <span className="obs-warn">꼭 채울 칸 {empty.length}개: {empty.map((field) => field.label).join(', ')}</span> : `${rest.length}개`}
        >
          <dl className="obs-props-list">{rest.map(row)}</dl>
        </Fold>
      ) : null}
    </section>
  );
}
