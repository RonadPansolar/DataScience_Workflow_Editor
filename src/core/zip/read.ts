import { inflateSync } from 'fflate';
import { bytesEqual, decodeUtf8 } from '../bytes.ts';
import { EditorError, type EditorErrorCode } from '../errors.ts';
import { crc32 } from './crc32.ts';
import { DEFAULT_ZIP_LIMITS, type ZipLimits } from './limits.ts';
import { collisionKey, zipPathProblem } from './paths.ts';

// 들어오는 zip을 믿지 않고 읽는 층입니다(데이터베이스 편집기 정책 12.11).
// 압축을 풀기 전에 중앙 목록 전체를 읽어 개수·크기·이름·링크·암호화·겹침을 검사하고,
// 풀 때는 선언한 크기만큼만 풀고 CRC로 확인합니다.

const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const EOCD_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;

const FLAG_ENCRYPTED = 0x0001;
const FLAG_STRONG_ENCRYPTION = 0x0040;
const FLAG_UTF8 = 0x0800;

export interface ZipEntry {
  readonly name: string;
  readonly isDirectory: boolean;
  readonly method: 0 | 8;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localHeaderOffset: number;
  readonly dataOffset: number;
}

export interface ZipDirectory {
  readonly entries: readonly ZipEntry[];
  /** zip 전체의 설명. GitHub가 만든 저장소 zip에는 커밋 SHA가 들어 있습니다. */
  readonly comment: string;
  readonly totalSize: number;
}

function fail(code: EditorErrorCode, message: string, details: readonly string[] = []): EditorError {
  return new EditorError(code, message, { details });
}

function corrupt(detail: string): EditorError {
  return fail('zip.corrupt', 'zip 파일이 깨졌거나 표준 모양이 아닙니다.', [detail]);
}

function formatMB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function decodeName(bytes: Uint8Array, flags: number): string {
  const ascii = bytes.every((b) => b < 0x80);
  if (!ascii && (flags & FLAG_UTF8) === 0) {
    throw fail('zip.bad-name', 'zip 안 파일 이름의 글자 인코딩을 알 수 없습니다. UTF-8로 만든 zip을 쓰세요.');
  }
  try {
    return decodeUtf8(bytes, true);
  } catch {
    throw fail('zip.bad-name', 'zip 안 파일 이름이 올바른 UTF-8이 아닙니다.');
  }
}

