// 시험용 zip 만들기: 머리의 값(이름, 플래그, 크기, CRC, 속성)을 마음대로 정해 깨진 zip과 위험한 zip을 만듭니다.
import { deflateSync } from 'fflate';
import { concatBytes, utf8 } from '../../src/core/bytes.ts';
import { crc32 } from '../../src/core/zip/crc32.ts';

export interface RawEntry {
  /** 중앙 목록의 이름 */
  readonly name: string;
  /** 로컬 머리의 이름(기본: name) */
  readonly localName?: string;
  readonly data?: Uint8Array;
  readonly method?: number;
  readonly flags?: number;
  /** 기본 0x0314(유닉스에서 만듦) */
  readonly madeBy?: number;
  readonly externalAttributes?: number;
  /** 머리에 적을 풀린 크기(기본: 실제 크기) */
  readonly declaredSize?: number;
  readonly crc?: number;
  /** 원래 이름 바이트를 그대로 쓰고 싶을 때 */
  readonly nameBytes?: Uint8Array;
}

export interface BuildOptions {
  readonly comment?: string;
  readonly totalOverride?: number;
  readonly zip64Locator?: boolean;
}

function u16(value: number): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value, true);
  return out;
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

const DOS_TIME = 0;
const DOS_DATE = (46 << 9) | (1 << 5) | 1; // 2026-01-01

export function buildZip(entries: readonly RawEntry[], options: BuildOptions = {}): Uint8Array<ArrayBuffer> {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const isDirectory = entry.name.endsWith('/');
    const data = entry.data ?? new Uint8Array(0);
    const method = entry.method ?? (isDirectory ? 0 : 8);
    const compressed = method === 8 ? deflateSync(data) : data;
    const nameBytes = entry.nameBytes ?? utf8(entry.name);
    const localNameBytes = entry.localName !== undefined ? utf8(entry.localName) : nameBytes;
    const nonAscii = nameBytes.some((b) => b >= 0x80);
    const flags = entry.flags ?? (nonAscii ? 0x0800 : 0);
    const crc = entry.crc ?? crc32(data);
    const size = entry.declaredSize ?? data.byteLength;
    const external =
      entry.externalAttributes ?? (isDirectory ? ((0o040755 << 16) | 0x10) >>> 0 : (0o100644 << 16) >>> 0);
    const local = concatBytes([
      u32(0x04034b50),
      u16(20),
      u16(flags),
      u16(method),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(compressed.byteLength),
      u32(size),
      u16(localNameBytes.byteLength),
      u16(0),
      localNameBytes,
      compressed,
    ]);
    const central = concatBytes([
      u32(0x02014b50),
      u16(entry.madeBy ?? 0x0314),
      u16(20),
      u16(flags),
      u16(method),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(compressed.byteLength),
      u32(size),
      u16(nameBytes.byteLength),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(external),
      u32(offset),
      nameBytes,
    ]);
    locals.push(local);
    centrals.push(central);
    offset += local.byteLength;
  }
  const centralBytes = concatBytes(centrals);
  const comment = utf8(options.comment ?? '');
  const total = options.totalOverride ?? entries.length;
  const locator = options.zip64Locator ? concatBytes([u32(0x07064b50), new Uint8Array(16)]) : new Uint8Array(0);
  const eocd = concatBytes([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(total),
    u16(total),
    u32(centralBytes.byteLength),
    u32(offset),
    u16(comment.byteLength),
    comment,
  ]);
  return concatBytes([...locals, centralBytes, locator, eocd]);
}

/** GitHub의 "Download ZIP"과 같은 모양: 맨 위 폴더 하나, 폴더 항목, 설명에 커밋 SHA. */
export function buildGitHubZip(
  files: ReadonlyMap<string, Uint8Array>,
  options: { root?: string; commit?: string | null } = {},
): Uint8Array<ArrayBuffer> {
  const root = options.root ?? 'DataScience_Workflow_Library-main/';
  const dirs = new Set<string>([root]);
  for (const path of files.keys()) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(`${root}${parts.slice(0, i).join('/')}/`);
  }
  const entries: RawEntry[] = [];
  for (const dir of [...dirs].sort()) entries.push({ name: dir });
  for (const [path, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) entries.push({ name: `${root}${path}`, data });
  return buildZip(entries, { comment: options.commit === null ? '' : (options.commit ?? '') });
}
