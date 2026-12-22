/** 화면에 그대로 보여 줄 수 있는 오류입니다. 메시지는 원인과 다음 행동을 합니다체로 씁니다(로드맵 편집기 정책안 13.5). */
export type EditorErrorCode =
  | 'zip.not-zip'
  | 'zip.multi-disk'
  | 'zip.zip64'
  | 'zip.too-many-entries'
  | 'zip.too-large'
  | 'zip.bad-path'
  | 'zip.bad-name'
  | 'zip.duplicate'
  | 'zip.symlink'
  | 'zip.encrypted'
  | 'zip.unsupported-method'
  | 'zip.corrupt'
  | 'zip.crc'
  | 'source.not-repo-zip'
  | 'source.offline'
  | 'source.network'
  | 'source.rate-limit'
  | 'source.not-found'
  | 'source.http'
  | 'source.truncated'
  | 'source.hash-mismatch'
  | 'source.empty'
  | 'source.bad-response'
  | 'source.aborted'
  | 'archive.not-archive'
  | 'archive.invalid'
  | 'archive.newer-editor'
  | 'archive.integrity'
  | 'bundle.not-bundle'
  | 'bundle.invalid'
  | 'bundle.newer-editor'
  | 'bundle.integrity'
  | 'edit.locked'
  | 'edit.closed'
  | 'edit.blocked'
  | 'edit.no-changes'
  | 'report.invalid'
  | 'image.unsupported'
  | 'image.too-large'
  | 'page.invalid'
  | 'store.unavailable'
  | 'store.quota'
  | 'store.missing';

export interface EditorErrorOptions {
  readonly cause?: unknown;
  readonly details?: readonly string[];
}

export class EditorError extends Error {
  readonly code: EditorErrorCode;
  readonly details: readonly string[];

  constructor(code: EditorErrorCode, message: string, options: EditorErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'EditorError';
    this.code = code;
    this.details = options.details ?? [];
  }
}

export function isEditorError(value: unknown): value is EditorError {
  return value instanceof EditorError;
}

/** 어떤 오류든 화면에 보일 제목과 자세한 줄로 바꿉니다. */
export function describeError(error: unknown): { title: string; details: readonly string[]; code: string | null } {
  if (isEditorError(error)) return { title: error.message, details: error.details, code: error.code };
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return {
      title: '브라우저 저장 공간이 모자랍니다. 작업 보관 파일을 내보낸 뒤 오래된 원본 묶음을 지우세요.',
      details: [],
      code: 'store.quota',
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { title: '예상하지 못한 오류가 났습니다. 다시 시도하고, 같은 일이 되풀이되면 알려 주세요.', details: [message], code: null };
}
