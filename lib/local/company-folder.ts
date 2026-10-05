'use client';

import { sha256Hex } from '../crypto.ts';

/**
 * Optional customer-controlled backup for the encrypted browser vault.
 * Only already encrypted manifests and objects are written. This module never receives
 * the passphrase, CryptoKey, plaintext ERP records, or original file bytes.
 */

type PermissionMode = 'read' | 'readwrite';
type StoredPermission = PermissionState | 'unsupported';

type PermissionDirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission?: (options?: { mode?: PermissionMode }) => Promise<PermissionState>;
  requestPermission?: (options?: { mode?: PermissionMode }) => Promise<PermissionState>;
};

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { id?: string; mode?: PermissionMode }) => Promise<FileSystemDirectoryHandle>;
};

interface StoredConnection {
  namespace: string;
  handle: FileSystemDirectoryHandle;
  folderName: string;
  filename: string;
  lastBackupAt?: string;
  lastRevision?: number;
  lastEnvelopeHash?: string;
  lastError?: string;
}

export interface CompanyFolderStatus {
  supported: boolean;
  connected: boolean;
  folderName?: string;
  filename?: string;
  permission: StoredPermission;
  lastBackupAt?: string;
  lastRevision?: number;
  lastEnvelopeHash?: string;
  lastError?: string;
}

export type MirrorResult =
  | { state: 'not_configured' }
  | { state: 'saved'; status: CompanyFolderStatus }
  | { state: 'permission_required'; status: CompanyFolderStatus }
  | { state: 'failed'; status: CompanyFolderStatus };

export interface CompanyFolderBackupReader {
  readEnvelope(): Promise<unknown>;
  readObject(keyId: string, hash: string): Promise<unknown>;
}

const DATABASE = 'napum-company-folder';
const STORE = 'connections';
const MAX_ENVELOPE_BYTES = 90 * 1024 * 1024;
const MAX_OBJECT_BYTES = 15 * 1024 * 1024;
const namespacePattern = /^[0-9a-f-]{36}:[0-9a-f-]{36}$/i;

function requireNamespace(namespace: string): void {
  if (!namespacePattern.test(namespace)) throw new Error('회사 보관함 식별자가 올바르지 않습니다.');
}

export function companyFolderSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
}

export function companyBackupFilename(namespace: string): string {
  requireNamespace(namespace);
  const [companyId, userId] = namespace.split(':');
  return `napum-company-vault-${companyId}-${userId}.json`;
}

export function companyObjectFilename(namespace: string, keyId: string, hash: string): string {
  requireNamespace(namespace);
  if (!/^[0-9a-f]{64}$/.test(keyId) || !/^[0-9a-f]{64}$/.test(hash)) throw new Error('암호화 원본 식별자가 올바르지 않습니다.');
  const [companyId, userId] = namespace.split(':');
  return `napum-vault-object-${companyId}-${userId}-${keyId}-${hash}.json`;
}

async function parseBackupFile(file: Pick<File, 'size' | 'text'>, maxBytes: number): Promise<unknown> {
  if (file.size > maxBytes) throw new Error('암호화 백업 파일이 허용 크기를 넘습니다.');
  try { return JSON.parse(await file.text()); }
  catch { throw new Error('암호화 백업 파일을 읽을 수 없습니다. 파일을 다시 확인해 주세요.'); }
}

export function backupReaderFromFiles(files: readonly File[], namespace: string): CompanyFolderBackupReader {
  requireNamespace(namespace);
  const byName = new Map<string, File>();
  for (const file of files) {
    if (byName.has(file.name)) throw new Error('같은 이름의 백업 파일이 중복 선택되었습니다.');
    byName.set(file.name, file);
  }
  const envelopeName = companyBackupFilename(namespace);
  return {
    readEnvelope: async () => {
      const file = byName.get(envelopeName);
      if (!file) throw new Error('이 계정의 회사 폴더 보관함 파일이 없습니다. 목록 파일과 원본 파일을 함께 선택해 주세요.');
      return parseBackupFile(file, MAX_ENVELOPE_BYTES);
    },
    readObject: async (keyId, hash) => {
      const file = byName.get(companyObjectFilename(namespace, keyId, hash));
      if (!file) throw new Error('회사 폴더 백업에 필요한 암호화 원본 파일이 빠졌습니다.');
      return parseBackupFile(file, MAX_OBJECT_BYTES);
    },
  };
}

