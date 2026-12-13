export interface ZipLimits {
  /** 파일과 폴더 항목을 합친 최대 개수 */
  readonly maxEntries: number;
  /** 풀었을 때 크기의 합 상한(바이트) */
  readonly maxTotalSize: number;
}

/** 들어오는 zip의 기본 상한: 500개, 200MB(데이터베이스 편집기 정책 12.11). */
export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 500,
  maxTotalSize: 200 * 1024 * 1024,
};
