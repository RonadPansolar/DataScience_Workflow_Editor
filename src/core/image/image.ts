// 이미지 넣기의 바이트 다루기(데이터베이스 편집기 정책 7.3, A-1~A-16). 브라우저 없이 시험할 수 있는 부분입니다.
// 형식 알아보기, 크기 읽기, 움직이는 GIF 알아보기, 메타데이터(EXIF·텍스트 덩어리) 지우기, 이름 짓기, SVG 청소(A-11).

export type ImageKind = 'png' | 'jpeg' | 'gif' | 'webp' | 'svg' | 'avif' | 'heic' | 'bmp' | 'tiff';

/** 사이트가 받는 형식(A-8: 그 밖은 WebP로 바꿈) */
export const SITE_KINDS: readonly ImageKind[] = ['png', 'jpeg', 'gif', 'webp', 'svg'];

export const EXT: Record<ImageKind, string> = { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', svg: 'svg', avif: 'avif', heic: 'heic', bmp: 'bmp', tiff: 'tiff' };
export const MIME: Record<ImageKind, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  heic: 'image/heic',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
};

function ascii(bytes: Uint8Array, from: number, length: number): string {
  let text = '';
  for (let i = from; i < from + length && i < bytes.length; i++) text += String.fromCharCode(bytes[i]!);
  return text;
}

/** 앞쪽 바이트로 형식을 알아봅니다. 모르면 null */
export function sniffImage(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG') return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (ascii(bytes, 0, 4) === 'GIF8') return 'gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (ascii(bytes, 0, 2) === 'BM') return 'bmp';
  if ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0) || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 0x2a)) return 'tiff';
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (/^avi[fs]$/.test(brand)) return 'avif';
    if (/^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(brand)) return 'heic';
  }
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 1024))).replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'svg';
  return null;
}

/** 그림의 폭과 높이(PNG, JPEG, GIF, WebP). 읽지 못하면 null */
export function imageSize(bytes: Uint8Array, kind: ImageKind): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (kind === 'png') return { width: view.getUint32(16), height: view.getUint32(20) };
    if (kind === 'gif') return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    if (kind === 'webp') {
      const chunk = ascii(bytes, 12, 4);
      if (chunk === 'VP8X') return { width: 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)), height: 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)) };
      if (chunk === 'VP8L') {
        const b = view.getUint32(21, true);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
      return null;
    }
    if (kind === 'jpeg') {
      let at = 2;
      while (at + 9 < bytes.length) {
        if (bytes[at] !== 0xff) return null;
        const marker = bytes[at + 1]!;
        if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
          at += 2;
          continue;
        }
        const length = view.getUint16(at + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
        at += 2 + length;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** 그림이 여러 장인 GIF인지(그림 서술자 0x2C가 둘 이상) */
export function isAnimatedGif(bytes: Uint8Array): boolean {
  if (sniffImage(bytes) !== 'gif') return false;
  let at = 13;
  const flags = bytes[10]!;
  if (flags & 0x80) at += 3 * (1 << ((flags & 0x07) + 1));
  let frames = 0;
  while (at < bytes.length) {
    const block = bytes[at]!;
    if (block === 0x3b) break;
    if (block === 0x21) {
      at += 2;
      while (at < bytes.length && bytes[at]! !== 0) at += bytes[at]! + 1;
      at += 1;
      continue;
    }
    if (block !== 0x2c) return frames > 1;
    frames++;
    if (frames > 1) return true;
    const local = bytes[at + 9]!;
    at += 10;
    if (local & 0x80) at += 3 * (1 << ((local & 0x07) + 1));
    at += 1;
    while (at < bytes.length && bytes[at]! !== 0) at += bytes[at]! + 1;
    at += 1;
  }
  return frames > 1;
}

const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

/**
 * 메타데이터를 지웁니다: JPEG의 APP1~APP15(EXIF·XMP·위치 등)와 주석, PNG의 글·시각·EXIF 덩어리.
 * JFIF(APP0)와 색 정보(APP2 ICC, APP14 Adobe)는 남깁니다. 다시 압축하지 않아 화질이 그대로입니다.
 */
export function stripMetadata(bytes: Uint8Array, kind: ImageKind): { bytes: Uint8Array; removed: number } {
  if (kind === 'png') {
    const out: Uint8Array[] = [bytes.subarray(0, 8)];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 8;
    let removed = 0;
    while (at + 12 <= bytes.length) {
      const length = view.getUint32(at);
      const type = ascii(bytes, at + 4, 4);
      const end = at + 12 + length;
      if (end > bytes.length) return { bytes, removed: 0 };
      if (PNG_DROP.has(type)) removed++;
      else out.push(bytes.subarray(at, end));
      at = end;
      if (type === 'IEND') break;
    }
    if (removed === 0) return { bytes, removed };
    const total = out.reduce((sum, part) => sum + part.length, 0);
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const part of out) {
      joined.set(part, offset);
      offset += part.length;
    }
    return { bytes: joined, removed };
  }
  if (kind === 'jpeg') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out: Uint8Array[] = [bytes.subarray(0, 2)];
    let at = 2;
    let removed = 0;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) return { bytes, removed: 0 };
      const marker = bytes[at + 1]!;
      if (marker === 0xda) {
        // 스캔 시작부터 끝까지는 그대로
        out.push(bytes.subarray(at));
        break;
      }
      const length = view.getUint16(at + 2);
      const end = at + 2 + length;
      if (end > bytes.length) return { bytes, removed: 0 };
      const drop = (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee) || marker === 0xfe;
      if (drop) removed++;
      else out.push(bytes.subarray(at, end));
      at = end;
    }
    if (removed === 0) return { bytes, removed };
    const total = out.reduce((sum, part) => sum + part.length, 0);
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const part of out) {
      joined.set(part, offset);
      offset += part.length;
    }
    return { bytes: joined, removed };
  }
  return { bytes, removed: 0 };
}

