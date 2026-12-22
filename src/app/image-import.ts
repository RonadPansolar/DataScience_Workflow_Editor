import { utf8 } from '../core/bytes.ts';
import { ASSET_MAX_BYTES } from '../core/edit/types.ts';
import { EditorError } from '../core/errors.ts';
import { descFromFileName, EXT, imageSize, isAnimatedGif, MIME, sanitizeSvg, sniffImage, stripMetadata, type ImageKind } from '../core/image/image.ts';

// 이미지 넣기(데이터베이스 편집기 정책 7.3의 A-8~A-11). 브라우저의 그림 디코더와 캔버스로 바꿉니다.
// - avif·bmp·tiff·heic → WebP(A-8). 이 브라우저가 읽지 못하면 막고 PNG·JPEG로 바꿔 넣으라고 알립니다.
// - PNG·JPEG가 400KB를 넘거나 폭이 1600px을 넘으면 WebP로 바꾸고 폭을 1600px 이하로 줄입니다(A-9).
//   그림(도표·캡처)은 손실 없이, 사진은 손실 압축으로 바꿉니다. 바꾸지 않을 때도 EXIF·위치 정보 같은 메타데이터는 지웁니다.
// - WebP로 저장하지 못하는 브라우저(Safari)는 같은 축소를 거쳐 PNG(그림)나 JPEG(사진)로 저장하고 알립니다(A-8·A-9, 2026-12-20 결정).
// - 움직이는 GIF는 그대로 두되 2MB를 넘으면 막습니다(A-10). SVG는 스크립트·바깥 참조를 지웁니다(A-11).

export const MAX_WIDTH = 1600;
export const CONVERT_ABOVE_BYTES = 400 * 1024;

export interface PreparedImage {
  readonly data: Uint8Array;
  readonly kind: ImageKind;
  readonly ext: string;
  readonly type: string;
  readonly width: number | null;
  readonly height: number | null;
  /** 한 일(바꿈, 줄임, 메타데이터 지움, SVG 청소) */
  readonly notes: readonly string[];
  /** 원래 파일 이름으로 만든 설명. 못 만들면 null */
  readonly desc: string | null;
}

interface Drawable {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  close(): void;
}

async function decode(blob: Blob): Promise<Drawable> {
  try {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    // createImageBitmap이 그 형식을 모르면 <img>로 한 번 더 해 봅니다(Safari의 heic·tiff).
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function canvasOf(width: number, height: number): { context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; encode: (type: string, quality: number) => Promise<Blob | null> } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new EditorError('image.unsupported', '이 브라우저에서 그림을 그릴 수 없습니다.');
    return { context, encode: (type, quality) => canvas.convertToBlob({ type, quality }).catch(() => null) };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new EditorError('image.unsupported', '이 브라우저에서 그림을 그릴 수 없습니다.');
  return { context, encode: (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality)) };
}

/** 작은 그림의 색 수로 사진인지 가늠합니다(사진은 손실 압축). */
function looksLikePhoto(image: Drawable): boolean {
  const size = 48;
  const { context } = canvasOf(size, size);
  context.drawImage(image.source, 0, 0, size, size);
  const data = context.getImageData(0, 0, size, size).data;
  const colors = new Set<number>();
  for (let i = 0; i < data.length; i += 4) colors.add(((data[i]! >> 3) << 10) | ((data[i + 1]! >> 3) << 5) | (data[i + 2]! >> 3));
  return colors.size > 900;
}

async function toWebp(image: Drawable, photo: boolean): Promise<{ data: Uint8Array; width: number; height: number; lossless: boolean } | null> {
  const scale = Math.min(1, MAX_WIDTH / image.width);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const { context, encode } = canvasOf(width, height);
  context.drawImage(image.source, 0, 0, width, height);
  // Chrome은 품질 1을 손실 없는 WebP로 씁니다. 크면 손실 압축으로 내려갑니다.
  for (const quality of photo ? [0.85, 0.75, 0.6] : [1, 0.9, 0.8, 0.65]) {
    const blob = await encode('image/webp', quality);
    if (!blob || blob.type !== 'image/webp') return null;
    if (blob.size <= ASSET_MAX_BYTES) return { data: new Uint8Array(await blob.arrayBuffer()), width, height, lossless: quality === 1 };
  }
  return null;
}

