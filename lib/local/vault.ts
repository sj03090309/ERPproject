/** Device-only encrypted storage. This module must never make a network request. */
import { z } from 'zod';
import { bytesToBase64, base64ToBytes, sha256Hex } from '../crypto.ts';
import { multiplyMoney, type PublicRecord } from '../security/workspace.ts';
import { checkDocumentName, inspectDocument, MAX_FILE_BYTES, MAX_BATCH_FILES } from './documents.ts';
import { importBatchSchema } from './import-schema.ts';
import { backupReaderFromFiles, disconnectCompanyFolder, mirrorEncryptedVaultToCompanyFolder, mirrorEnvelopeToCompanyFolder, type CompanyFolderBackupReader, type MirrorResult } from './company-folder.ts';

const text = z.string().max(1000);
/** 기기 작업 기록(activity) 보관 상한. 넘기면 저장이 거부되므로 화면은 최근 기록만 남긴다(iOS 같은 값). */
export const VAULT_ACTIVITY_LIMIT = 100000;
export const localItemSchema = z.strictObject({ id: z.uuid(), name: text.min(1), code: text, unit: text, spec: text });
export const localPartnerSchema = z.strictObject({ id: z.uuid(), name: text.min(1), businessNumber: z.string().regex(/^(\d{10})?$/), contact: text, terms: text });
export const attachmentSchema = z.strictObject({
  id: z.uuid(), name: text, type: text, bytes: z.string().max(14000000), hash: z.string().regex(/^[0-9a-f]{64}$/),
  format: z.string().max(10).optional(), registeredAt: z.iso.datetime().optional(), size: z.number().int().nonnegative().max(MAX_FILE_BYTES).optional(),
});
export const localTransactionSchema = z.strictObject({
  id: z.uuid(), itemId: z.uuid(), partnerId: z.uuid().nullable(), kind: z.enum(['inbound','outbound','adjustment']),
  quantity: z.string().regex(/^-?[0-9]+(\.[0-9]{1,4})?$/), unitPrice: z.string().regex(/^[0-9]+(\.[0-9]{1,4})?$/),
  date: z.iso.date(), dueDate: z.iso.date(), memo: text, reason: text,
  previousId: z.uuid().nullable(), reasonCode: z.enum(['initial','correction','cancellation']),
  nonce: z.string().min(32), attachments: z.array(attachmentSchema).max(20),
  createdAt: z.iso.datetime(), published: z.boolean(),
});
const positiveDecimal = z.string().regex(/^(0|[1-9]\d{0,15})(\.\d{1,4})?$/);
/** 수금 기록. recordId 는 납품 거래(또는 가져온 거래 줄)의 ID 다. 서버로 보내지 않는다. */
export const localPaymentSchema = z.strictObject({ id: z.uuid(), recordId: z.uuid(), amount: z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,4})?$/), paidOn: z.iso.date(), createdAt: z.iso.datetime() });
/** 발주 기록과, 대조에 연결한 납품·세금계산서 ID. 서버로 보내지 않는다. */
export const localOrderSchema = z.strictObject({
  id: z.uuid(), number: text.min(1), partnerId: z.uuid(), itemId: z.uuid(), quantity: positiveDecimal, unitPrice: positiveDecimal,
  date: z.iso.date(), createdAt: z.iso.datetime(), deliveryIds: z.array(z.uuid()).max(500), invoiceIds: z.array(z.uuid()).max(500),
});
export const vaultDataSchema = z.strictObject({
  version: z.literal(1), companyId: z.uuid(),
  items: z.array(localItemSchema).max(10000), partners: z.array(localPartnerSchema).max(10000),
  transactions: z.array(localTransactionSchema).max(50000),
  documents: z.array(attachmentSchema).max(1000),
  imports: z.array(importBatchSchema).max(1000).default([]),
  // 기록이 있을 때만 저장한다(비어 있으면 키 자체를 넣지 않는다). 이 기능을 쓰지 않는 장부의 형식은 그대로다.
  payments: z.array(localPaymentSchema).max(50000).optional(),
  orders: z.array(localOrderSchema).max(10000).optional(),
  // Original legacy payloads remain inside the encrypted device vault.
  legacy: z.array(z.object({ exportId: z.uuid(), payloadHash: z.string(), payload: z.unknown(), blobs: z.array(attachmentSchema) })).max(20),
  activity: z.array(z.object({ at: z.iso.datetime(), action: text, id: z.string().optional() })).max(VAULT_ACTIVITY_LIMIT),
});
export type VaultData = z.infer<typeof vaultDataSchema>;
export type LocalTransaction = z.infer<typeof localTransactionSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
export type LocalPayment = z.infer<typeof localPaymentSchema>;
export type LocalOrder = z.infer<typeof localOrderSchema>;
const attachmentReferenceSchema = attachmentSchema.omit({ bytes:true });
const manifestTransactionSchema = localTransactionSchema.extend({ attachments:z.array(attachmentReferenceSchema).max(20) });
const vaultManifestDataSchema = vaultDataSchema.extend({
  transactions:z.array(manifestTransactionSchema).max(50000),
  documents:z.array(attachmentReferenceSchema).max(1000),
  legacy:z.array(z.object({ exportId:z.uuid(), payloadHash:z.string(), payload:z.unknown(), blobs:z.array(attachmentReferenceSchema) })).max(20),
});
type AttachmentReference = z.infer<typeof attachmentReferenceSchema>;
type VaultManifestData = z.infer<typeof vaultManifestDataSchema>;
const envelopeSchema = z.strictObject({
  format: z.literal('napum-vault-v1'), companyId: z.uuid(), revision: z.number().int().nonnegative(),
  salt: z.string().max(32), iv: z.string().max(24), ciphertext: z.string().max(90000000),
  iterations: z.literal(600000),
});
const envelopeV2Schema = z.strictObject({
  format:z.literal('napum-vault-v2'), companyId:z.uuid(), revision:z.number().int().nonnegative(),
  salt:z.string().max(32), keyId:z.string().regex(/^[0-9a-f]{64}$/), iv:z.string().max(24), ciphertext:z.string().max(90000000),
  iterations:z.literal(600000), objectCount:z.number().int().nonnegative().max(100000),
});
const encryptedObjectSchema = z.strictObject({
  format:z.literal('napum-vault-object-v1'), companyId:z.uuid(), keyId:z.string().regex(/^[0-9a-f]{64}$/),
  hash:z.string().regex(/^[0-9a-f]{64}$/), size:z.number().int().nonnegative().max(MAX_FILE_BYTES),
  iv:z.string().max(24), ciphertext:z.string().max(14100000),
});
const backupBundleV2Schema = z.strictObject({
  format:z.literal('napum-vault-backup-v2'), envelope:envelopeV2Schema,
  objects:z.array(encryptedObjectSchema).max(100000),
});
export type EnvelopeV1 = z.infer<typeof envelopeSchema>;
export type EnvelopeV2 = z.infer<typeof envelopeV2Schema>;
export type Envelope = EnvelopeV1 | EnvelopeV2;
export type EncryptedVaultObject = z.infer<typeof encryptedObjectSchema>;
export interface VaultBackupV2 { format:'napum-vault-backup-v2'; envelope:EnvelopeV2; objects:EncryptedVaultObject[] }
export interface OpenVault { data: VaultData; key: CryptoKey; envelope: Envelope }
interface MirrorQueueEntry { namespace:string; revision:number; keyId:string; hashes:string[]; attempts:number; nextRetryAt:string; errorCode:'permission_required'|'write_failed' }
const buffer = (bytes: Uint8Array) => Uint8Array.from(bytes).buffer;
function random(length: number) { return crypto.getRandomValues(new Uint8Array(length)); }
function aad(companyId: string, revision: number) { return new TextEncoder().encode(`napum-vault-v1:${companyId}:${revision}`); }
function manifestAad(companyId:string,revision:number,keyId:string){return new TextEncoder().encode(`napum-vault-v2:${companyId}:${revision}:${keyId}`);}
function objectAad(companyId:string,keyId:string,hash:string,size:number){return new TextEncoder().encode(`napum-vault-object-v1:${companyId}:${keyId}:${hash}:${size}`);}
async function keyIdForSalt(salt:string):Promise<string>{return sha256Hex(new TextEncoder().encode(`napum-vault-key:${salt}`));}
export function emptyVault(companyId: string): VaultData {
  return { version:1, companyId, items:[], partners:[], transactions:[], documents:[], imports:[], legacy:[], activity:[] };
}
async function derive(passphrase: string, salt: string): Promise<CryptoKey> {
  if (passphrase.length < 16) throw new Error('장부 비밀번호는 16자 이상이어야 해요.');
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const bytes = base64ToBytes(salt);
  if (bytes.length !== 16) throw new Error('장부 파일 형식이 올바르지 않아요.');
  return crypto.subtle.deriveKey({ name:'PBKDF2', salt:buffer(bytes), iterations:600000, hash:'SHA-256' },base,
    { name:'AES-GCM', length:256 },false,['encrypt','decrypt']);
}
export async function sealVault(data: VaultData, key: CryptoKey, salt: string, revision: number): Promise<EnvelopeV1> {
  vaultDataSchema.parse(data);
  const plain = new TextEncoder().encode(JSON.stringify(data));
  if (plain.length > 64 * 1024 * 1024) throw new Error('보관함이 64MB를 넘습니다. 별도 기기 백업으로 분리해 주세요.');
  const iv = random(12);
  const encrypted = await crypto.subtle.encrypt({ name:'AES-GCM', iv, additionalData:aad(data.companyId,revision) }, key,plain);
  return { format:'napum-vault-v1', companyId:data.companyId, revision,salt,iv:bytesToBase64(iv),ciphertext:bytesToBase64(new Uint8Array(encrypted)), iterations:600000 };
}
export async function createVault(companyId: string, passphrase: string): Promise<OpenVault> {
  const salt = bytesToBase64(random(16));
  const key = await derive(passphrase,salt);
  const data = emptyVault(companyId);
  return { data,key,envelope:await sealVault(data,key,salt,0) };
}
export async function openVault(input: unknown, companyId: string, passphrase: string): Promise<OpenVault> {
  const envelope = envelopeSchema.parse(input);
  if (envelope.companyId !== companyId) throw new Error('다른 기업의 보관함입니다.');
  const key = await derive(passphrase,envelope.salt);
  try {
    const iv = base64ToBytes(envelope.iv);
    if (iv.length !== 12) throw new Error('iv');
    const plain = await crypto.subtle.decrypt({ name:'AES-GCM',iv:buffer(iv),additionalData:aad(companyId,envelope.revision) },key,buffer(base64ToBytes(envelope.ciphertext)));
    const data = vaultDataSchema.parse(JSON.parse(new TextDecoder('utf-8',{ fatal:true }).decode(plain)));
    if (data.companyId !== companyId) throw new Error('tenant');
    await verifyAttachments(data);
    return { data,key,envelope };
  } catch { throw new Error('장부 비밀번호가 맞지 않거나 백업 파일이 손상됐어요. 장부는 바뀌지 않았어요.'); }
}

