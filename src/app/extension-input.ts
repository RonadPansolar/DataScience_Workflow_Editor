import { vocabSchema } from '@dsl/schema/extension';
import { decodeUtf8 } from '../core/bytes.ts';
import { contextFor } from '../core/convert/context.ts';
import { convertPage } from '../core/convert/convert.ts';
import { draftKind, type Draft } from '../core/edit/types.ts';
import { buildKbIndex } from '../core/kb/kb-index.ts';
import { overlayExtensionFiles, publishGapsOf, readExtensionFiles, type ExtensionInput } from '../core/roadmap/extension.ts';
import type { SourceBundle } from '../core/source/types.ts';
import type { SourceFiles } from './convert-library.ts';
import type { Workspace } from './workspace.ts';

/** 확장 검사에 넘길 어휘·레시피(불러온 main과, 초안을 얹은 것)와 main의 지식 베이스 */
export function extensionInput(source: SourceBundle, files: SourceFiles, drafts: readonly Draft[]): ExtensionInput {
  const read = (path: string) => {
    const bytes = files.read(path);
    return bytes ? decodeUtf8(bytes, false) : null;
  };
  const base = readExtensionFiles(source.files.map((file) => file.path), read);
  return { base, baseKb: files.kb, head: overlayExtensionFiles(base, drafts.map((draft) => ({ path: draft.path, source: draft.source, deleted: draftKind(draft) === 'delete' }))) };
}

/** 고치고 있는 방법의 편집 원문으로 본 공개 기준(8.6)에서 빠진 것. 비었으면 공개로 바꿀 수 있습니다. */
export function methodGaps(workspace: Workspace, path: string, text: string): string[] {
  const { head } = extensionInput(workspace.source, workspace.files, workspace.drafts);
  let vocab = null;
  try {
    vocab = vocabSchema.safeParse(JSON.parse(head.vocab ?? 'null')).data ?? null;
  } catch {
    // 읽지 못한 어휘는 문제 목록의 K-1이 알립니다.
  }
  const output = convertPage(text, contextFor(workspace.overlay.library, path, { isNew: false, today: workspace.today })).output;
  const page = buildKbIndex([{ path, text: output }]).byPath.get(path);
  return page ? publishGapsOf(page, vocab, workspace.files.kb) : [];
}
