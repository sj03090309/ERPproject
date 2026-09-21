'use client';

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
  lastError?: string;
}

export type MirrorResult =
  | { state: 'not_configured' }
  | { state: 'saved'; status: CompanyFolderStatus }
  | { state: 'permission_required'; status: CompanyFolderStatus }
  | { state: 'failed'; status: CompanyFolderStatus };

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
  const [companyId,userId]=namespace.split(':');const format=Reflect.get(object,'format');const objectCompanyId=Reflect.get(object,'companyId');
  const keyId=Reflect.get(object,'keyId');const hash=Reflect.get(object,'hash');
  if(format!=='napum-vault-object-v1'||objectCompanyId!==companyId||typeof keyId!=='string'||!/^[0-9a-f]{64}$/.test(keyId)||typeof hash!=='string'||!/^[0-9a-f]{64}$/.test(hash))throw new Error('암호화 원본 형식이 올바르지 않습니다.');
  const serialized=JSON.stringify(object);if(new TextEncoder().encode(serialized).length>MAX_OBJECT_BYTES)throw new Error('암호화 원본 파일이 허용 크기를 넘습니다.');
  return {serialized,filename:`napum-vault-object-${companyId}-${userId}-${keyId}-${hash}.json`};
}

async function writeExact(handle:Pick<FileSystemDirectoryHandle,'getFileHandle'>,filename:string,serialized:string):Promise<void>{
  const fileHandle=await handle.getFileHandle(filename,{create:true});
  let current='';try{current=await (await fileHandle.getFile()).text();}catch{/* A newly created file can be empty or temporarily unreadable. */}
  if(current===serialized)return;
  const writable=await fileHandle.createWritable({keepExistingData:false});await writable.write(serialized);await writable.close();
  const saved=await (await fileHandle.getFile()).text();if(saved!==serialized)throw new Error('회사 폴더에 기록한 암호화 자료를 다시 확인하지 못했습니다.');
}

/** Exported separately so the exact-write check can be exercised with an in-memory directory in tests. */
export async function writeEncryptedEnvelope(
  handle: Pick<FileSystemDirectoryHandle, 'getFileHandle'>,
  filename: string,
  envelope: unknown,
): Promise<number> {
  const { serialized, revision } = envelopeDetails(envelope);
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
):Promise<number>{
  requireNamespace(namespace);const details=envelopeDetails(envelope);
  if(Reflect.get(envelope as object,'format')!=='napum-vault-v2')throw new Error('분리 저장 보관함 형식이 올바르지 않습니다.');
  for(const object of objects){const item=objectDetails(object,namespace);await writeExact(handle,item.filename,item.serialized);}
  await writeExact(handle,filename,details.serialized);return details.revision;
}

async function writeConnectionEnvelope(connection: StoredConnection, envelope: unknown, objects?:unknown[]): Promise<CompanyFolderStatus> {
  const revision = objects
    ? await writeEncryptedVaultSet(connection.handle,connection.namespace,connection.filename,envelope,objects)
    : await writeEncryptedEnvelope(connection.handle, connection.filename, envelope);
  const updated: StoredConnection = {
    ...connection, lastBackupAt: new Date().toISOString(), lastRevision: revision, lastError: undefined,
  };
  await writeConnection(updated);
  return statusOf(updated, 'granted');
}

export async function getCompanyFolderStatus(namespace: string): Promise<CompanyFolderStatus> {
  if (!companyFolderSupported()) return { supported: false, connected: false, permission: 'unsupported' };
  const connection = await readConnection(namespace);
  if (!connection) return { supported: true, connected: false, permission: 'prompt' };
  try { return statusOf(connection, await permission(connection.handle, false)); }
  catch { return statusOf({ ...connection, lastError: '폴더 권한을 확인하지 못했습니다.' }, 'prompt'); }
}

export async function connectCompanyFolder(namespace: string, envelope?: unknown, objects?:unknown[]): Promise<CompanyFolderStatus> {
  requireNamespace(namespace);
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) throw new Error('이 브라우저는 회사 폴더 연결을 지원하지 않습니다. 암호화 백업 파일을 이용해 주세요.');
  const handle = await picker({ id: 'napum-company-vault', mode: 'readwrite' });
  const currentPermission = await permission(handle, true);
  if (currentPermission !== 'granted') throw new Error('선택한 회사 폴더에 저장할 권한이 필요합니다.');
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
  if (currentPermission !== 'granted') throw new Error('회사 폴더 저장 권한이 허용되지 않았습니다.');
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
    const failed = { ...connection, lastError: error instanceof Error ? error.message.slice(0, 300) : '회사 폴더에 저장하지 못했습니다.' };
    try { await writeConnection(failed); } catch { /* Preserve the original local save even if status recording fails. */ }
    return { state: 'failed', status: statusOf(failed, 'prompt') };
  }
}

/** Best-effort incremental mirror for v2. Existing identical object files are
 * not rewritten; the encrypted manifest is always written last. */
export async function mirrorEncryptedVaultToCompanyFolder(namespace:string,envelope:unknown,objects:unknown[]):Promise<MirrorResult>{
  if(!companyFolderSupported())return {state:'not_configured'};
  const connection=await readConnection(namespace);if(!connection)return {state:'not_configured'};
  try{
    const currentPermission=await permission(connection.handle,false);
    if(currentPermission!=='granted')return {state:'permission_required',status:statusOf(connection,currentPermission)};
    return {state:'saved',status:await writeConnectionEnvelope(connection,envelope,objects)};
  }catch(error){
    const failed={...connection,lastError:error instanceof Error?error.message.slice(0,300):'회사 폴더에 저장하지 못했습니다.'};
    try{await writeConnection(failed);}catch{/* Preserve the original local save even if status recording fails. */}
    return {state:'failed',status:statusOf(failed,'prompt')};
  }
}