function referenceOf(file:Attachment):AttachmentReference{
  return attachmentReferenceSchema.parse({id:file.id,name:file.name,type:file.type,hash:file.hash,format:file.format,registeredAt:file.registeredAt,size:file.size});
}
function manifestOf(data:VaultData):VaultManifestData {
  return vaultManifestDataSchema.parse({
    ...data,
    documents:data.documents.map(referenceOf),
    transactions:data.transactions.map(transaction=>({...transaction,attachments:transaction.attachments.map(referenceOf)})),
    legacy:data.legacy.map(entry=>({...entry,blobs:entry.blobs.map(referenceOf)})),
  });
}
function uniqueAttachments(data:VaultData):Attachment[]{
  const result=new Map<string,Attachment>();
  for(const file of [...data.documents,...data.transactions.flatMap(transaction=>transaction.attachments),...data.legacy.flatMap(entry=>entry.blobs)]){
    const existing=result.get(file.hash);
    if(existing&&existing.bytes!==file.bytes)throw new Error('같은 해시의 원본 내용이 서로 다릅니다. 저장을 중단했습니다.');
    result.set(file.hash,file);
  }
  return [...result.values()];
}
async function sealObject(file:Attachment,key:CryptoKey,companyId:string,keyId:string):Promise<EncryptedVaultObject>{
  const bytes=await verifiedAttachmentBytes(file);const iv=random(12);
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:objectAad(companyId,keyId,file.hash,bytes.length)},key,buffer(bytes));
  return encryptedObjectSchema.parse({format:'napum-vault-object-v1',companyId,keyId,hash:file.hash,size:bytes.length,iv:bytesToBase64(iv),ciphertext:bytesToBase64(new Uint8Array(encrypted))});
}
async function openObject(object:EncryptedVaultObject,key:CryptoKey,companyId:string,keyId:string):Promise<string>{
  if(object.companyId!==companyId||object.keyId!==keyId)throw new Error('다른 기업 또는 암호키의 원본 파일입니다.');
  const iv=base64ToBytes(object.iv);if(iv.length!==12)throw new Error('원본 파일 암호화 형식이 올바르지 않습니다.');
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:buffer(iv),additionalData:objectAad(companyId,keyId,object.hash,object.size)},key,buffer(base64ToBytes(object.ciphertext)));
  const bytes=new Uint8Array(plain);
  if(bytes.length!==object.size||await sha256Hex(bytes)!==object.hash)throw new Error('원본 파일 해시가 일치하지 않습니다.');
  return bytesToBase64(bytes);
}
/** 호출하는 쪽(saveStoredVault)이 저장할 원본을 검증한 뒤에만 부른다. */
async function sealManifest(data:VaultData,key:CryptoKey,salt:string,revision:number):Promise<EnvelopeV2>{
  vaultDataSchema.parse(data);
  const manifest=manifestOf(data);const plain=new TextEncoder().encode(JSON.stringify(manifest));
  if(plain.length>64*1024*1024)throw new Error('보관함 목록이 64MB를 넘습니다. 오래된 작업 기록을 별도 보관해 주세요.');
  const keyId=await keyIdForSalt(salt);const iv=random(12);
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:manifestAad(data.companyId,revision,keyId)},key,plain);
  return envelopeV2Schema.parse({format:'napum-vault-v2',companyId:data.companyId,revision,salt,keyId,iv:bytesToBase64(iv),ciphertext:bytesToBase64(new Uint8Array(encrypted)),iterations:600000,objectCount:uniqueAttachments(data).length});
}
async function decryptV2Manifest(envelopeInput:unknown,companyId:string,passphrase:string):Promise<{envelope:EnvelopeV2;key:CryptoKey;manifest:VaultManifestData}>{
  const envelope=envelopeV2Schema.parse(envelopeInput);
  if(envelope.companyId!==companyId)throw new Error('다른 기업의 보관함입니다.');
  const key=await derive(passphrase,envelope.salt);
  try{
    if(await keyIdForSalt(envelope.salt)!==envelope.keyId)throw new Error('key');
    const iv=base64ToBytes(envelope.iv);if(iv.length!==12)throw new Error('iv');
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:buffer(iv),additionalData:manifestAad(companyId,envelope.revision,envelope.keyId)},key,buffer(base64ToBytes(envelope.ciphertext)));
    const manifest=vaultManifestDataSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain)));
    if(manifest.companyId!==companyId)throw new Error('tenant');
    return {envelope,key,manifest};
  }catch{throw new Error('장부 비밀번호가 맞지 않거나 백업 파일이 손상됐어요. 장부는 바뀌지 않았어요.');}
}
async function hydrateV2(envelope:EnvelopeV2,key:CryptoKey,manifest:VaultManifestData,objectsInput:unknown,companyId:string):Promise<OpenVault>{
  try{
    const objects=z.array(encryptedObjectSchema).max(100000).parse(objectsInput);
    const byHash=new Map(objects.map(object=>[object.hash,object]));const bytesByHash=new Map<string,string>();
    if(objects.length!==envelope.objectCount||byHash.size!==objects.length)throw new Error('count');
    const hydrate=async(reference:AttachmentReference):Promise<Attachment>=>{
      let bytes=bytesByHash.get(reference.hash);
      if(!bytes){const object=byHash.get(reference.hash);if(!object)throw new Error('object');bytes=await openObject(object,key,companyId,envelope.keyId);bytesByHash.set(reference.hash,bytes);}
      return attachmentSchema.parse({...reference,bytes});
    };
    const data=vaultDataSchema.parse({...manifest,
      documents:await Promise.all(manifest.documents.map(hydrate)),
      transactions:await Promise.all(manifest.transactions.map(async transaction=>({...transaction,attachments:await Promise.all(transaction.attachments.map(hydrate))}))),
      legacy:await Promise.all(manifest.legacy.map(async entry=>({...entry,blobs:await Promise.all(entry.blobs.map(hydrate))}))),
    });
    if(bytesByHash.size!==envelope.objectCount)throw new Error('count');
    return {data,key,envelope};
  }catch{throw new Error('장부 비밀번호가 맞지 않거나 백업 파일이 손상됐어요. 장부는 바뀌지 않았어요.');}
}
async function openV2(envelopeInput:unknown,objectsInput:unknown,companyId:string,passphrase:string):Promise<OpenVault>{
  const {envelope,key,manifest}=await decryptV2Manifest(envelopeInput,companyId,passphrase);
  return hydrateV2(envelope,key,manifest,objectsInput,companyId);
}
export async function openVaultFolderBackup(reader:CompanyFolderBackupReader,companyId:string,passphrase:string):Promise<OpenVault>{
  const input=await reader.readEnvelope();
  if(input&&typeof input==='object'&&Reflect.get(input,'format')==='napum-vault-v1')return openVault(input,companyId,passphrase);
  const {envelope,key,manifest}=await decryptV2Manifest(input,companyId,passphrase);
  const hashes=new Set([
    ...manifest.documents.map(file=>file.hash),
    ...manifest.transactions.flatMap(tx=>tx.attachments.map(file=>file.hash)),
    ...manifest.legacy.flatMap(entry=>entry.blobs.map(file=>file.hash)),
  ]);
  if(hashes.size!==envelope.objectCount)throw new Error('회사 폴더 백업의 원본 목록이 일치하지 않습니다. 기존 자료는 변경되지 않았습니다.');
  const objects:unknown[]=[];
  for(const hash of hashes)objects.push(await reader.readObject(envelope.keyId,hash));
  return hydrateV2(envelope,key,manifest,objects,companyId);
}
export async function openVaultBackupSelection(files:readonly File[],namespace:string,companyId:string,passphrase:string):Promise<OpenVault>{
  if(!files.length)throw new Error('백업 파일을 골라 주세요.');
  if(files.length===1){
    if(files[0].size>512*1024*1024)throw new Error('백업 파일이 너무 커요. ‘회사 폴더’로 가져와 주세요.');
    let parsed:unknown;
    try{parsed=JSON.parse(await files[0].text());}catch{throw new Error('백업 파일 형식이 올바르지 않아요.');}
    if(!parsed||typeof parsed!=='object'||Reflect.get(parsed,'format')!=='napum-vault-v2')return openVaultBackup(parsed,companyId,passphrase);
  }
  return openVaultFolderBackup(backupReaderFromFiles(files,namespace),companyId,passphrase);
}
async function database(): Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('napum-device-vault',3);
    request.onupgradeneeded=()=>{
      if(!request.result.objectStoreNames.contains('vaults'))request.result.createObjectStore('vaults');
      if(!request.result.objectStoreNames.contains('objects'))request.result.createObjectStore('objects');
      if(!request.result.objectStoreNames.contains('mirrorQueue'))request.result.createObjectStore('mirrorQueue');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(new Error('이 브라우저의 저장 공간을 열지 못했어요.'));
  });
}
export async function loadEnvelope(namespace: string): Promise<Envelope | undefined> {
  const db = await database();
  try { return await new Promise((resolve,reject) => {
    const tx=db.transaction('vaults','readonly'); const req=tx.objectStore('vaults').get(namespace);
    req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
  }); } finally { db.close(); }
}
/** Optimistic revision check and write happen in the SAME IndexedDB transaction. */
export async function saveEnvelope(namespace: string, envelope: EnvelopeV1, expectedRevision: number | null): Promise<MirrorResult> {
  const db = await database();
  try { await new Promise<void>((resolve,reject) => {
    const tx=db.transaction('vaults','readwrite'); const store=tx.objectStore('vaults'); const req=store.get(namespace);
    let conflict=false;
    req.onsuccess=()=>{
      const current=req.result as Envelope|undefined;
      if ((current?.revision ?? null)!==expectedRevision) { conflict=true;tx.abort();return; }
      store.put(envelope,namespace);
    };
    tx.oncomplete=()=>resolve();
    tx.onabort=tx.onerror=()=>reject(new Error(conflict ? '다른 창에서 장부가 바뀌었어요. 장부를 다시 열어 주세요.' : '이 기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.'));
  }); } finally { db.close(); }
  return mirrorEnvelopeToCompanyFolder(namespace,envelope);
}