export function backupReaderFromDirectory(handle: Pick<FileSystemDirectoryHandle, 'getFileHandle'>, namespace: string): CompanyFolderBackupReader {
  requireNamespace(namespace);
  async function read(filename: string, limit: number): Promise<unknown> {
    let file: File;
    try { file = await (await handle.getFileHandle(filename, { create: false })).getFile(); }
    catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') throw new Error(`회사 폴더에 필요한 암호화 백업 파일이 없습니다: ${filename}`);
      throw new Error('회사 폴더의 파일을 읽지 못했어요. 폴더 권한을 확인해 주세요.');
    }
    return parseBackupFile(file, limit);
  }
  return {
    readEnvelope: () => read(companyBackupFilename(namespace), MAX_ENVELOPE_BYTES),
    readObject: (keyId, hash) => read(companyObjectFilename(namespace, keyId, hash), MAX_OBJECT_BYTES),
  };
}

export async function pickCompanyFolderBackup(namespace: string): Promise<CompanyFolderBackupReader> {
  requireNamespace(namespace);
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) throw new Error('이 브라우저는 폴더 고르기를 지원하지 않아요. ‘백업 파일’로 가져와 주세요.');
  // Call the picker directly from the user's click or form submission.
  let handle: FileSystemDirectoryHandle;
  try { handle = await picker({ id: 'napum-company-vault-restore', mode: 'read' }); }
  catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('폴더 고르기를 취소했어요.');
    throw error;
  }
  return backupReaderFromDirectory(handle, namespace);
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('이 브라우저에서 회사 폴더 연결정보 저장소를 사용할 수 없습니다.'));
      return;
    }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'namespace' });
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onblocked = () => reject(new Error('다른 탭에서 회사 폴더 설정을 사용 중입니다. 해당 탭을 닫고 다시 시도해 주세요.'));
    request.onerror = () => reject(new Error('회사 폴더 연결정보를 열 수 없습니다.'));
  });
}

async function readConnection(namespace: string): Promise<StoredConnection | undefined> {
  requireNamespace(namespace);
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(namespace);
      request.onsuccess = () => resolve(request.result as StoredConnection | undefined);
      request.onerror = () => reject(new Error('회사 폴더 연결정보를 읽을 수 없습니다.'));
    });
  } finally { db.close(); }
}

async function writeConnection(connection: StoredConnection): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(connection);
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () => reject(new Error('회사 폴더 연결정보를 저장할 수 없습니다.'));
    });
  } finally { db.close(); }
}

async function removeConnection(namespace: string): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).delete(namespace);
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () => reject(new Error('회사 폴더 연결을 해제할 수 없습니다.'));
    });
  } finally { db.close(); }
}

async function permission(handle: PermissionDirectoryHandle, request: boolean): Promise<StoredPermission> {
  const options = { mode: 'readwrite' as const };
  if (handle.queryPermission) {
    const current = await handle.queryPermission(options);
    if (current === 'granted' || !request) return current;
  }
  if (request && handle.requestPermission) return handle.requestPermission(options);
  // Some valid directory handles (including origin-private test handles) do not
  // expose the permission helpers. Possession of the handle is the capability;
  // the actual write remains the final check and fails closed.
  return 'granted';
}

function statusOf(connection: StoredConnection, currentPermission: StoredPermission): CompanyFolderStatus {
  return {
    supported: companyFolderSupported(), connected: true, folderName: connection.folderName,
    filename: connection.filename, permission: currentPermission,
    lastBackupAt: connection.lastBackupAt, lastRevision: connection.lastRevision,
    lastEnvelopeHash: connection.lastEnvelopeHash,
    lastError: connection.lastError,
  };
}

