import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { deleteMarkupBackward, insertNewlineContinueMarkup, markdownLanguage } from '@codemirror/lang-markdown';
import { bracketMatching, HighlightStyle, indentOnInput, LanguageSupport, syntaxHighlighting } from '@codemirror/language';
import { lintGutter, lintKeymap, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { drawSelection, dropCursor, EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { Diagnostic } from '../../../core/convert/types.ts';
import { obsidianCompletions, type CompletionHost } from './completion.ts';
import { toEditorDiagnostics, type FixHost } from './diagnostics.ts';
import { bodyStart, livePreview, previewHost, refreshPreview, type EditMode, type PreviewHost } from './live-preview.ts';
import { editorTheme } from './theme.ts';

// CodeMirror 6 편집기(데이터베이스 편집기 정책 3.1). 실시간 미리보기와 원문 모드, 자동완성, 검사 밑줄과 빠른 고침,
// 이미지 붙여 넣기·끌어 놓기를 묶습니다. 편집기는 섀도 DOM 안에 두어, CodeMirror의 스타일이 <style> 요소 대신
// CSSStyleSheet(adoptedStyleSheets)로 들어가게 합니다. 그래서 CSP의 style-src를 풀지 않습니다.

/** 눈에 보이는 맨 위 줄. 편집 칸이 스스로 스크롤하지 않고 바깥 화면이 스크롤할 때도 맞게 셉니다(따라 스크롤, V-5). */
function topVisibleLine(editor: EditorView): number {
  let top = editor.scrollDOM.getBoundingClientRect().top;
  let node: Node | null = editor.dom.parentNode;
  while (node) {
    if (node instanceof HTMLElement) {
      const style = getComputedStyle(node);
      if (/(auto|scroll|hidden)/.test(style.overflowY)) top = Math.max(top, node.getBoundingClientRect().top);
      node = node.parentNode;
    } else if (node instanceof ShadowRoot) node = node.host;
    else node = null;
  }
  // documentTop은 화면 좌표의 문서 맨 위라, 보이는 맨 위와의 차이가 문서 안의 높이입니다.
  const height = Math.max(0, top - editor.documentTop);
  return editor.state.doc.lineAt(editor.lineBlockAtHeight(height).from).number;
}

export interface CodeEditorHandle {
  focus(): void;
  /** 그 줄로 커서를 옮기고 가운데로 보입니다 */
  jumpTo(line: number): void;
  /** 커서는 두고 그 줄이 맨 위에 오게 스크롤합니다(미리보기 따라 스크롤) */
  scrollToLine(line: number): void;
  /** 커서 자리에 글을 넣습니다 */
  insertText(text: string, at?: number): void;
  /** 글 전체를 바꿉니다(같은 앞뒤는 두고 바뀐 곳만) */
  setText(text: string): void;
  getText(): string;
  cursor(): number;
  /** 검사 항목의 빠른 고침을 실행합니다. 실행할 수 있는 고침이 없으면 false */
  applyFix(item: Diagnostic, label: string): boolean;
}

export interface CodeEditorProps {
  readonly initial: string;
  readonly mode: EditMode;
  readonly readOnly?: boolean;
  readonly host: PreviewHost;
  readonly completion: CompletionHost;
  readonly diagnostics: readonly Diagnostic[];
  readonly fix: FixHost;
  /** 미리보기 자료(이미지·제목)가 바뀐 때마다 바뀌는 값 */
  readonly refresh: string;
  readonly label: string;
  readonly testId?: string;
  readonly onChange: (text: string) => void;
  /** 화면 맨 위에 보이는 줄(따라 스크롤) */
  readonly onTopLine?: (line: number) => void;
  /** 붙여 넣거나 끌어 놓은 파일(이미지 넣기, 정책 A-1) */
  readonly onFiles?: (files: File[], at: number) => void;
}

const PHRASES = {
  Find: '찾기',
  Replace: '바꾸기',
  next: '다음',
  previous: '이전',
  all: '모두',
  'match case': '대소문자 구분',
  'by word': '낱말 단위',
  regexp: '정규식',
  replace: '바꾸기',
  'replace all': '모두 바꾸기',
  close: '닫기',
  'current match': '지금 찾은 곳',
  'replaced $ matches': '$곳을 바꿨습니다',
  'replaced match on line $': '$줄에서 바꿨습니다',
  'on line': '줄',
  'Go to line': '줄로 가기',
  go: '가기',
  Diagnostics: '검사 결과',
  'No diagnostics': '검사 결과 없음',
  Completions: '제안',
  'Selection deletion': '고른 곳 지우기',
};

const highlight = HighlightStyle.define([
  { tag: tags.heading1, class: 'cm-tok-h1' },
  { tag: tags.heading2, class: 'cm-tok-h2' },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], class: 'cm-tok-h3' },
  { tag: tags.strong, class: 'cm-tok-strong' },
  { tag: tags.emphasis, class: 'cm-tok-em' },
  { tag: tags.strikethrough, class: 'cm-tok-strike' },
  { tag: [tags.link, tags.url], class: 'cm-tok-link' },
  { tag: tags.monospace, class: 'cm-tok-code' },
  { tag: [tags.processingInstruction, tags.meta], class: 'cm-tok-meta' },
  { tag: tags.quote, class: 'cm-tok-quote' },
  { tag: tags.list, class: 'cm-tok-list' },
  { tag: [tags.keyword, tags.atom], class: 'cm-tok-keyword' },
  { tag: [tags.string, tags.special(tags.string)], class: 'cm-tok-string' },
  { tag: tags.comment, class: 'cm-tok-comment' },
  { tag: [tags.number, tags.bool], class: 'cm-tok-number' },
  { tag: tags.propertyName, class: 'cm-tok-property' },
]);