/** 압축을 풀지 않고 zip의 중앙 목록을 읽어 검사합니다. 문제가 하나라도 있으면 오류를 냅니다. */
export function readZipDirectory(input: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): ZipDirectory {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const length = input.byteLength;
  if (length < EOCD_SIZE) throw fail('zip.not-zip', 'zip 파일이 아닙니다.');

  // 끝 표시(EOCD)를 뒤에서부터 찾습니다. 설명 길이가 파일 끝과 정확히 맞아야 합니다.
  let eocd = -1;
  const stop = Math.max(0, length - EOCD_SIZE - MAX_COMMENT);
  for (let p = length - EOCD_SIZE; p >= stop; p--) {
    if (view.getUint32(p, true) === SIG_EOCD && p + EOCD_SIZE + view.getUint16(p + 20, true) === length) {
      eocd = p;
      break;
    }
  }
  if (eocd < 0) throw fail('zip.not-zip', 'zip 파일이 아닙니다(끝 표시를 찾지 못했습니다).');

  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const entriesOnDisk = view.getUint16(eocd + 8, true);
  const total = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  const commentLength = view.getUint16(eocd + 20, true);

  if (eocd >= 20 && view.getUint32(eocd - 20, true) === SIG_ZIP64_LOCATOR) {
    throw fail('zip.zip64', '4GB용 확장(ZIP64) zip은 받지 않습니다.');
  }
  if (total === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw fail('zip.zip64', '4GB용 확장(ZIP64) zip은 받지 않습니다.');
  }
  if (disk !== 0 || centralDisk !== 0 || entriesOnDisk !== total) {
    throw fail('zip.multi-disk', '여러 조각으로 나눈 zip은 받지 않습니다.');
  }
  if (total > limits.maxEntries) {
    throw fail('zip.too-many-entries', `zip 안의 항목이 ${total}개라 받을 수 있는 수(${limits.maxEntries}개)를 넘습니다.`);
  }
  const centralEnd = centralOffset + centralSize;
  if (centralEnd > eocd) throw corrupt('중앙 목록이 끝 표시를 넘습니다.');

  const comment = decodeUtf8(input.subarray(eocd + EOCD_SIZE, eocd + EOCD_SIZE + commentLength), false);

  const entries: ZipEntry[] = [];
  const seen = new Map<string, string>();
  let totalSize = 0;
  let p = centralOffset;
  for (let i = 0; i < total; i++) {
    if (p + CENTRAL_SIZE > centralEnd || view.getUint32(p, true) !== SIG_CENTRAL) {
      throw corrupt(`중앙 목록의 ${i + 1}번째 항목을 읽지 못했습니다.`);
    }
    const madeBy = view.getUint16(p + 4, true);
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const entryCommentLength = view.getUint16(p + 32, true);
    const diskStart = view.getUint16(p + 34, true);
    const externalAttributes = view.getUint32(p + 38, true);
    const localHeaderOffset = view.getUint32(p + 42, true);
    const next = p + CENTRAL_SIZE + nameLength + extraLength + entryCommentLength;
    if (next > centralEnd) throw corrupt(`중앙 목록의 ${i + 1}번째 항목이 목록 밖으로 나갑니다.`);

    const nameBytes = input.subarray(p + CENTRAL_SIZE, p + CENTRAL_SIZE + nameLength);
    const name = decodeName(nameBytes, flags);

    if ((flags & FLAG_ENCRYPTED) !== 0 || (flags & FLAG_STRONG_ENCRYPTION) !== 0) {
      throw fail('zip.encrypted', '암호를 건 zip은 받지 않습니다.', [name]);
    }
    if (method !== 0 && method !== 8) {
      throw fail('zip.unsupported-method', '이 편집기가 풀 수 없는 압축 방식입니다(저장·Deflate만 받음).', [`${name}: 방식 ${method}`]);
    }
    if (compressedSize === 0xffffffff || size === 0xffffffff || localHeaderOffset === 0xffffffff || diskStart === 0xffff) {
      throw fail('zip.zip64', '4GB용 확장(ZIP64) zip은 받지 않습니다.', [name]);
    }
    if (diskStart !== 0) throw fail('zip.multi-disk', '여러 조각으로 나눈 zip은 받지 않습니다.', [name]);
    // 유닉스에서 만든 항목의 파일 종류가 심볼릭 링크이면 거부합니다.
    if (madeBy >>> 8 === 3 && ((externalAttributes >>> 16) & 0o170000) === 0o120000) {
      throw fail('zip.symlink', 'zip 안에 링크(심볼릭 링크)가 들어 있어 받지 않습니다.', [name]);
    }
    const problem = zipPathProblem(name);
    if (problem) throw fail('zip.bad-path', `zip 안에 안전하지 않은 경로가 있어 받지 않습니다: ${problem}.`, [name]);

    const key = collisionKey(name);
    const previous = seen.get(key);
    if (previous !== undefined) {
      throw fail('zip.duplicate', 'zip 안에 같은 이름(대소문자만 다른 이름 포함)이 두 번 있어 받지 않습니다.', [previous, name]);
    }
    seen.set(key, name);

    const isDirectory = name.endsWith('/');
    if (isDirectory && size !== 0) throw corrupt(`폴더 항목에 내용이 있습니다: ${name}`);
    if (method === 0 && compressedSize !== size) throw corrupt(`압축하지 않은 항목의 크기가 맞지 않습니다: ${name}`);

    totalSize += size;
    if (totalSize > limits.maxTotalSize) {
      throw fail(
        'zip.too-large',
        `zip을 풀면 ${formatMB(limits.maxTotalSize)}를 넘어 받지 않습니다(압축 폭탄 방지).`,
        [`풀었을 때 크기가 ${name}까지 ${formatMB(totalSize)}`],
      );
    }

    // 로컬 머리가 중앙 목록과 같은 이름·방식을 말하는지 봅니다(두 목록이 다른 zip을 막음).
    if (localHeaderOffset + LOCAL_SIZE > centralOffset || view.getUint32(localHeaderOffset, true) !== SIG_LOCAL) {
      throw corrupt(`로컬 머리를 찾지 못했습니다: ${name}`);
    }
    const localFlags = view.getUint16(localHeaderOffset + 6, true);
    const localMethod = view.getUint16(localHeaderOffset + 8, true);
    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    if (localMethod !== method || (localFlags & FLAG_ENCRYPTED) !== 0) {
      throw corrupt(`로컬 머리와 중앙 목록의 압축 정보가 다릅니다: ${name}`);
    }
    const localName = input.subarray(localHeaderOffset + LOCAL_SIZE, localHeaderOffset + LOCAL_SIZE + localNameLength);
    if (!bytesEqual(localName, nameBytes)) throw corrupt(`로컬 머리의 이름이 중앙 목록과 다릅니다: ${name}`);
    const dataOffset = localHeaderOffset + LOCAL_SIZE + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > centralOffset) throw corrupt(`압축 자료가 중앙 목록을 넘습니다: ${name}`);

    entries.push({
      name,
      isDirectory,
      method: method === 0 ? 0 : 8,
      crc32: crc,
      compressedSize,
      size,
      localHeaderOffset,
      dataOffset,
    });
    p = next;
  }
  if (p !== centralEnd) throw corrupt('중앙 목록 뒤에 알 수 없는 자료가 있습니다.');

  // 여러 항목이 같은 압축 자료를 가리키면(겹침형 압축 폭탄) 거부합니다.
  const ordered = [...entries].sort((a, b) => a.localHeaderOffset - b.localHeaderOffset);
  for (let i = 1; i < ordered.length; i++) {
    const before = ordered[i - 1]!;
    const current = ordered[i]!;
    if (before.dataOffset + before.compressedSize > current.localHeaderOffset) {
      throw corrupt(`항목의 압축 자료가 서로 겹칩니다: ${before.name}, ${current.name}`);
    }
  }

  return { entries, comment, totalSize };
}