function envelopeDetails(envelope: unknown): { serialized: string; revision: number } {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) throw new Error('암호화 보관함 형식이 올바르지 않습니다.');
  const revision = Reflect.get(envelope, 'revision');
  const format = Reflect.get(envelope, 'format');
  if (!['napum-vault-v1','napum-vault-v2'].includes(String(format)) || !Number.isSafeInteger(revision) || revision < 0) throw new Error('암호화 보관함 형식이 올바르지 않습니다.');
  const serialized = JSON.stringify(envelope);
  if (new TextEncoder().encode(serialized).length > MAX_ENVELOPE_BYTES) throw new Error('암호화 백업이 90MB를 넘습니다.');
  return { serialized, revision };
}

function objectDetails(object:unknown,namespace:string):{serialized:string;filename:string}{
  if(!object||typeof object!=='object'||Array.isArray(object))throw new Error('암호화 원본 형식이 올바르지 않습니다.');
  const [companyId]=namespace.split(':');const format=Reflect.get(object,'format');const objectCompanyId=Reflect.get(object,'companyId');
  const keyId=Reflect.get(object,'keyId');const hash=Reflect.get(object,'hash');
  if(format!=='napum-vault-object-v1'||objectCompanyId!==companyId||typeof keyId!=='string'||!/^[0-9a-f]{64}$/.test(keyId)||typeof hash!=='string'||!/^[0-9a-f]{64}$/.test(hash))throw new Error('암호화 원본 형식이 올바르지 않습니다.');
  const serialized=JSON.stringify(object);if(new TextEncoder().encode(serialized).length>MAX_OBJECT_BYTES)throw new Error('암호화 원본 파일이 허용 크기를 넘습니다.');
  return {serialized,filename:companyObjectFilename(namespace,keyId,hash)};
}

async function writeExact(handle:Pick<FileSystemDirectoryHandle,'getFileHandle'>,filename:string,serialized:string):Promise<void>{
  const fileHandle=await handle.getFileHandle(filename,{create:true});
  let current='';try{current=await (await fileHandle.getFile()).text();}catch{/* A newly created file can be empty or temporarily unreadable. */}
  if(current===serialized)return;
  const writable=await fileHandle.createWritable({keepExistingData:false});await writable.write(serialized);await writable.close();
  const saved=await (await fileHandle.getFile()).text();if(saved!==serialized)throw new Error('회사 폴더에 기록한 암호화 자료를 다시 확인하지 못했습니다.');
}

async function guardFolderRevision(
  handle: Pick<FileSystemDirectoryHandle, 'getFileHandle'>,
  filename: string,
  envelope: unknown,
  serialized: string,
  revision: number,
  expectedHash?: string,
): Promise<void> {
  let current: string;
  try {
    const file = await (await handle.getFileHandle(filename, { create: false })).getFile();
    if (file.size > MAX_ENVELOPE_BYTES) throw new Error('회사 폴더의 기존 백업이 너무 커서 덮어쓰지 않았습니다.');
    current = await file.text();
  }
  catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return;
    throw error;
  }
  if (!current || current === serialized) return;
  let previous: unknown;
  try { previous = JSON.parse(current); }
  catch { throw new Error('회사 폴더의 기존 백업을 읽을 수 없어 덮어쓰지 않았습니다.'); }
  const details = envelopeDetails(previous);
  if (Reflect.get(previous as object, 'companyId') !== Reflect.get(envelope as object, 'companyId')) {
    throw new Error('회사 폴더에 다른 회사의 백업이 있어서 저장하지 않았어요.');
  }
  if (details.revision >= revision) {
    throw new Error('회사 폴더에 같거나 더 최신 백업이 있어서 덮어쓰지 않았어요. 그 백업을 먼저 확인해 주세요.');
  }
  if (!expectedHash || await sha256Hex(new TextEncoder().encode(current)) !== expectedHash) {
    throw new Error('회사 폴더 백업이 다른 기기에서 변경됐거나 이어지는 사본인지 확인할 수 없습니다. 덮어쓰지 않았습니다. 별도의 빈 폴더에 백업해 주세요.');
  }
}

/** Exported separately so the exact-write check can be exercised with an in-memory directory in tests. */
export async function writeEncryptedEnvelope(
  handle: Pick<FileSystemDirectoryHandle, 'getFileHandle'>,
  filename: string,
  envelope: unknown,
  expectedHash?: string,
): Promise<number> {
  const { serialized, revision } = envelopeDetails(envelope);
  await guardFolderRevision(handle,filename,envelope,serialized,revision,expectedHash);
  await writeExact(handle,filename,serialized);
  return revision;
}