/** WebP로 저장하지 못하는 브라우저에서 같은 축소를 거쳐 PNG나 JPEG로 저장합니다(A-8·A-9). */
async function toPngOrJpeg(image: Drawable, photo: boolean, jpegSafe: boolean): Promise<{ data: Uint8Array; kind: 'png' | 'jpeg'; width: number; height: number } | null> {
  const scale = Math.min(1, MAX_WIDTH / image.width);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const draw = (background: boolean) => {
    const target = canvasOf(width, height);
    if (background) {
      // JPEG는 투명을 담지 못하므로 흰 바탕에 그립니다.
      target.context.fillStyle = '#ffffff';
      target.context.fillRect(0, 0, width, height);
    }
    target.context.drawImage(image.source, 0, 0, width, height);
    return target.encode;
  };
  const asJpeg = async () => {
    const encode = draw(!jpegSafe);
    for (const quality of [0.85, 0.75, 0.6]) {
      const blob = await encode('image/jpeg', quality);
      if (!blob || blob.type !== 'image/jpeg') return null;
      if (blob.size <= ASSET_MAX_BYTES) return { data: new Uint8Array(await blob.arrayBuffer()), kind: 'jpeg' as const, width, height };
    }
    return null;
  };
  if (!photo) {
    const blob = await draw(false)('image/png', 1);
    if (blob && blob.type === 'image/png' && blob.size <= ASSET_MAX_BYTES) return { data: new Uint8Array(await blob.arrayBuffer()), kind: 'png', width, height };
  }
  return asJpeg();
}

function kb(bytes: number): string {
  return `${Math.round(bytes / 1024)}KB`;
}

