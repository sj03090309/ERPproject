/**
 * 클라이언트 측 암호화 유틸 (Web Crypto API).
 *
 * 설계 전제: 평문과 복호화 키는 브라우저를 벗어나지 않는다.
 * 서버로 나가는 것은 두 가지뿐이다.
 *   1) AES-GCM 으로 암호화된 블롭  → Supabase Storage (evidence 버킷)
 *   2) 평문의 SHA-256 해시         → data_hashes.hash_value
 *
 * 해시는 평문 기준이다. 열람 승인 시 서버가 복호화된 원본을 재해싱하여
 * 등록된 값과 대조하기 때문이다(verify_data_hash).
 *
 * 암호문 와이어 포맷: [IV 12바이트][AES-GCM 암호문]
 */

const AES_ALGORITHM = 'AES-GCM';
const AES_KEY_LENGTH = 256;
const IV_BYTE_LENGTH = 12;
const SALT_BYTE_LENGTH = 16;
const PBKDF2_ITERATIONS = 600_000;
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

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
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

// 키 관리 ---------------------------------------------------------------------
/** 기업이 보관할 새 AES-256-GCM 키 생성 */
export async function generateEncryptionKey(): Promise<CryptoKey> {
  return subtle().generateKey({ name: AES_ALGORITHM, length: AES_KEY_LENGTH }, true, [
    'encrypt',
    'decrypt',
  ]);
}

/** 키를 기업이 직접 보관(다운로드/외부 KMS)하기 위해 내보낸다. 서버로 보내면 안 된다. */
export async function exportKeyBase64(key: CryptoKey): Promise<string> {
  const raw = await subtle().exportKey('raw', key);
  return bytesToBase64(new Uint8Array(raw));
}

export async function importKeyBase64(keyBase64: string): Promise<CryptoKey> {
  const raw = base64ToBytes(keyBase64);
  if (raw.byteLength !== AES_KEY_LENGTH / 8) {
    throw new CryptoError('키 길이가 올바르지 않습니다 (AES-256 이어야 합니다).');
  }
  try {
    return await subtle().importKey('raw', toArrayBuffer(raw), AES_ALGORITHM, true, [
      'encrypt',
      'decrypt',
    ]);
  } catch (cause) {
    throw new CryptoError('키를 불러오지 못했습니다.', { cause });
  }
}

export interface DerivedKey {
  key: CryptoKey;
  saltBase64: string;
}

/**
 * 암구문에서 키를 유도한다 (PBKDF2-SHA256).
 * salt 는 기업 측에 보관하면 되고, 플랫폼이 알아도 키를 복원할 수 없다.
 */
export async function deriveKeyFromPassphrase(
  passphrase: string,
  saltBase64?: string,
): Promise<DerivedKey> {
  if (passphrase.length < 12) {
    throw new CryptoError('암구문은 12자 이상이어야 합니다.');
  }

  const salt = saltBase64 ? base64ToBytes(saltBase64) : randomBytes(SALT_BYTE_LENGTH);
  const baseKey = await subtle().importKey(
    'raw',
    toArrayBuffer(new TextEncoder().encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  const key = await subtle().deriveKey(
    { name: 'PBKDF2', salt: toArrayBuffer(salt), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: AES_ALGORITHM, length: AES_KEY_LENGTH },
    true,
    ['encrypt', 'decrypt'],
  );

  return { key, saltBase64: saltBase64 ?? bytesToBase64(salt) };
}

// 암·복호화 -------------------------------------------------------------------
export interface EncryptedEvidence {
  /** Storage 에 올릴 암호화 블롭 ([IV][ciphertext]) */
  blob: Blob;
  /** data_hashes 에 등록할 평문 SHA-256 (16진수 64자) */
  plaintextHash: string;
  byteSize: number;
}

/** 업로드 전 암호화 + 평문 해시 계산을 한 번에 수행한다 */
export async function encryptForUpload(
  file: Blob,
  key: CryptoKey,
): Promise<EncryptedEvidence> {
  const plaintext = new Uint8Array(await file.arrayBuffer());
  const plaintextHash = await sha256Hex(plaintext);
  const iv = randomBytes(IV_BYTE_LENGTH);

  let ciphertext: ArrayBuffer;
  try {
    ciphertext = await subtle().encrypt(
      { name: AES_ALGORITHM, iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(plaintext),
    );
  } catch (cause) {
    throw new CryptoError('원본 암호화에 실패했습니다.', { cause });
  }

  const payload = new Uint8Array(IV_BYTE_LENGTH + ciphertext.byteLength);
  payload.set(iv, 0);
  payload.set(new Uint8Array(ciphertext), IV_BYTE_LENGTH);

  return {
    // evidence 버킷은 application/octet-stream 만 허용한다
    blob: new Blob([toArrayBuffer(payload)], { type: 'application/octet-stream' }),
    plaintextHash,
    byteSize: plaintext.byteLength,
  };
}

/** 다운로드한 암호화 블롭을 복호화한다. 키가 다르거나 훼손된 경우 CryptoError */
export async function decryptDownloaded(encrypted: Blob | ArrayBuffer, key: CryptoKey): Promise<Uint8Array> {
  const bytes = new Uint8Array(
    encrypted instanceof Blob ? await encrypted.arrayBuffer() : encrypted,
  );

  if (bytes.byteLength <= IV_BYTE_LENGTH) {
    throw new CryptoError('암호문이 손상되었습니다 (길이 부족).');
  }

  const iv = bytes.subarray(0, IV_BYTE_LENGTH);
  const ciphertext = bytes.subarray(IV_BYTE_LENGTH);

  try {
    const plaintext = await subtle().decrypt(
      { name: AES_ALGORITHM, iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext),
    );
    return new Uint8Array(plaintext);
  } catch (cause) {
    // AES-GCM 은 인증 암호이므로, 키 불일치와 위변조가 같은 실패로 나타난다
    throw new CryptoError('복호화에 실패했습니다. 키가 다르거나 파일이 변조되었습니다.', {
      cause,
    });
  }
}

// 경로 규칙 -------------------------------------------------------------------
/** evidence 버킷 경로: <company_id>/<data_type>/<uuid>.enc (Storage RLS 와 동일 규칙) */
export function buildEvidenceStoragePath(companyId: string, dataType: string): string {
  return `${companyId}/${dataType}/${globalThis.crypto.randomUUID()}.enc`;
}