/** Objects are verified first and the manifest is committed last. An interrupted
 * copy therefore cannot point at a partially written new object set. */
export async function writeEncryptedVaultSet(
  handle:Pick<FileSystemDirectoryHandle,'getFileHandle'>,
  namespace:string,
  filename:string,
  envelope:unknown,
  objects:unknown[],
  expectedHash?:string,
):Promise<number>{
  requireNamespace(namespace);const details=envelopeDetails(envelope);
  if(Reflect.get(envelope as object,'format')!=='napum-vault-v2')throw new Error('분리 저장 보관함 형식이 올바르지 않습니다.');
  if(Reflect.get(envelope as object,'companyId')!==namespace.split(':')[0])throw new Error('다른 기업의 보관함은 회사 폴더에 저장하지 않습니다.');
  if(Reflect.get(envelope as object,'objectCount')!==objects.length)throw new Error('암호화 원본 개수가 목록과 다릅니다.');
  await guardFolderRevision(handle,filename,envelope,details.serialized,details.revision,expectedHash);
  for(const object of objects){const item=objectDetails(object,namespace);await writeExact(handle,item.filename,item.serialized);}
  await guardFolderRevision(handle,filename,envelope,details.serialized,details.revision,expectedHash);
  await writeExact(handle,filename,details.serialized);return details.revision;
}

/**
 * 장부 비밀번호를 바꾸면 원본이 새 키로 다시 봉인돼 파일 이름의 keyId 가 바뀐다. 예전 키 사본이 폴더에 남으면
 * 예전 비밀번호로 계속 열 수 있으므로, 새 목록을 기록한 뒤 이 사용자의 다른 keyId 원본 파일을 지운다.
 * 한 폴더에는 이어지는 사본 하나만 기록되므로(guardFolderRevision) 다른 keyId 파일은 쓰이지 않는 사본이다.
 */
export async function removeStaleKeyObjects(
  handle: Pick<FileSystemDirectoryHandle, 'removeEntry'> & { keys(): AsyncIterable<string> },
  namespace: string,
  keyId: string,
): Promise<number> {
  requireNamespace(namespace);
  if (!/^[0-9a-f]{64}$/.test(keyId)) throw new Error('암호화 원본 식별자가 올바르지 않습니다.');
  const [companyId, userId] = namespace.split(':');
  const prefix = `napum-vault-object-${companyId}-${userId}-`;
  const stale: string[] = [];
  for await (const name of handle.keys()) {
    const match = name.startsWith(prefix) ? /^([0-9a-f]{64})-[0-9a-f]{64}\.json$/.exec(name.slice(prefix.length)) : null;
    if (match && match[1] !== keyId) stale.push(name);
  }
  for (const name of stale) await handle.removeEntry(name);
  return stale.length;
}

async function writeConnectionEnvelope(connection: StoredConnection, envelope: unknown, objects?:unknown[], previousEnvelope?:unknown): Promise<CompanyFolderStatus> {
  const expectedHash=connection.lastEnvelopeHash??(previousEnvelope?await sha256Hex(new TextEncoder().encode(JSON.stringify(previousEnvelope))):undefined);
  const revision = objects
    ? await writeEncryptedVaultSet(connection.handle,connection.namespace,connection.filename,envelope,objects,expectedHash)
    : await writeEncryptedEnvelope(connection.handle, connection.filename, envelope,expectedHash);
  if (objects) {
    const keyId = Reflect.get(envelope as object, 'keyId');
    if (typeof keyId === 'string') {
      try { await removeStaleKeyObjects(connection.handle as unknown as Parameters<typeof removeStaleKeyObjects>[0], connection.namespace, keyId); }
      catch { throw new Error('새 백업은 기록했지만 예전 비밀번호로 열리는 사본을 지우지 못했어요. 회사 폴더 권한을 확인해 주세요.'); }
    }
  }
  const updated: StoredConnection = {
    ...connection, lastBackupAt: new Date().toISOString(), lastRevision: revision,
    lastEnvelopeHash: await sha256Hex(new TextEncoder().encode(JSON.stringify(envelope))), lastError: undefined,
  };
  await writeConnection(updated);
  return statusOf(updated, 'granted');
}

