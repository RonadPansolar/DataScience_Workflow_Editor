import { startCompletion } from '@codemirror/autocomplete';
import type { Action, Diagnostic as CmDiagnostic } from '@codemirror/lint';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { Diagnostic } from '../../../core/convert/types.ts';

// 검사 결과를 편집기 밑줄로(데이터베이스 편집기 정책 3.5): 차단은 빨간 밑줄과 빠른 고침, 근사는 노란 밑줄,
// 11절 경고는 주황 밑줄. 정규화는 밑줄 없이 출력 보기에서만 보입니다.

export interface FixHost {
  readonly fileId: string;
  /** 새 페이지 만들기 창을 그 id로 엽니다 */
  readonly newPage: (id: string) => void;
  /** 이미지 넣기 창을 엽니다 */
  readonly insertImage: () => void;
}

const SEVERITY: Record<Diagnostic['level'], CmDiagnostic['severity']> = { error: 'error', warning: 'warning', notice: 'info' };

function lineRange(state: EditorState, line: number | null): { from: number; to: number } {
  const at = state.doc.line(Math.min(Math.max(line ?? 1, 1), state.doc.lines));
  const indent = /^\s*/.exec(at.text)![0].length;
  return { from: at.from + Math.min(indent, at.length), to: at.to };
}

function quoted(message: string): string | null {
  return /"([^"]+)"/.exec(message)?.[1] ?? null;
}

function replaceInLine(view: EditorView, lineNo: number, pattern: RegExp, replace: (match: RegExpExecArray) => string): boolean {
  const line = view.state.doc.line(lineNo);
  const match = pattern.exec(line.text);
  if (!match) return false;
  const from = line.from + match.index;
  view.dispatch({ changes: { from, to: from + match[0].length, insert: replace(match) } });
  return true;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function actionFor(label: string, item: Diagnostic, host: FixHost): Action | null {
  const lineNo = item.line ?? 1;
  const linkTo = /^그 페이지로 잇기: (.+)$/.exec(label);
  if (linkTo) {
    const target = quoted(item.message);
    if (!target) return null;
    return {
      name: label,
      apply: (view) => {
        replaceInLine(view, lineNo, new RegExp(`\\[\\[${escapeRegExp(target)}(#[^\\]|]*)?(\\\\?\\|[^\\]]*)?\\]\\]`), (match) => `[[${linkTo[1]}${match[1] ?? ''}${match[2] ?? `|${target}`}]]`);
      },
    };
  }
  switch (label) {
    case '새 페이지 만들기': {
      const target = quoted(item.message);
      return target ? { name: label, apply: () => host.newPage(target.toLowerCase()) } : null;
    }
    case 'id를 파일 이름으로':
      return { name: label, apply: (view) => void replaceInLine(view, lineNo, /^id:.*$/, () => `id: ${host.fileId}`) };
    case '이미지 넣기':
      return { name: label, apply: () => host.insertImage() };
    case '대체 텍스트 입력':
      return {
        name: label,
        apply: (view) => {
          const line = view.state.doc.line(lineNo);
          const match = /!\[\[([^\]|]+)\]\]/.exec(line.text);
          if (!match) return;
          const at = line.from + match.index + 3 + match[1]!.length;
          view.dispatch({ changes: { from: at, insert: '|' }, selection: { anchor: at + 1 } });
          view.focus();
        },
      };
    case '종류 이름을 제목으로 넣기':
      return { name: label, apply: (view) => void replaceInLine(view, lineNo, /\[!([^\]|]+)\]([-+])\s*$/, (match) => `[!${match[1]}]${match[2]} ${match[1]}`) };
    case '링크로 바꾸기':
      return { name: label, apply: (view) => void replaceInLine(view, lineNo, /!\[\[([^\]]+)\]\]/, (match) => `[[${match[1]}]]`) };
    case 'summary 블록 삽입':
      return { name: label, apply: (view) => void replaceInLine(view, lineNo, /!\[\[([^\]#|]+)\]\]/, (match) => `![[${match[1]}#^summary]]`) };
    case '코드로 두기(언어 text)':
      return { name: label, apply: (view) => void replaceInLine(view, lineNo, /^(\s*(?:>\s*)*)(`{3,}|~{3,})\s*\S+.*$/, (match) => `${match[1]}${match[2]}text`) };
    case '지우기':
      return {
        name: label,
        apply: (view) => {
          const line = view.state.doc.line(lineNo);
          view.dispatch({ changes: { from: line.from, to: Math.min(line.to + 1, view.state.doc.length) } });
        },
      };
    case '대상의 제목·블록 고르기':
      return {
        name: label,
        apply: (view) => {
          const line = view.state.doc.line(lineNo);
          const match = /\[\[[^\]#|]*#\^?/.exec(line.text);
          if (!match) return;
          const at = line.from + match.index + match[0].length;
          const end = line.text.slice(match.index + match[0].length).search(/[\]|]/);
          view.dispatch({ selection: { anchor: at, head: end >= 0 ? at + end : at } });
          view.focus();
          startCompletion(view);
        },
      };
    default:
      return null;
  }
}

/** 변환기 진단 → CodeMirror 진단(밑줄과 빠른 고침) */
/** 단추 하나로 실행할 수 있는 빠른 고침(앞)과 손으로 고치는 법(뒤) */
export function splitFixes(item: Diagnostic, host: FixHost): { actions: string[]; manual: string[] } {
  const actions: string[] = [];
  const manual: string[] = [];
  for (const label of item.fixes ?? []) (actionFor(label, item, host) ? actions : manual).push(label);
  return { actions, manual };
}

export function toEditorDiagnostics(state: EditorState, items: readonly Diagnostic[], host: FixHost): CmDiagnostic[] {
  return items.map((item) => {
    const range = lineRange(state, item.line);
    const actions = (item.fixes ?? []).map((label) => actionFor(label, item, host)).filter((action): action is Action => action !== null);
    const manual = (item.fixes ?? []).filter((label) => !actions.some((action) => action.name === label));
    return {
      ...range,
      severity: SEVERITY[item.level],
      source: item.rule,
      message: `${item.message}${manual.length ? ` (고치는 법: ${manual.join(', ')})` : ''}`,
      ...(actions.length ? { actions } : {}),
    };
  });
}
