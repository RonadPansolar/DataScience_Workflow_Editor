import { describe, expect, it } from 'vitest';
import { utf8 } from '../../src/core/bytes.ts';
import { EditorError } from '../../src/core/errors.ts';
import { extractZip, readZipDirectory, readZipEntry } from '../../src/core/zip/read.ts';
import { buildZip, type RawEntry } from '../helpers/zip-builder.ts';

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    if (error instanceof EditorError) return error.code;
    throw error;
  }
}

const ok: RawEntry[] = [
  { name: 'root/' },
  { name: 'root/content/' },
  { name: 'root/content/a.md', data: utf8('# 가\n') },
  { name: 'root/content/b.json', data: utf8('{"x": 1}\n'), method: 0 },
];

describe('zip 읽기', () => {
  it('정상 zip의 목록과 설명을 읽고, 항목을 풀어 CRC를 확인합니다', () => {
    const bytes = buildZip(ok, { comment: 'f1d89ff2fe8c1372966006d1d726546fc7d3bd65' });
    const directory = readZipDirectory(bytes);
    expect(directory.comment).toBe('f1d89ff2fe8c1372966006d1d726546fc7d3bd65');
    expect(directory.entries.map((entry) => entry.name)).toEqual(ok.map((entry) => entry.name));
    const file = directory.entries.find((entry) => entry.name === 'root/content/a.md')!;
    expect(new TextDecoder().decode(readZipEntry(bytes, file))).toBe('# 가\n');
    const stored = directory.entries.find((entry) => entry.name === 'root/content/b.json')!;
    expect(new TextDecoder().decode(readZipEntry(bytes, stored))).toBe('{"x": 1}\n');
  });

  it('extractZip은 고른 파일만 풀고 폴더 항목은 뺍니다', () => {
    const { files } = extractZip(buildZip(ok), { filter: (entry) => entry.name.endsWith('.md') });
    expect([...files.keys()]).toEqual(['root/content/a.md']);
  });

  it.each([
    ['../evil.txt'],
    ['root/../../evil.txt'],
    ['/etc/passwd'],
    ['C:/Windows/evil.txt'],
    ['root\\evil.txt'],
    ['root//evil.txt'],
    ['root/./evil.txt'],
    ['root/evil\u0001.txt'],
    ['root/evil:stream.txt'],
    ['root/evil.'],
    ['root/evil '],
  ])('안전하지 않은 경로 %j는 거부합니다', (name) => {
    expect(codeOf(() => readZipDirectory(buildZip([{ name, data: utf8('x') }])))).toBe('zip.bad-path');
  });

  it('같은 이름, 대소문자만 다른 이름, 정규형만 다른 이름은 거부합니다', () => {
    expect(codeOf(() => readZipDirectory(buildZip([{ name: 'a.txt' }, { name: 'a.txt' }])))).toBe('zip.duplicate');
    expect(codeOf(() => readZipDirectory(buildZip([{ name: 'A.txt' }, { name: 'a.txt' }])))).toBe('zip.duplicate');
    const composed = '가.txt';
    const decomposed = composed.normalize('NFD');
    expect(composed).not.toBe(decomposed);
    expect(codeOf(() => readZipDirectory(buildZip([{ name: composed }, { name: decomposed }])))).toBe('zip.duplicate');
  });

  it('심볼릭 링크와 암호를 건 항목은 거부합니다', () => {
    const link = buildZip([{ name: 'root/link', data: utf8('/etc/passwd'), externalAttributes: (0o120777 << 16) >>> 0 }]);
    expect(codeOf(() => readZipDirectory(link))).toBe('zip.symlink');
    expect(codeOf(() => readZipDirectory(buildZip([{ name: 'a.txt', data: utf8('x'), flags: 0x0001 }])))).toBe('zip.encrypted');
  });

  it('모르는 압축 방식과 ZIP64, 이름 인코딩을 모르는 zip은 거부합니다', () => {
    expect(codeOf(() => readZipDirectory(buildZip([{ name: 'a.txt', data: utf8('x'), method: 12 }])))).toBe('zip.unsupported-method');
    expect(codeOf(() => readZipDirectory(buildZip([{ name: 'a.txt' }], { zip64Locator: true })))).toBe('zip.zip64');
    const latin = buildZip([{ name: 'x', nameBytes: new Uint8Array([0x61, 0xe9, 0x2e, 0x74]), flags: 0 }]);
    expect(codeOf(() => readZipDirectory(latin))).toBe('zip.bad-name');
  });

  it('풀기 전에 항목 수와 풀린 크기의 상한을 확인합니다', () => {
    const many = buildZip([{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }]);
    expect(codeOf(() => readZipDirectory(many, { maxEntries: 3, maxTotalSize: 1000 }))).toBe('zip.too-many-entries');
    const big = buildZip([{ name: 'a.txt', data: new Uint8Array(200).fill(65) }]);
    expect(codeOf(() => readZipDirectory(big, { maxEntries: 10, maxTotalSize: 100 }))).toBe('zip.too-large');
  });

  it('선언한 크기보다 크게 풀리는 압축 폭탄은 선언한 만큼만 풀고 CRC로 거부합니다', () => {
    const payload = new Uint8Array(1_000_000).fill(65);
    const bomb = buildZip([{ name: 'bomb.txt', data: payload, declaredSize: 10 }]);
    const directory = readZipDirectory(bomb);
    expect(directory.totalSize).toBe(10);
    expect(codeOf(() => readZipEntry(bomb, directory.entries[0]!))).toBe('zip.crc');
  });

  it('로컬 머리의 이름이 중앙 목록과 다르면 거부합니다', () => {
    const forged = buildZip([{ name: 'safe.txt', localName: '../evil.txt', data: utf8('x') }]);
    expect(codeOf(() => readZipDirectory(forged))).toBe('zip.corrupt');
  });

  it('바뀐 내용은 CRC로 잡습니다', () => {
    const bytes = buildZip([{ name: 'a.txt', data: utf8('hello'), crc: 12345 }]);
    const directory = readZipDirectory(bytes);
    expect(codeOf(() => readZipEntry(bytes, directory.entries[0]!))).toBe('zip.crc');
  });

  it('zip이 아니거나 잘린 파일은 거부합니다', () => {
    expect(codeOf(() => readZipDirectory(utf8('this is not a zip file at all, just some text')))).toBe('zip.not-zip');
    const bytes = buildZip(ok);
    expect(codeOf(() => readZipDirectory(bytes.subarray(0, bytes.byteLength - 10)))).toBe('zip.not-zip');
    expect(codeOf(() => readZipDirectory(new Uint8Array(0)))).toBe('zip.not-zip');
  });

  it('항목 수 기록이 실제와 다르면 거부합니다', () => {
    expect(codeOf(() => readZipDirectory(buildZip(ok, { totalOverride: 5 })))).toBe('zip.corrupt');
  });
});
