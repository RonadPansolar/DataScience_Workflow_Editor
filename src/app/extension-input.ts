import { decodeUtf8 } from '../core/bytes.ts';
import { draftKind, type Draft } from '../core/edit/types.ts';
import { overlayExtensionFiles, readExtensionFiles, type ExtensionInput } from '../core/roadmap/extension.ts';
import type { SourceBundle } from '../core/source/types.ts';
import type { SourceFiles } from './convert-library.ts';

/** 확장 검사에 넘길 어휘·레시피(불러온 main과, 초안을 얹은 것)와 main의 지식 베이스 */
export function extensionInput(source: SourceBundle, files: SourceFiles, drafts: readonly Draft[]): ExtensionInput {
  const read = (path: string) => {
    const bytes = files.read(path);
    return bytes ? decodeUtf8(bytes, false) : null;
  };
  const base = readExtensionFiles(source.files.map((file) => file.path), read);
  return { base, baseKb: files.kb, head: overlayExtensionFiles(base, drafts.map((draft) => ({ path: draft.path, source: draft.source, deleted: draftKind(draft) === 'delete' }))) };
}