function modeExtensions(mode: EditMode): Extension {
  return mode === 'source' ? [lineNumbers(), lintGutter(), EditorView.editorAttributes.of({ class: 'is-source' })] : [EditorView.editorAttributes.of({ class: 'is-live' })];
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(props, ref) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(props);
  const modeSlot = useRef(new Compartment());
  const readOnlySlot = useRef(new Compartment());
  // 미리보기 자료(제목·이미지·수식)는 늘 같은 객체가 최신 값을 읽게 해, 바뀔 때 편집기 설정을 다시 하지 않습니다
  // (설정을 다시 하면 열린 자동완성이 닫힘). 바뀌면 refreshPreview로 장식만 다시 만듭니다.
  const host = useRef<PreviewHost>({
    get mode() {
      return latest.current.mode;
    },
    title: (target) => latest.current.host.title(target),
    image: (name) => latest.current.host.image(name),
    math: (tex, display) => latest.current.host.math(tex, display),
    open: (target, anchor) => latest.current.host.open(target, anchor),
  });
  useEffect(() => {
    latest.current = props;
  });

  // 처음 한 번 편집기를 만듭니다. 글은 그 뒤로 편집기가 들고, 바꿀 때는 setText를 씁니다.
  useEffect(() => {
    const element = parent.current;
    if (!element) return;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    const mount = document.createElement('div');
    mount.style.height = '100%';
    shadow.appendChild(mount);
    const initial = latest.current;
    const state = EditorState.create({
      doc: initial.initial,
      selection: { anchor: initial.mode === 'live' ? bodyStart(initial.initial) : 0 },
      extensions: [
        EditorState.phrases.of(PHRASES),
        history(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        autocompletion({ override: [obsidianCompletions(() => latest.current.completion)], icons: false }),
        // 목록·인용을 이어 쓰는 Enter와 표시를 지우는 Backspace(Obsidian과 같음). 코드 블록 안 언어 강조는 하지 않습니다.
        keymap.of([{ key: 'Enter', run: insertNewlineContinueMarkup }, { key: 'Backspace', run: deleteMarkupBackward }]),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, ...lintKeymap, indentWithTab]),
        new LanguageSupport(markdownLanguage),
        syntaxHighlighting(highlight),
        editorTheme,
        EditorView.lineWrapping,
        livePreview(),
        modeSlot.current.of(modeExtensions(initial.mode)),
        previewHost.of(host.current),
        readOnlySlot.current.of([EditorState.readOnly.of(initial.readOnly ?? false), EditorView.editable.of(!(initial.readOnly ?? false))]),
        EditorView.contentAttributes.of({
          'aria-label': initial.label,
          'aria-multiline': 'true',
          spellcheck: 'false',
          autocapitalize: 'off',
          ...(initial.testId ? { 'data-testid': initial.testId } : {}),
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) latest.current.onChange(update.state.doc.toString());
        }),
        EditorView.domEventHandlers({
          paste(event, editor) {
            const files = [...(event.clipboardData?.files ?? [])];
            if (files.length === 0 || !latest.current.onFiles) return false;
            event.preventDefault();
            latest.current.onFiles(files, editor.state.selection.main.head);
            return true;
          },
          drop(event, editor) {
            const files = [...(event.dataTransfer?.files ?? [])];
            if (files.length === 0 || !latest.current.onFiles) return false;
            event.preventDefault();
            const at = editor.posAtCoords({ x: event.clientX, y: event.clientY }) ?? editor.state.selection.main.head;
            latest.current.onFiles(files, at);
            return true;
          },
          scroll(_event, editor) {
            const report = latest.current.onTopLine;
            if (!report) return false;
            report(topVisibleLine(editor));
            return false;
          },
        }),
      ],
    });
    const created = new EditorView({ state, parent: mount, root: shadow });
    view.current = created;
    return () => {
      created.destroy();
      mount.remove();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: [modeSlot.current.reconfigure(modeExtensions(props.mode)), refreshPreview.of(null)] });
  }, [props.mode]);

  useEffect(() => {
    view.current?.dispatch({ effects: refreshPreview.of(null) });
  }, [props.host, props.refresh]);

  useEffect(() => {
    const readOnly = props.readOnly ?? false;
    view.current?.dispatch({ effects: readOnlySlot.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) });
  }, [props.readOnly]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch(setDiagnostics(editor.state, toEditorDiagnostics(editor.state, props.diagnostics, props.fix)));
  }, [props.diagnostics, props.fix]);

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    jumpTo(line: number) {
      const editor = view.current;
      if (!editor) return;
      const at = editor.state.doc.line(Math.min(Math.max(line, 1), editor.state.doc.lines));
      editor.dispatch({ selection: { anchor: at.from }, effects: EditorView.scrollIntoView(at.from, { y: 'center' }) });
      editor.focus();
    },
    scrollToLine(line: number) {
      const editor = view.current;
      if (!editor) return;
      const at = editor.state.doc.line(Math.min(Math.max(line, 1), editor.state.doc.lines));
      editor.dispatch({ effects: EditorView.scrollIntoView(at.from, { y: 'start' }) });
    },
    insertText(text: string, at?: number) {
      const editor = view.current;
      if (!editor) return;
      const range = at === undefined ? editor.state.selection.main : { from: at, to: at };
      editor.dispatch({ changes: { from: range.from, to: range.to, insert: text }, selection: { anchor: range.from + text.length }, scrollIntoView: true });
      editor.focus();
    },
    setText(text: string) {
      const editor = view.current;
      if (!editor) return;
      const current = editor.state.doc.toString();
      if (current === text) return;
      let start = 0;
      while (start < current.length && start < text.length && current[start] === text[start]) start++;
      let end = 0;
      while (end < current.length - start && end < text.length - start && current[current.length - 1 - end] === text[text.length - 1 - end]) end++;
      editor.dispatch({ changes: { from: start, to: current.length - end, insert: text.slice(start, text.length - end) } });
    },
    getText: () => view.current?.state.doc.toString() ?? '',
    cursor: () => view.current?.state.selection.main.head ?? 0,
    applyFix(item: Diagnostic, label: string) {
      const editor = view.current;
      if (!editor || editor.state.readOnly) return false;
      const [diagnostic] = toEditorDiagnostics(editor.state, [item], props.fix);
      const action = diagnostic?.actions?.find((candidate) => candidate.name === label);
      if (!diagnostic || !action) return false;
      action.apply(editor, diagnostic.from, diagnostic.to);
      editor.focus();
      return true;
    },
  }));

  return <div ref={parent} className={`obs-cm is-${props.mode}`} data-testid="page-editor-cm" />;
});
