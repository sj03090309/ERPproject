/**
 * 브라우저·Node 공통 바이트 유틸(base64, SHA-256).
 *
 * 설계 전제: 평문과 복호화 키는 브라우저를 벗어나지 않는다. 실제 암호화(AES-GCM, PBKDF2)는
 * lib/local/vault.ts 가 하고, 여기에는 그 모듈들이 같이 쓰는 작은 도구만 둔다.
 * 예전에 있던 키 생성·RSA 봉인 함수는 쓰는 곳이 없고 설정이 약해(추출 가능한 키 등) 지웠다.
 */

const BASE64_CHUNK_SIZE = 0x8000;

/** 암·복호화 실패를 도메인 오류(CRYPTO_FAILED)로 환원하기 위한 예외 */
export class CryptoError extends Error {
  readonly code = 'CRYPTO_FAILED' as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CryptoError';
  }
}

function subtle(): SubtleCrypto {
  const webCrypto = globalThis.crypto;
  if (!webCrypto?.subtle) {
    throw new CryptoError('이 환경에서는 Web Crypto API 를 사용할 수 없습니다.');
  }
  return webCrypto.subtle;
}

// base64 (브라우저·Node 공통: btoa/atob 는 Node 16+ 에도 존재한다) ------------
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + BASE64_CHUNK_SIZE));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch (cause) {
    throw new CryptoError('base64 디코딩에 실패했습니다.', { cause });
  }
}

// 해싱 ------------------------------------------------------------------------
/** 평문의 SHA-256 을 소문자 16진수 64자로 반환한다 (DB 제약과 동일한 형식) */
export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buffer = data instanceof Uint8Array ? toArrayBuffer(data) : data;
  const digest = await subtle().digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}
