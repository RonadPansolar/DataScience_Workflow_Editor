import { concatBytes, toArrayBufferView, toHex, utf8 } from './bytes.ts';

/** 파일 바이트의 SHA-256(16진수 64자). 정책의 출력 해시와 같은 계산입니다. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', toArrayBufferView(bytes));
  return toHex(new Uint8Array(digest));
}

export async function sha256OfText(text: string): Promise<string> {
  return sha256Hex(utf8(text));
}

/**
 * Git이 파일 내용을 가리키는 blob SHA-1(16진수 40자)입니다.
 * GitHub 트리 API가 돌려주는 값과 같아서, 받은 파일이 저장소와 같은지 대조할 수 있습니다.
 */
export async function gitBlobSha1Hex(bytes: Uint8Array): Promise<string> {
  const header = utf8(`blob ${bytes.byteLength}\0`);
  const digest = await crypto.subtle.digest('SHA-1', concatBytes([header, bytes]));
  return toHex(new Uint8Array(digest));
}
