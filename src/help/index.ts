import docs from 'virtual:dsl-help';
import type { HelpDoc } from './types.ts';

/** 빌드할 때 넣은 도움말 가운데 한 편집기의 글(순서대로) */
export function helpDocs(editor: string): readonly HelpDoc[] {
  return docs.filter((doc) => doc.editor === editor);
}

export type { HelpDoc } from './types.ts';