/** 검사한 항목 하나를 풉니다. 선언한 크기만큼만 풀고 크기와 CRC가 맞아야 돌려줍니다. */
export function readZipEntry(input: Uint8Array, entry: ZipEntry): Uint8Array<ArrayBuffer> {
  if (entry.isDirectory) return new Uint8Array(0);
  const raw = input.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  let data: Uint8Array<ArrayBuffer>;
  if (entry.method === 0) {
    data = raw.slice();
  } else {
    try {
      data = inflateSync(raw, { out: new Uint8Array(entry.size) });
    } catch (cause) {
      throw new EditorError('zip.corrupt', 'zip 안 파일의 압축을 풀지 못했습니다.', { cause, details: [entry.name] });
    }
  }
  if (data.byteLength !== entry.size) throw corrupt(`풀어 낸 크기가 선언한 크기와 다릅니다: ${entry.name}`);
  if (crc32(data) !== entry.crc32) {
    throw fail('zip.crc', 'zip 안 파일의 검사 값(CRC)이 맞지 않습니다. 파일이 손상되었거나 바뀌었습니다.', [entry.name]);
  }
  return data;
}

export interface ExtractedZip {
  readonly directory: ZipDirectory;
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
}

/** 목록을 검사한 뒤 filter가 고른 파일만 풉니다(폴더 항목은 빼고). */
export function extractZip(
  input: Uint8Array,
  options: { limits?: ZipLimits; filter?: (entry: ZipEntry) => boolean } = {},
): ExtractedZip {
  const directory = readZipDirectory(input, options.limits ?? DEFAULT_ZIP_LIMITS);
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const entry of directory.entries) {
    if (entry.isDirectory) continue;
    if (options.filter && !options.filter(entry)) continue;
    files.set(entry.name, readZipEntry(input, entry));
  }
  return { directory, files };
}
