import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, utf8 } from '../../src/core/bytes.ts';
import { mapLimit } from '../../src/core/concurrency.ts';
import { gitBlobSha1Hex, sha256Hex } from '../../src/core/hash.ts';
import { ulid, ULID_PATTERN } from '../../src/core/ulid.ts';
import { compareVersions } from '../../src/core/version.ts';
import { buildCsp, CSP_DIRECTIVES, cspPlugin } from '../../vite/csp.ts';

describe('해시', () => {
  it('SHA-256과 Git blob SHA-1이 표준 값과 같습니다', async () => {
    expect(await sha256Hex(utf8('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await gitBlobSha1Hex(utf8('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    expect(await gitBlobSha1Hex(new Uint8Array(0))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  });
});

describe('base64', () => {
  it('바이트를 base64로 바꿨다가 되돌립니다', () => {
    const bytes = new Uint8Array(70_000).map((_, i) => i % 256);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    expect(() => base64ToBytes('not base64!')).toThrow();
  });
});

describe('ULID', () => {
  it('26자 Crockford Base32이고 시각 순서로 정렬됩니다', () => {
    const a = ulid(1_000);
    const b = ulid(2_000);
    expect(a).toMatch(ULID_PATTERN);
    expect(a < b).toBe(true);
  });
});

describe('판 비교', () => {
  it('MAJOR.MINOR.PATCH를 숫자로 비교합니다', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('0.1.0', '1.0.0')).toBeLessThan(0);
  });
});

describe('동시 처리', () => {
  it('순서를 지키고, 동시에 limit개까지만 돌리며, 실패하면 첫 오류를 던집니다', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return n * 10;
    });
    expect(result).toEqual([10, 20, 30, 40, 50, 60]);
    expect(peak).toBe(2);
    const started: number[] = [];
    await expect(
      mapLimit([1, 2, 3, 4], 1, async (n) => {
        started.push(n);
        if (n === 2) throw new Error('둘째 실패');
        return n;
      }),
    ).rejects.toThrow('둘째 실패');
    expect(started).toEqual([1, 2]);
  });
});

describe('CSP', () => {
  it('자기 주소와 GitHub API·raw 주소에만 연결하고 인라인 스크립트를 막습니다', () => {
    const csp = buildCsp();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("connect-src 'self' https://api.github.com https://raw.githubusercontent.com");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(CSP_DIRECTIVES['object-src']).toEqual(["'none'"]);
  });

  it('빌드한 index.html의 charset 바로 뒤에 CSP meta를 넣습니다', () => {
    const plugin = cspPlugin();
    const transform = plugin.transformIndexHtml as { handler: (html: string) => string };
    const html = transform.handler('<html><head><meta charset="UTF-8" />\n<title>x</title></head></html>');
    expect(html.indexOf('<meta charset="UTF-8" />')).toBeLessThan(html.indexOf('Content-Security-Policy'));
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<title>'));
  });
});