function objectStorageKey(namespace:string,keyId:string,hash:string):string{return `${namespace}:${keyId}:${hash}`;}
async function readMirrorQueue(namespace:string):Promise<MirrorQueueEntry|undefined>{
  const db=await database();try{return await new Promise((resolve,reject)=>{const request=db.transaction('mirrorQueue','readonly').objectStore('mirrorQueue').get(namespace);request.onsuccess=()=>resolve(request.result as MirrorQueueEntry|undefined);request.onerror=()=>reject(new Error('백업 재시도 상태를 읽지 못했습니다.'));});}finally{db.close();}
}
async function updateMirrorQueue(namespace:string,envelope:EnvelopeV2,objects:EncryptedVaultObject[],result:MirrorResult):Promise<void>{
  const db=await database();try{await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('mirrorQueue','readwrite');const store=tx.objectStore('mirrorQueue');
    if(result.state==='saved'||result.state==='not_configured')store.delete(namespace);
    else{
      const request=store.get(namespace);request.onsuccess=()=>{const attempts=Math.min((request.result as MirrorQueueEntry|undefined)?.attempts??0,10)+1;
        const delay=Math.min(6*60*60*1000,5*60*1000*2**(attempts-1));
        const entry:MirrorQueueEntry={namespace,revision:envelope.revision,keyId:envelope.keyId,hashes:objects.map(object=>object.hash),attempts,nextRetryAt:new Date(Date.now()+delay).toISOString(),errorCode:result.state==='permission_required'?'permission_required':'write_failed'};store.put(entry,namespace);};
    }
    tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(new Error('백업 재시도 상태를 저장하지 못했습니다.'));
  });}finally{db.close();}
}
async function recordMirrorQueueBestEffort(namespace:string,envelope:EnvelopeV2,objects:EncryptedVaultObject[],result:MirrorResult):Promise<void>{
  try{await updateMirrorQueue(namespace,envelope,objects,result);}catch{/* A queue metadata failure must not roll back a committed local vault save. */}
}
async function readStoredObjects(namespace:string,envelope:EnvelopeV2):Promise<EncryptedVaultObject[]>{
  const db=await database();
  try{return await Promise.all(await new Promise<string[]>((resolve,reject)=>{
    const tx=db.transaction('objects','readonly');const store=tx.objectStore('objects');
    const keys:string[]=[];const request=store.openKeyCursor(IDBKeyRange.bound(`${namespace}:${envelope.keyId}:`,`${namespace}:${envelope.keyId}:\uffff`));
    request.onsuccess=()=>{const cursor=request.result;if(!cursor){resolve(keys);return;}keys.push(String(cursor.primaryKey));cursor.continue();};
    request.onerror=()=>reject(new Error('암호화 원본 목록을 읽지 못했습니다.'));
  }).then(keys=>keys.map(key=>new Promise<EncryptedVaultObject>((resolve,reject)=>{
    const tx=db.transaction('objects','readonly');const request=tx.objectStore('objects').get(key);
    request.onsuccess=()=>{try{resolve(encryptedObjectSchema.parse(request.result));}catch{reject(new Error('암호화 원본 형식이 올바르지 않습니다.'));}};
    request.onerror=()=>reject(new Error('암호화 원본을 읽지 못했습니다.'));
  }))));}finally{db.close();}
}
async function readStoredObjectMap(namespace:string,keyId:string,hashes:string[]):Promise<Map<string,EncryptedVaultObject>>{
  const db=await database();
  try{return await new Promise((resolve,reject)=>{
    const result=new Map<string,EncryptedVaultObject>();const tx=db.transaction('objects','readonly');const store=tx.objectStore('objects');
    for(const hash of hashes){const request=store.get(objectStorageKey(namespace,keyId,hash));request.onsuccess=()=>{if(request.result){try{result.set(hash,encryptedObjectSchema.parse(request.result));}catch{tx.abort();}}};}
    tx.oncomplete=()=>resolve(result);tx.onabort=tx.onerror=()=>reject(new Error('암호화 원본을 읽지 못했습니다.'));
  });}finally{db.close();}
}
export async function openStoredVault(namespace:string,companyId:string,passphrase:string):Promise<OpenVault>{
  const stored=await loadEnvelope(namespace);if(!stored)throw new Error('이 기기에서 장부를 찾지 못했어요.');
  if(stored.format==='napum-vault-v1')return openVault(stored,companyId,passphrase);
  return openV2(stored,await readStoredObjects(namespace,stored),companyId,passphrase);
}
export async function saveStoredVault(namespace:string,data:VaultData,current:Pick<OpenVault,'key'|'envelope'>,expectedRevision:number|null,options:{rewriteObjects?:boolean;skipMirror?:boolean;minimumRevision?:number;previousEnvelope?:Envelope}={}):Promise<{vault:OpenVault;mirror:MirrorResult}>{
  vaultDataSchema.parse(data);
  if(options.minimumRevision!==undefined&&(!Number.isSafeInteger(options.minimumRevision)||options.minimumRevision<0))throw new Error('보관함 변경번호가 올바르지 않습니다.');
  const revision=Math.max(expectedRevision===null?0:expectedRevision+1,options.minimumRevision??0);const keyId=await keyIdForSalt(current.envelope.salt);
  // 이미 기기에 저장된(저장할 때 해시를 검증한) 원본은 다시 해싱하지 않는다. 새로 봉인하는 원본만
  // sealObject 가 해시·크기를 검증한다. 예전에는 저장할 때마다 모든 원본을 두 번씩 해싱해,
  // 원본이 쌓일수록 품목 하나를 추가해도 수 초씩 걸렸다.
  const files=uniqueAttachments(data);const hashes=files.map(file=>file.hash);const existing=options.rewriteObjects?new Map<string,EncryptedVaultObject>():await readStoredObjectMap(namespace,keyId,hashes);
  const created=await Promise.all(files.filter(file=>!existing.has(file.hash)).map(file=>sealObject(file,current.key,data.companyId,keyId)));
  const envelope=await sealManifest(data,current.key,current.envelope.salt,revision);
  // A restored branch must never silently inherit a folder connection from the
  // old local branch, even when that folder's last known hash still matches.
  if(options.skipMirror)await disconnectCompanyFolder(namespace);
  const db=await database();
  try{await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(['vaults','objects'],'readwrite');const vaults=tx.objectStore('vaults');const objectStore=tx.objectStore('objects');const request=vaults.get(namespace);let conflict=false;
    request.onsuccess=()=>{const stored=request.result as Envelope|undefined;if((stored?.revision??null)!==expectedRevision){conflict=true;tx.abort();return;}
      for(const object of created)objectStore.put(object,objectStorageKey(namespace,keyId,object.hash));
      const keep=new Set(hashes);const currentPrefix=`${namespace}:${keyId}:`;
      const cursor=objectStore.openCursor(IDBKeyRange.bound(`${namespace}:`,`${namespace}:\uffff`));
      cursor.onsuccess=()=>{const row=cursor.result;if(!row)return;const objectKey=String(row.primaryKey);const hash=objectKey.slice(-64);if(!objectKey.startsWith(currentPrefix)||!keep.has(hash))row.delete();row.continue();};
      vaults.put(envelope,namespace);
    };
    tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(new Error(conflict?'다른 창에서 장부가 바뀌었어요. 장부를 다시 열어 주세요.':'이 기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.'));
  });}finally{db.close();}
  const objects=[...existing.values(),...created];
  const mirror=options.skipMirror?{state:'not_configured' as const}:await mirrorEncryptedVaultToCompanyFolder(namespace,envelope,objects,options.previousEnvelope??current.envelope);
  if(!options.skipMirror)await recordMirrorQueueBestEffort(namespace,envelope,objects,mirror);
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('napum-vault-updated',{detail:namespace}));
  return {vault:{data,key:current.key,envelope},mirror};
}
/**
 * 장부 비밀번호를 바꾼다. 새 salt 로 키를 다시 만들고 목록과 모든 원본을 새 키로 다시 봉인한다.
 * saveStoredVault 가 같은 트랜잭션에서 예전 키로 봉인한 기기 사본을 지우고, 회사 폴더에서는 새 목록을
 * 기록한 뒤 예전 키 사본을 지운다(removeStaleKeyObjects). 이미 내려받은 백업 파일은 예전 비밀번호로 열리므로
 * 화면에서 새 백업을 받고 예전 백업을 지우도록 안내한다.
 */