export async function getCompanyFolderStatus(namespace: string): Promise<CompanyFolderStatus> {
  if (!companyFolderSupported()) return { supported: false, connected: false, permission: 'unsupported' };
  const connection = await readConnection(namespace);
  if (!connection) return { supported: true, connected: false, permission: 'prompt' };
  try { return statusOf(connection, await permission(connection.handle, false)); }
  catch { return statusOf({ ...connection, lastError: '폴더 권한을 확인하지 못했어요.' }, 'prompt'); }
}

export async function connectCompanyFolder(namespace: string, envelope?: unknown, objects?:unknown[]): Promise<CompanyFolderStatus> {
  requireNamespace(namespace);
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) throw new Error('이 브라우저는 회사 폴더 연결을 지원하지 않아요. 백업 파일을 받아 두세요.');
  const handle = await picker({ id: 'napum-company-vault', mode: 'readwrite' });
  const currentPermission = await permission(handle, true);
  if (currentPermission !== 'granted') throw new Error('고른 폴더에 저장하려면 권한을 허용해 주세요.');
  const connection: StoredConnection = {
    namespace, handle, folderName: handle.name, filename: companyBackupFilename(namespace),
  };
  await writeConnection(connection);
  return envelope === undefined ? statusOf(connection, currentPermission) : writeConnectionEnvelope(connection, envelope, objects);
}

export async function authorizeCompanyFolder(namespace: string, envelope?: unknown, objects?:unknown[]): Promise<CompanyFolderStatus> {
  const connection = await readConnection(namespace);
  if (!connection) return connectCompanyFolder(namespace, envelope);
  const currentPermission = await permission(connection.handle, true);
  if (currentPermission !== 'granted') throw new Error('폴더 저장 권한을 허용하지 않았어요.');
  return envelope === undefined ? statusOf(connection, currentPermission) : writeConnectionEnvelope(connection, envelope, objects);
}

export async function disconnectCompanyFolder(namespace: string): Promise<void> {
  requireNamespace(namespace);
  await removeConnection(namespace);
}

/** Best-effort mirror: a folder problem must never roll back the local encrypted save. */
export async function mirrorEnvelopeToCompanyFolder(namespace: string, envelope: unknown): Promise<MirrorResult> {
  if (!companyFolderSupported()) return { state: 'not_configured' };
  const connection = await readConnection(namespace);
  if (!connection) return { state: 'not_configured' };
  try {
    const currentPermission = await permission(connection.handle, false);
    if (currentPermission !== 'granted') return { state: 'permission_required', status: statusOf(connection, currentPermission) };
    return { state: 'saved', status: await writeConnectionEnvelope(connection, envelope) };
  } catch (error) {
    const failed = { ...connection, lastError: error instanceof Error ? error.message.slice(0, 300) : '회사 폴더에 저장하지 못했어요.' };
    try { await writeConnection(failed); } catch { /* Preserve the original local save even if status recording fails. */ }
    return { state: 'failed', status: statusOf(failed, 'prompt') };
  }
}

/** Best-effort incremental mirror for v2. Existing identical object files are
 * not rewritten; the encrypted manifest is always written last. */
export async function mirrorEncryptedVaultToCompanyFolder(namespace:string,envelope:unknown,objects:unknown[],previousEnvelope?:unknown):Promise<MirrorResult>{
  if(!companyFolderSupported())return {state:'not_configured'};
  const connection=await readConnection(namespace);if(!connection)return {state:'not_configured'};
  try{
    const currentPermission=await permission(connection.handle,false);
    if(currentPermission!=='granted')return {state:'permission_required',status:statusOf(connection,currentPermission)};
    return {state:'saved',status:await writeConnectionEnvelope(connection,envelope,objects,previousEnvelope)};
  }catch(error){
    const failed={...connection,lastError:error instanceof Error?error.message.slice(0,300):'회사 폴더에 저장하지 못했어요.'};
    try{await writeConnection(failed);}catch{/* Preserve the original local save even if status recording fails. */}
    return {state:'failed',status:statusOf(failed,'prompt')};
  }
}
