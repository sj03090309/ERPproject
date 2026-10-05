/** Drafts are encrypted with the open device vault key; no network or plaintext persistence. */
import { z } from 'zod';
import { bytesToBase64, base64ToBytes } from '../crypto.ts';

const fieldsSchema = z.record(z.string().max(80), z.array(z.string().max(4000)).max(30));
export const draftSchema = z.strictObject({ fields: fieldsSchema, savedAt: z.iso.datetime() });
export type FormDraft = z.infer<typeof draftSchema>;
const envelopeSchema = z.strictObject({ version: z.literal(1), iv: z.string().max(24), ciphertext: z.string().max(180000) });
const aad = (scope: string) => new TextEncoder().encode(`moarc-form-draft-v1:${scope}`);
const bytes = (value: Uint8Array) => Uint8Array.from(value).buffer;

export async function sealDraft(scope: string, key: CryptoKey, draft: FormDraft) {
  const data = new TextEncoder().encode(JSON.stringify(draftSchema.parse(draft)));
  if (data.length > 120000) throw new Error('임시 저장할 내용이 너무 큽니다.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(scope) }, key, data);
  return { version: 1 as const, iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(encrypted)) };
}
export async function openDraft(scope: string, key: CryptoKey, input: unknown): Promise<FormDraft> {
  const envelope = envelopeSchema.parse(input);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(base64ToBytes(envelope.iv)), additionalData: aad(scope) }, key, bytes(base64ToBytes(envelope.ciphertext)));
  return draftSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain)));
}

async function store<T>(operation: (store: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('moarc-device-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('임시 저장소를 열 수 없습니다.'));
  });
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('drafts', mode);
    const request = operation(transaction.objectStore('drafts'));
    transaction.oncomplete = () => { db.close(); resolve(request.result); };
    transaction.onerror = transaction.onabort = () => { db.close(); reject(new Error('임시 저장을 완료하지 못했습니다.')); };
  });
}
// Keep calls ordered across form unmounts/remounts, including encryption time.
const pending = new Map<string, Promise<unknown>>();
function ordered<T>(scope: string, operation: () => Promise<T>): Promise<T> {
  const next = (pending.get(scope) ?? Promise.resolve()).catch(() => {}).then(operation);
  pending.set(scope, next);
  void next.finally(() => { if (pending.get(scope) === next) pending.delete(scope); }).catch(() => {});
  return next;
}
export function saveDraft(scope: string, key: CryptoKey, draft: FormDraft) {
  return ordered(scope, async () => {
    const envelope = await sealDraft(scope, key, draft);
    await store(db => db.put(envelope, scope), 'readwrite');
  });
}
export function loadDraft(scope: string, key: CryptoKey) {
  return ordered(scope, async () => {
    const envelope = await store(db => db.get(scope), 'readonly');
    return envelope ? openDraft(scope, key, envelope) : null;
  });
}
export function removeDraft(scope: string) { return ordered(scope, () => store(db => db.delete(scope), 'readwrite')); }
/** 장부 비밀번호를 바꾸면 예전 키로 봉인한 임시 저장(범위가 예전 salt 를 포함한다)을 지운다. */
export function removeDraftsWithPrefix(prefix: string) {
  return store(db => db.delete(IDBKeyRange.bound(prefix, `${prefix}￿`)), 'readwrite');
}