/** 붙여 넣거나 고른 파일을 사이트에 넣을 이미지로 만듭니다. 막을 때는 EditorError를 던집니다. */
export async function prepareImage(file: Blob & { readonly name?: string }): Promise<PreparedImage> {
  const original = new Uint8Array(await file.arrayBuffer());
  const kind = sniffImage(original);
  const desc = file.name ? descFromFileName(file.name) : null;
  const notes: string[] = [];
  if (!kind) throw new EditorError('image.unsupported', '이미지가 아닌 파일은 사이트에 넣을 수 없습니다(A-13). PNG·JPEG·WebP·GIF·SVG를 넣으세요.');
  if (kind === 'svg') {
    const { svg, removed } = sanitizeSvg(new TextDecoder().decode(original));
    if (removed.length > 0) notes.push(`SVG에서 위험한 것 ${removed.length}개를 지웠습니다(A-11): ${[...new Set(removed)].slice(0, 5).join(', ')}`);
    const data = utf8(svg);
    if (data.byteLength > ASSET_MAX_BYTES) throw new EditorError('image.too-large', `SVG가 2MB를 넘습니다(${kb(data.byteLength)}).`);
    return { data, kind, ext: 'svg', type: MIME.svg, width: null, height: null, notes, desc };
  }
  if (kind === 'gif') {
    if (original.byteLength > ASSET_MAX_BYTES) throw new EditorError('image.too-large', `GIF가 2MB를 넘어 넣을 수 없습니다(${kb(original.byteLength)}, A-10). 짧게 자르거나 동영상 링크로 바꾸세요.`);
    const size = imageSize(original, 'gif');
    if (isAnimatedGif(original)) notes.push('움직이는 GIF라 그대로 둡니다(A-10).');
    return { data: original, kind, ext: 'gif', type: MIME.gif, width: size?.width ?? null, height: size?.height ?? null, notes, desc };
  }
  const siteKind = kind === 'png' || kind === 'jpeg' || kind === 'webp';
  const stripped = siteKind ? stripMetadata(original, kind) : { bytes: original, removed: 0 };
  const size = siteKind ? imageSize(stripped.bytes, kind) : null;
  const needsConvert = !siteKind || stripped.bytes.byteLength > CONVERT_ABOVE_BYTES || (size !== null && size.width > MAX_WIDTH);
  if (!needsConvert) {
    if (stripped.removed > 0) notes.push(`메타데이터 ${stripped.removed}개(EXIF·위치·글 정보)를 지웠습니다.`);
    return { data: stripped.bytes, kind, ext: EXT[kind], type: MIME[kind], width: size?.width ?? null, height: size?.height ?? null, notes, desc };
  }
  let image: Drawable;
  try {
    image = await decode(new Blob([original as Uint8Array<ArrayBuffer>], { type: MIME[kind] }));
  } catch {
    throw new EditorError('image.unsupported', `이 브라우저는 ${EXT[kind].toUpperCase()} 그림을 읽지 못합니다(A-8). PNG나 JPEG로 바꿔 넣으세요.`);
  }
  try {
    const photo = kind === 'jpeg' || looksLikePhoto(image);
    const webp = await toWebp(image, photo);
    if (webp) {
      notes.push(
        `${EXT[kind].toUpperCase()} ${kb(original.byteLength)} → WebP ${kb(webp.data.byteLength)}${webp.lossless ? '(손실 없음)' : '(손실 압축)'}${webp.width < image.width ? `, 폭 ${image.width}px → ${webp.width}px` : ''}(A-8·A-9).`,
      );
      return { data: webp.data, kind: 'webp', ext: 'webp', type: MIME.webp, width: webp.width, height: webp.height, notes, desc };
    }
    // WebP로 저장하지 못하는 브라우저(Safari): 같은 축소를 거쳐 PNG나 JPEG로 저장하고 알립니다(2026-12-20 결정).
    const shrunk = size !== null && size.width > MAX_WIDTH;
    const fallback = await toPngOrJpeg(image, photo, kind === 'jpeg' || kind === 'heic');
    // 폭을 줄일 필요가 없던 PNG·JPEG는 다시 저장한 것이 더 크면 메타데이터만 지운 원래 파일을 씁니다.
    if (siteKind && !shrunk && stripped.bytes.byteLength <= ASSET_MAX_BYTES && (!fallback || fallback.data.byteLength >= stripped.bytes.byteLength)) {
      notes.push('이 브라우저는 WebP로 저장하지 못해 원래 형식으로 둡니다(메타데이터는 지움). Chrome·Edge·Firefox에서 넣으면 WebP로 더 작아집니다.');
      return { data: stripped.bytes, kind, ext: EXT[kind], type: MIME[kind], width: size?.width ?? null, height: size?.height ?? null, notes, desc };
    }
    if (fallback) {
      notes.push(
        `이 브라우저는 WebP로 저장하지 못해 ${fallback.kind === 'png' ? 'PNG' : 'JPEG'}로 저장했습니다: ${EXT[kind].toUpperCase()} ${kb(original.byteLength)} → ${kb(fallback.data.byteLength)}${fallback.width < image.width ? `, 폭 ${image.width}px → ${fallback.width}px` : ''}(A-8·A-9). Chrome·Edge·Firefox에서 넣으면 WebP로 더 작아집니다.`,
      );
      return { data: fallback.data, kind: fallback.kind, ext: EXT[fallback.kind], type: MIME[fallback.kind], width: fallback.width, height: fallback.height, notes, desc };
    }
  } finally {
    image.close();
  }
  throw new EditorError('image.too-large', `이미지를 2MB 이하로 줄이지 못했습니다(${kb(original.byteLength)}). 그림 크기를 줄여 다시 넣으세요.`);
}

/** 미리보기용 data: 주소 */
export function dataUrl(bytes: Uint8Array, type: string): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(binary)}`;
}
