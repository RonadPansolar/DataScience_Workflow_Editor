import { deflateSync } from 'node:zlib';

// 시험용 PNG: 단색이나 무늬를 그린 RGB 그림을 만듭니다(이미지 넣기 시험, 정책 7.3).

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const body = Buffer.concat([head.subarray(4), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head.subarray(0, 4), body, crc]);
}

/** width×height PNG. noise가 참이면 무늬를 넣어 압축이 덜 되게 합니다. text가 있으면 tEXt 덩어리(메타데이터)를 넣습니다. */
export function pngBytes(width: number, height: number, options: { noise?: boolean; text?: string } = {}): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 비트 깊이
  ihdr[9] = 2; // RGB
  const rows = Buffer.alloc((width * 3 + 1) * height);
  let seed = 7;
  for (let y = 0; y < height; y++) {
    const at = y * (width * 3 + 1);
    rows[at] = 0;
    for (let x = 0; x < width; x++) {
      const p = at + 1 + x * 3;
      if (options.noise) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        rows[p] = seed & 0xff;
        rows[p + 1] = (seed >> 8) & 0xff;
        rows[p + 2] = (seed >> 16) & 0xff;
      } else {
        rows[p] = (x * 255) / Math.max(1, width - 1);
        rows[p + 1] = 120;
        rows[p + 2] = (y * 255) / Math.max(1, height - 1);
      }
    }
  }
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (options.text) parts.push(chunk('tEXt', Buffer.from(`Comment\u0000${options.text}`, 'latin1')));
  parts.push(chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array(0)));
  return Buffer.concat(parts);
}