export async function changeVaultPassphrase(namespace:string,current:OpenVault,currentPassphrase:string,nextPassphrase:string):Promise<{vault:OpenVault;mirror:MirrorResult}>{
  const stored=await loadEnvelope(namespace);
  if(!stored||stored.revision!==current.envelope.revision)throw new Error('다른 창에서 장부가 바뀌었어요. 장부를 다시 열어 주세요.');
  // 열린 화면을 잠깐 비운 사이 다른 사람이 바꾸지 못하도록 지금 비밀번호를 다시 확인한다.
  try{
    if(stored.format==='napum-vault-v1')await openVault(stored,current.data.companyId,currentPassphrase);
    else await decryptV2Manifest(stored,current.data.companyId,currentPassphrase);
  }catch{throw new Error('지금 장부 비밀번호가 맞지 않아요.');}
  if(nextPassphrase===currentPassphrase)throw new Error('지금과 다른 비밀번호를 정해 주세요.');
  const salt=bytesToBase64(random(16));const key=await derive(nextPassphrase,salt);
  const data={...current.data,activity:[...current.data.activity,{at:new Date().toISOString(),action:'vault.passphrase_changed'}].slice(-VAULT_ACTIVITY_LIMIT)};
  return saveStoredVault(namespace,data,{key,envelope:{...current.envelope,salt}},stored.revision,{rewriteObjects:true,previousEnvelope:stored});
}
export async function openVaultBackup(input:unknown,companyId:string,passphrase:string):Promise<OpenVault>{
  if(input&&typeof input==='object'&&Reflect.get(input,'format')==='napum-vault-backup-v2'){
    const bundle=backupBundleV2Schema.parse(input);return openV2(bundle.envelope,bundle.objects,companyId,passphrase);
  }
  return openVault(input,companyId,passphrase);
}
export async function exportVaultBackup(namespace:string):Promise<Blob>{
  const envelope=await loadEnvelope(namespace);if(!envelope)throw new Error('백업할 장부가 없어요.');
  if(envelope.format==='napum-vault-v1')return new Blob([JSON.stringify(envelope)],{type:'application/json'});
  const objects=await readStoredObjects(namespace,envelope);
  const bundle:VaultBackupV2={format:'napum-vault-backup-v2',envelope,objects};
  return new Blob([JSON.stringify(bundle)],{type:'application/json'});
}
export async function mirrorStoredVault(namespace:string):Promise<MirrorResult|undefined>{
  const envelope=await loadEnvelope(namespace);if(!envelope)return undefined;
  if(envelope.format==='napum-vault-v1')return mirrorEnvelopeToCompanyFolder(namespace,envelope);
  const objects=await readStoredObjects(namespace,envelope);const result=await mirrorEncryptedVaultToCompanyFolder(namespace,envelope,objects);
  await recordMirrorQueueBestEffort(namespace,envelope,objects,result);return result;
}
export async function retryPendingCompanyFolderMirror(namespace:string):Promise<MirrorResult|undefined>{
  const pending=await readMirrorQueue(namespace);if(!pending||new Date(pending.nextRetryAt).getTime()>Date.now())return undefined;
  const envelope=await loadEnvelope(namespace);
  if(!envelope||envelope.format!=='napum-vault-v2'||envelope.revision!==pending.revision||envelope.keyId!==pending.keyId)return mirrorStoredVault(namespace);
  return mirrorStoredVault(namespace);
}
export async function readAttachment(file: File): Promise<Attachment> {
  checkDocumentName(file.name);
  if (file.size > MAX_FILE_BYTES) throw new Error('파일은 10MB까지 올릴 수 있어요.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected=inspectDocument(file.name,bytes);
  return { id:crypto.randomUUID(),name:file.name,...detected,size:bytes.length,registeredAt:new Date().toISOString(),
    bytes:bytesToBase64(bytes),hash:await sha256Hex(bytes) };
}
/** Validate the whole batch before the caller commits anything to storage. */
export async function readAttachments(files:File[]):Promise<Attachment[]> {
  if(!files.length||files.length>MAX_BATCH_FILES)throw new Error('파일을 1개에서 20개까지 골라 주세요.');
  if(files.reduce((sum,file)=>sum+file.size,0)>40*1024*1024)throw new Error('한 번에 올리는 파일은 합쳐서 40MB까지예요.');
  const result:Attachment[]=[];
  for(const file of files)result.push(await readAttachment(file));
  return result;
}
/** Same bytes are kept once. Same name with different bytes is a separate record. */
export function mergeAttachments(existing:Attachment[],incoming:Attachment[]):Attachment[] {
  const hashes=new Set(existing.map(file=>file.hash));
  return [...existing,...incoming.filter(file=>{if(hashes.has(file.hash))return false;hashes.add(file.hash);return true;})];
}
export async function verifiedAttachmentBytes(file:Attachment):Promise<Uint8Array> {
  const bytes=base64ToBytes(file.bytes);
  if((file.size!==undefined&&bytes.length!==file.size)||await sha256Hex(bytes)!==file.hash) {
    throw new Error('저장할 때와 다른 파일이라 내려받지 않았어요. 백업 파일에서 장부를 다시 가져와 주세요.');
  }
  return bytes;
}
export async function matchesOriginal(attachment:Attachment,file:File):Promise<boolean> {
  await verifiedAttachmentBytes(attachment);
  if(file.size>MAX_FILE_BYTES)return false;
  return await sha256Hex(new Uint8Array(await file.arrayBuffer()))===attachment.hash;
}
/** Public DTO is constructed field by field, never spreading a local record. */
export async function publicRecord(data: VaultData, tx: LocalTransaction): Promise<PublicRecord> {
  if(tx.kind!=='outbound')throw new Error('출고 거래만 서버에 등록합니다.');
  const partner=data.partners.find(p=>p.id===tx.partnerId);
  if (!partner) throw new Error('거래처를 찾지 못했어요.');
  const item=data.items.find(i=>i.id===tx.itemId);
  if (!item) throw new Error('품목을 찾지 못했어요.');
  // Stable key order, full local context, random nonce: small price spaces cannot
  // be brute-forced from the public commitment. published is intentionally omitted.
  const commitment=JSON.stringify({ version:1,companyId:data.companyId,id:tx.id,nonce:tx.nonce,
    item,partner,kind:tx.kind,quantity:tx.quantity,unitPrice:tx.unitPrice,date:tx.date,dueDate:tx.dueDate,
    memo:tx.memo,reason:tx.reason,previousId:tx.previousId,reasonCode:tx.reasonCode,createdAt:tx.createdAt,
    evidence:tx.attachments.map(a=>({ name:a.name,hash:a.hash })) });
  return { id:tx.id,buyerNumber:partner.businessNumber,
    amount:tx.reasonCode==='cancellation'?'0.0000':multiplyMoney(tx.quantity,tx.unitPrice),
    deliveredOn:tx.date,dueOn:tx.dueDate,previousId:tx.previousId,reasonCode:tx.reasonCode,
    documentHash:await sha256Hex(new TextEncoder().encode(commitment)),evidenceHashes:tx.attachments.map(a=>a.hash) };
}
export { downloadFile } from './download.ts';
export async function verifyAttachments(data: VaultData): Promise<void> {
  const files=[...data.documents,...data.transactions.flatMap(t=>t.attachments),...data.legacy.flatMap(l=>l.blobs)];
  for(const file of files)await verifiedAttachmentBytes(file);
}

/** Keep the untouched legacy export as evidence, and project operational rows
 * into the local ERP. Existing IDs win so repeat imports cannot overwrite edits. */
export function projectLegacy(data: VaultData, input: unknown): VaultData {
  const row = z.record(z.string(),z.unknown());
  const legacy=z.object({companyId:z.uuid(),items:z.array(row),partners:z.array(row),transactions:z.array(row)}).parse(input);
  if(legacy.companyId!==data.companyId)throw new Error('다른 기업의 이관 자료입니다.');
  const str=(v:unknown)=>v==null?'':String(v);
  const items=legacy.items.map(i=>localItemSchema.parse({id:i.id,name:i.name,code:i.item_code,unit:i.unit,spec:str(i.spec)}));
  const partners=legacy.partners.map(p=>localPartnerSchema.parse({id:p.id,name:p.name,businessNumber:str(p.business_registration_number),
    contact:[p.contact_name,p.contact_phone,p.contact_email].filter(Boolean).join(' · '),terms:`${str(p.payment_method)} · ${str(p.payment_term_days)}일`}));
  const merge=<T extends {id:string}>(current:T[],incoming:T[])=>[...current,...incoming.filter(i=>!current.some(c=>c.id===i.id))];
  const transactions=legacy.transactions.map(t=>{
    const partner=legacy.partners.find(p=>p.id===t.partner_id);
    const due=new Date(str(t.transaction_date)+'T00:00:00.000Z');due.setUTCDate(due.getUTCDate()+Number(partner?.payment_term_days??0));
    return localTransactionSchema.parse({id:t.id,itemId:t.item_id,partnerId:t.partner_id??null,kind:t.transaction_type,
      quantity:str(t.quantity),unitPrice:str(t.unit_price),date:t.transaction_date,dueDate:due.toISOString().slice(0,10),
      memo:[t.statement_no,t.purchase_order_no,t.tax_invoice_no,t.lot_number,t.warehouse].filter(Boolean).join(' · '),reason:'기존 장부에서 이관',
      previousId:null,reasonCode:'initial',nonce:bytesToBase64(random(32)),attachments:[],createdAt:new Date(str(t.created_at)).toISOString(),published:false});
  });
  return {...data,items:merge(data.items,items),partners:merge(data.partners,partners),transactions:merge(data.transactions,transactions)};
}
export function scaledQuantity(input:string):bigint {
  if(!/^-?(0|[1-9]\d*)(\.\d{1,4})?$/.test(input))throw new Error('수량 형식이 올바르지 않습니다.');
  const negative=input.startsWith('-');const [whole,frac='']=(negative?input.slice(1):input).split('.');
  return (BigInt(whole)*10000n+BigInt(frac.padEnd(4,'0')))*(negative?-1n:1n);
}