/** 파일 이름에서 설명(영문 소문자·숫자·하이픈)을 만듭니다. 못 만들면 null(A-1) */
export function descFromFileName(name: string): string | null {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, '').normalize('NFKD');
  const desc = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  // 휴대폰·화면 캡처의 기본 이름은 설명이 되지 못합니다.
  if (!desc || /^(image|img|screenshot|screen-shot|capture|photo|dsc|pxl|kakaotalk)(-\d+)*$/.test(desc) || /^\d[\d-]*$/.test(desc)) return null;
  return desc;
}

export const DESC_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** <id>--<설명>.<확장자>(정책 7.3) */
export function assetName(pageId: string, desc: string, ext: string): string {
  return `${pageId}--${desc}.${ext}`;
}

/** 이름이 겹치지 않는 설명: 주어진 설명, 없으면 image-1부터 */
export function uniqueDesc(pageId: string, desc: string | null, ext: string, taken: (name: string) => boolean): string {
  if (desc && !taken(assetName(pageId, desc, ext))) return desc;
  const base = desc ?? 'image';
  for (let n = 1; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken(assetName(pageId, candidate, ext))) return candidate;
  }
}

/** 이미지가 들어갈 저장소 경로: <페이지 폴더>/_assets/<id>/<이름> */
export function assetPath(pagePath: string, pageId: string, name: string): string {
  return `${pagePath.slice(0, pagePath.lastIndexOf('/'))}/_assets/${pageId}/${name}`;
}

// ---------- SVG(A-11) ----------

const SVG_DROP_ELEMENTS = new Set(['script', 'foreignobject', 'iframe', 'embed', 'object', 'audio', 'video', 'handler', 'listener']);
const SAFE_DATA = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i;

