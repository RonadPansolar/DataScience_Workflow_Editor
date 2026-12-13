import { describe, expect, it } from 'vitest';
import { bytesEqual, utf8 } from '../../src/core/bytes.ts';
import { EditorError } from '../../src/core/errors.ts';
import { extractZip } from '../../src/core/zip/read.ts';
import { writeZip } from '../../src/core/zip/write.ts';

describe('zip 쓰기', () => {
  it('쓴 zip을 검사 층으로 다시 읽으면 같은 파일이 나옵니다', () => {
    const files = [
      { path: 'stores/sources.json', data: utf8('[]\n') },
      { path: 'archive.json', data: utf8('{"kind":"x"}\n') },
      { path: 'stores/blobs.json', data: new Uint8Array(5000).fill(7) },
    ];
    const { files: read } = extractZip(writeZip(files));
    expect([...read.keys()]).toEqual(['archive.json', 'stores/blobs.json', 'stores/sources.json']);
    for (const file of files) expect(bytesEqual(read.get(file.path)!, file.data)).toBe(true);
  });

  it('넣는 순서와 상관없이 같은 파일 목록이면 같은 바이트가 나옵니다', () => {
    const a = writeZip([
      { path: 'b.txt', data: utf8('b') },
      { path: 'a.txt', data: utf8('a') },
    ]);
    const b = writeZip([
      { path: 'a.txt', data: utf8('a') },
      { path: 'b.txt', data: utf8('b') },
    ]);
    expect(bytesEqual(a, b)).toBe(true);
  });

  it('한글 이름도 UTF-8로 적어 다시 읽힙니다', () => {
    const { files } = extractZip(writeZip([{ path: 'content/한글-이름.md', data: utf8('가') }]));
    expect([...files.keys()]).toEqual(['content/한글-이름.md']);
  });

  it('안전하지 않은 경로와 같은 경로 두 번은 쓰지 않습니다', () => {
    expect(() => writeZip([{ path: '../a.txt', data: utf8('x') }])).toThrow(EditorError);
    expect(() => writeZip([{ path: 'dir/', data: utf8('') }])).toThrow(EditorError);
    expect(() =>
      writeZip([
        { path: 'A.txt', data: utf8('x') },
        { path: 'a.txt', data: utf8('y') },
      ]),
    ).toThrow(EditorError);
  });
});