function cleanCss(css: string, removed: string[]): string {
  let text = css.replace(/@import[^;]*;?/gi, () => {
    removed.push('@import');
    return '';
  });
  text = text.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (all, _quote: string, url: string) => {
    if (url.startsWith('#') || SAFE_DATA.test(url)) return all;
    removed.push(`url(${url.slice(0, 40)})`);
    return 'none';
  });
  return text.replace(/expression\s*\(/gi, () => {
    removed.push('expression()');
    return '(';
  });
}

/**
 * SVG를 청소합니다(A-11): 스크립트·바깥 문서 요소, on… 이벤트 속성, 바깥 주소를 가리키는 href와 url(),
 * DOCTYPE·엔티티, 주석·처리 명령을 지웁니다. 지운 것의 목록을 함께 돌려줍니다.
 */
export function sanitizeSvg(text: string): { svg: string; removed: string[] } {
  const removed: string[] = [];
  let source = text.replace(/^\uFEFF/, '');
  source = source.replace(/<!DOCTYPE[^[>]*(\[[\s\S]*?\])?\s*>/gi, () => {
    removed.push('DOCTYPE');
    return '';
  });
  source = source.replace(/<\?(?!xml\s)[\s\S]*?\?>/gi, () => {
    removed.push('처리 명령');
    return '';
  });
  source = source.replace(/<!--[\s\S]*?-->/g, '');
  const out: string[] = [];
  let dropDepth = 0;
  let dropName = '';
  let inStyle = false;
  const pattern = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)|(<)/g;
  for (const match of source.matchAll(pattern)) {
    const [, cdata, closing, rawName, attrs, selfClose, textPart, stray] = match;
    if (dropDepth > 0) {
      if (rawName && rawName.toLowerCase() === dropName) {
        if (closing) dropDepth--;
        else if (!selfClose) dropDepth++;
      }
      continue;
    }
    if (cdata !== undefined) {
      out.push(inStyle ? `<![CDATA[${cleanCss(cdata, removed)}]]>` : `<![CDATA[${cdata}]]>`);
      continue;
    }
    if (textPart !== undefined) {
      out.push(inStyle ? cleanCss(textPart, removed) : textPart);
      continue;
    }
    if (stray !== undefined) {
      out.push('&lt;');
      continue;
    }
    const name = rawName!;
    const lower = name.toLowerCase().replace(/^svg:/, '');
    if (SVG_DROP_ELEMENTS.has(lower)) {
      removed.push(`<${name}>`);
      if (!closing && !selfClose) {
        dropDepth = 1;
        dropName = name.toLowerCase();
      }
      continue;
    }
    if (closing) {
      if (lower === 'style') inStyle = false;
      out.push(`</${name}>`);
      continue;
    }
    const kept: string[] = [];
    for (const attr of (attrs ?? '').matchAll(/([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g)) {
      const attrName = attr[1]!;
      const rawValue = attr[2] ?? '';
      const value = rawValue.replace(/^["']|["']$/g, '');
      const lowerName = attrName.toLowerCase();
      if (lowerName.startsWith('on')) {
        removed.push(attrName);
        continue;
      }
      if (lowerName === 'href' || lowerName === 'xlink:href' || lowerName === 'src') {
        if (!(value.startsWith('#') || SAFE_DATA.test(value))) {
          removed.push(`${attrName}=${value.slice(0, 40)}`);
          continue;
        }
      }
      if (/^(javascript|vbscript|data):/i.test(value.trim()) && !SAFE_DATA.test(value)) {
        removed.push(`${attrName}=${value.slice(0, 20)}`);
        continue;
      }
      if (lowerName === 'style') {
        kept.push(`${attrName}="${cleanCss(value, removed).replace(/"/g, '&quot;')}"`);
        continue;
      }
      kept.push(rawValue ? `${attrName}=${rawValue.startsWith('"') || rawValue.startsWith("'") ? rawValue : `"${rawValue}"`}` : attrName);
    }
    if (lower === 'style' && !selfClose) inStyle = true;
    out.push(`<${name}${kept.length ? ` ${kept.join(' ')}` : ''}${selfClose ? ' /' : ''}>`);
  }
  return { svg: out.join(''), removed };
}
