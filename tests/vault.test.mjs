import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import 'fake-indexeddb/auto';
import { changeVaultPassphrase,createVault,openVault,openStoredVault,openVaultBackup,openVaultBackupSelection,openVaultFolderBackup,sealVault,saveEnvelope,saveStoredVault,loadEnvelope,exportVaultBackup,readAttachment,publicRecord,verifyAttachments } from '../lib/local/vault.ts';
import { recordSchema,multiplyMoney,formatRecordAmount } from '../lib/security/workspace.ts';
import { GATEWAY_HEALTH_TIMEOUT_MS,trustedGatewayUrl,trustedSiteOrigin,contentSecurityPolicy } from '../lib/security/policy.ts';
import { backupReaderFromDirectory,companyBackupFilename,companyObjectFilename,removeStaleKeyObjects,writeEncryptedEnvelope,writeEncryptedVaultSet } from '../lib/local/company-folder.ts';
import { pdfBytes } from './helpers/documents.mjs';

test('encrypted local storage, restore, authentication, tenant binding and tamper resistance',async()=>{
  const company=randomUUID(), password='a-long-test-passphrase-984!';
  const v=await createVault(company,password);
  v.data.items.push({id:randomUUID(),name:'secret-widget',code:'private-price-code',unit:'EA',spec:'secret-spec'});
  const envelope=await sealVault(v.data,v.key,v.envelope.salt,1);
  const serialized=JSON.stringify(envelope);
  for(const text of ['secret-widget','private-price-code','secret-spec',password])assert.ok(!serialized.includes(text));
  assert.equal(v.key.extractable,false);
  assert.deepEqual((await openVault(JSON.parse(serialized),company,password)).data,v.data);
  await assert.rejects(()=>openVault(envelope,randomUUID(),password));
  await assert.rejects(()=>openVault(envelope,company,'different-long-password'));
  await assert.rejects(()=>openVault({...envelope,revision:2},company,password));
  await assert.rejects(()=>openVault({...envelope,ciphertext:'AAAA'+envelope.ciphertext.slice(4)},company,password));
  const ns=company+':user';
  await saveEnvelope(ns,envelope,null);
  assert.deepEqual(await loadEnvelope(ns),envelope);
  await assert.rejects(()=>saveEnvelope(ns,envelope,null));
  const next=await sealVault(v.data,v.key,v.envelope.salt,2);
  const concurrent=await Promise.allSettled([saveEnvelope(ns,next,1),saveEnvelope(ns,next,1)]);
  assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await loadEnvelope(ns)).revision,2);
});

test('company folder receives only the exact encrypted envelope and verifies the saved bytes',async()=>{
  const company=randomUUID(),user=randomUUID();
  const vault=await createVault(company,'a-company-folder-passphrase-2026!');
  vault.data.items.push({id:randomUUID(),name:'never-write-this-plaintext',code:'PRIVATE',unit:'EA',spec:''});
  const envelope=await sealVault(vault.data,vault.key,vault.envelope.salt,1);
  let saved='';let savedName='';
  const directory={getFileHandle:async(name,options)=>{
    savedName=name;assert.ok(options.create===true||options.create===false);
    return {createWritable:async()=>({write:async value=>{saved=String(value);},close:async()=>{}}),getFile:async()=>({size:saved.length,text:async()=>saved})};
  }};
  const filename=companyBackupFilename(`${company}:${user}`);
  assert.equal(await writeEncryptedEnvelope(directory,filename,envelope),1);
  assert.equal(savedName,filename);assert.deepEqual(JSON.parse(saved),envelope);
  assert.ok(!saved.includes('never-write-this-plaintext'));
  await assert.rejects(()=>writeEncryptedEnvelope({getFileHandle:async()=>({createWritable:async()=>({write:async()=>{},close:async()=>{}}),getFile:async()=>({text:async()=>'changed'})})},filename,envelope));
  assert.throws(()=>companyBackupFilename('../outside'));
});

test('v2 stores encrypted originals separately, reuses unchanged objects and restores v1 and v2 backups',async()=>{
  const company=randomUUID(),user=randomUUID(),namespace=`${company}:${user}`,password='a-v2-storage-passphrase-2026!';
  const initial=await createVault(company,password);
  const original=await readAttachment(new File([pdfBytes],'private-contract.pdf'));
  const first=await saveStoredVault(namespace,{...initial.data,documents:[original]},initial,null);
  assert.equal(first.vault.envelope.format,'napum-vault-v2');assert.equal(first.vault.envelope.revision,0);
  const stored=await loadEnvelope(namespace);assert.equal(stored.format,'napum-vault-v2');
  const serializedManifest=JSON.stringify(stored);
  assert.ok(!serializedManifest.includes('private-contract.pdf'));assert.ok(!serializedManifest.includes(original.bytes));
  const firstBundle=JSON.parse(await (await exportVaultBackup(namespace)).text());
  assert.equal(firstBundle.format,'napum-vault-backup-v2');assert.equal(firstBundle.objects.length,1);
  const firstCiphertext=firstBundle.objects[0].ciphertext;
  assert.deepEqual((await openStoredVault(namespace,company,password)).data.documents,[original]);
  assert.deepEqual((await openVaultBackup(firstBundle,company,password)).data.documents,[original]);

  const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('napum-device-vault',3);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  await new Promise((resolve,reject)=>{const tx=db.transaction('objects','readwrite');tx.objectStore('objects').put({...firstBundle.objects[0],ciphertext:'AAAA'+firstCiphertext.slice(4)},`${namespace}:${stored.keyId}:${original.hash}`);tx.oncomplete=resolve;tx.onerror=reject;});db.close();
  await assert.rejects(()=>openStoredVault(namespace,company,password));
  const repaired=await saveStoredVault(namespace,first.vault.data,first.vault,0,{rewriteObjects:true});
  assert.deepEqual((await openStoredVault(namespace,company,password)).data.documents,[original]);
  const repairedCiphertext=JSON.parse(await (await exportVaultBackup(namespace)).text()).objects[0].ciphertext;

  const changed={...repaired.vault.data,items:[{id:randomUUID(),name:'metadata only',code:'M1',unit:'EA',spec:''}]};
  const second=await saveStoredVault(namespace,changed,repaired.vault,1);
  const secondBundle=JSON.parse(await (await exportVaultBackup(namespace)).text());
  assert.equal(secondBundle.objects.length,1);assert.equal(secondBundle.objects[0].ciphertext,repairedCiphertext);
  await assert.rejects(()=>openVaultBackup({...secondBundle,objects:[{...secondBundle.objects[0],ciphertext:'AAAA'+secondBundle.objects[0].ciphertext.slice(4)}]},company,password));
  await assert.rejects(()=>openVaultBackup({...secondBundle,objects:[]},company,password));

  const third=await saveStoredVault(namespace,{...second.vault.data,documents:[]},second.vault,2);
  assert.equal(third.vault.envelope.objectCount,0);
  assert.equal(JSON.parse(await (await exportVaultBackup(namespace)).text()).objects.length,0);

  const legacyNamespace=`${randomUUID()}:${randomUUID()}`;const legacy=await createVault(company,password);
  const legacyEnvelope=await sealVault(legacy.data,legacy.key,legacy.envelope.salt,0);await saveEnvelope(legacyNamespace,legacyEnvelope,null);
  const openedLegacy=await openStoredVault(legacyNamespace,company,password);
  const migrated=await saveStoredVault(legacyNamespace,openedLegacy.data,openedLegacy,0);
  assert.equal(migrated.vault.envelope.format,'napum-vault-v2');assert.equal(migrated.vault.envelope.revision,1);
});

test('company folder v2 writes immutable key-generation objects before the manifest and skips identical bytes',async()=>{
  const company=randomUUID(),user=randomUUID(),namespace=`${company}:${user}`,filename=companyBackupFilename(namespace);
  const keyId='a'.repeat(64),hash='b'.repeat(64),files=new Map(),writes=[];
  const directory={getFileHandle:async(name)=>({
    createWritable:async()=>({write:async value=>{files.set(name,String(value));writes.push(name);},close:async()=>{}}),
    getFile:async()=>({text:async()=>files.get(name)??''}),
  })};
  const envelope={format:'napum-vault-v2',companyId:company,revision:7,salt:'unused',keyId,iv:'unused',ciphertext:'opaque',iterations:600000,objectCount:1};
  const object={format:'napum-vault-object-v1',companyId:company,keyId,hash,size:4,iv:'unused',ciphertext:'opaque'};
  assert.equal(await writeEncryptedVaultSet(directory,namespace,filename,envelope,[object]),7);
  assert.equal(writes.length,2);assert.match(writes[0],new RegExp(`${keyId}-${hash}\\.json$`));assert.equal(writes[1],filename);
  await writeEncryptedVaultSet(directory,namespace,filename,envelope,[object]);assert.equal(writes.length,2);
  await assert.rejects(()=>writeEncryptedVaultSet(directory,namespace,filename,envelope,[{...object,companyId:randomUUID()}]));
  await assert.rejects(()=>writeEncryptedVaultSet(directory,namespace,filename,{...envelope,ciphertext:'different'},[object]),/같거나 더 최신/);
  await assert.rejects(()=>writeEncryptedVaultSet(directory,namespace,filename,{...envelope,revision:6},[object]),/같거나 더 최신/);
  assert.equal(JSON.parse(files.get(filename)).revision,7);
  const priorHash=createHash('sha256').update(JSON.stringify(envelope)).digest('hex');
  const next={...envelope,revision:8,ciphertext:'next-branch'};
  await writeEncryptedVaultSet(directory,namespace,filename,next,[object],priorHash);
  files.set(filename,JSON.stringify({...next,revision:9,ciphertext:'other-device'}));
  const nextHash=createHash('sha256').update(JSON.stringify(next)).digest('hex');
  await assert.rejects(()=>writeEncryptedVaultSet(directory,namespace,filename,{...next,revision:10},[object],nextHash),/다른 기기에서 변경/);
  assert.equal(JSON.parse(files.get(filename)).ciphertext,'other-device');
});

test('company folder and selected split files restore the exact encrypted originals without modifying local data on failure',async()=>{
  const company=randomUUID(),user=randomUUID(),namespace=`${company}:${user}`,password='a-folder-recovery-passphrase-2026!';
  const initial=await createVault(company,password);
  const original=await readAttachment(new File([pdfBytes],'delivery-original.pdf'));
  const saved=await saveStoredVault(namespace,{...initial.data,documents:[original]},initial,null);
  const bundle=JSON.parse(await (await exportVaultBackup(namespace)).text());
  const filename=companyBackupFilename(namespace),files=new Map();
  const directory={getFileHandle:async(name,options)=>{
    if(options?.create===false&&!files.has(name))throw new DOMException('missing','NotFoundError');
    return {createWritable:async()=>({write:async value=>{files.set(name,String(value));},close:async()=>{}}),getFile:async()=>({size:(files.get(name)??'').length,text:async()=>files.get(name)??''})};
  }};
  await writeEncryptedVaultSet(directory,namespace,filename,bundle.envelope,bundle.objects);
  const reader=backupReaderFromDirectory(directory,namespace);
  assert.deepEqual((await openVaultFolderBackup(reader,company,password)).data.documents,[original]);
  const selected=[...files].map(([name,contents])=>new File([contents],name,{type:'application/json'}));
  assert.deepEqual((await openVaultBackupSelection(selected,namespace,company,password)).data.documents,[original]);
  assert.deepEqual((await openVaultBackupSelection([new File([JSON.stringify(bundle)],'portable.json')],namespace,company,password)).data.documents,[original]);
  const missing=selected.filter(file=>file.name===filename);
  await assert.rejects(()=>openVaultBackupSelection(missing,namespace,company,password),/원본 파일이 빠졌습니다/);
  await assert.rejects(()=>openVaultFolderBackup(reader,randomUUID(),password),/다른 기업/);
  await assert.rejects(()=>openVaultFolderBackup(reader,company,'wrong-long-passphrase-2026!'),/장부 비밀번호가 맞지 않거나/);
  const objectName=companyObjectFilename(namespace,bundle.envelope.keyId,original.hash);
  files.set(objectName,JSON.stringify({...bundle.objects[0],ciphertext:'AAAA'+bundle.objects[0].ciphertext.slice(4)}));
  await assert.rejects(()=>openVaultFolderBackup(reader,company,password),/백업 파일이 손상/);
  assert.deepEqual((await openStoredVault(namespace,company,password)).data.documents,[original]);
  const target=`${company}:${randomUUID()}`;
  const restored=await saveStoredVault(target,saved.vault.data,saved.vault,null,{rewriteObjects:true,skipMirror:true,minimumRevision:saved.vault.envelope.revision+1});
  assert.equal(restored.vault.envelope.revision,saved.vault.envelope.revision+1);
  assert.deepEqual((await openStoredVault(target,company,password)).data.documents,[original]);
});

test('public commitment sends only allowlisted data and detects local changes',async()=>{
  const v=await createVault(randomUUID(),'a-long-test-passphrase-984!');
  const item={id:randomUUID(),name:'sensitive-item',code:'code',unit:'EA',spec:'spec'};
  const partner={id:randomUUID(),name:'local-company-name',businessNumber:'9992223331',contact:'private@example.test',terms:'secret contract'};
  v.data.items.push(item);v.data.partners.push(partner);
  const tx={id:randomUUID(),itemId:item.id,partnerId:partner.id,kind:'outbound',quantity:'3.1234',unitPrice:'7.4567',date:'2026-09-20',dueDate:'2026-10-20',memo:'secret memo',reason:'',previousId:null,reasonCode:'initial',nonce:'random-commitment-nonce-with-32-bytes',attachments:[],createdAt:'2026-09-20T00:00:00.000Z',published:false};
  const dto=await publicRecord(v.data,tx);
  recordSchema.parse(dto);
  for(const value of [item.name,item.id,partner.id,partner.contact,partner.terms,tx.quantity,tx.unitPrice,tx.memo,tx.nonce])assert.ok(!JSON.stringify(dto).includes(value));
  assert.notEqual((await publicRecord(v.data,{...tx,memo:'changed'})).documentHash,dto.documentHash);
  assert.notEqual((await publicRecord(v.data,{...tx,nonce:'another-nonce-with-more-than-32-bytes'})).documentHash,dto.documentHash);
  assert.equal((await publicRecord(v.data,{...tx,published:true})).documentHash,dto.documentHash);
  assert.throws(()=>recordSchema.parse({...dto,unitPrice:'secret'}));
  await verifyAttachments(v.data);
  v.data.documents.push({id:randomUUID(),name:'bad',type:'text/plain',bytes:'dGVzdA==',hash:'0'.repeat(64)});
  await assert.rejects(()=>verifyAttachments(v.data));
});

test('exact fixed point money and browser trust boundaries',()=>{
  assert.equal(formatRecordAmount('12345678901234567890.6789'),'12,345,678,901,234,567,890.6789원');
  assert.equal(formatRecordAmount('0.0000'),'0원');
  assert.equal(multiplyMoney('0.1','0.2'),'0.0200');
  assert.equal(multiplyMoney('999999999999999','1.0001'),'1000099999999998.9999');
  assert.throws(()=>multiplyMoney('1e3','1'));assert.throws(()=>multiplyMoney('-1','1'));assert.throws(()=>multiplyMoney('1.00001','1'));
  assert.equal(trustedSiteOrigin('https://ledger.example/'),'https://ledger.example');
  assert.throws(()=>trustedSiteOrigin(undefined));assert.throws(()=>trustedSiteOrigin('https://evil.test/path'));
  assert.throws(()=>trustedSiteOrigin('https://user:pass@host.test'));assert.throws(()=>trustedSiteOrigin('http://host.test'));
  assert.equal(trustedGatewayUrl('https://gateway.internal/').origin,'https://gateway.internal');
  assert.ok(GATEWAY_HEALTH_TIMEOUT_MS>=5_000 && GATEWAY_HEALTH_TIMEOUT_MS<14_000,'Readiness must allow a container cold start but remain bounded below business requests');
  assert.equal(trustedGatewayUrl('http://security-gateway:8081/',false,'security-gateway').origin,'http://security-gateway:8081');
  assert.throws(()=>trustedGatewayUrl('http://security-gateway:8081/'));
  assert.throws(()=>trustedGatewayUrl('http://other:8081/',false,'security-gateway'));
  assert.throws(()=>trustedGatewayUrl('https://user:pass@gateway.internal/'));
  const csp=contentSecurityPolicy('test-nonce','https://test.supabase.co',false);
  const script=csp.split(';').find(s=>s.includes('script-src'));
  assert.ok(script.includes("'nonce-test-nonce'"));assert.ok(!script.includes('unsafe-inline'));assert.ok(!script.includes('unsafe-eval'));
  assert.ok(csp.includes("frame-ancestors 'none'"));assert.ok(csp.includes("frame-src 'none'"));
  assert.ok(csp.includes("script-src-attr 'none'"));assert.ok(csp.includes('https://test.supabase.co'));
});

test('legacy import preserves private masters, precise values and repeat-import stability',async()=>{
  const {projectLegacy,scaledQuantity}=await import('../lib/local/vault.ts');
  const v=await createVault(randomUUID(),'a-long-test-passphrase-984!');
  const item=randomUUID(),partner=randomUUID(),tx=randomUUID();
  const legacy={companyId:v.data.companyId,items:[{id:item,name:'Old name',item_code:'OLD',unit:'EA',spec:null}],
    partners:[{id:partner,name:'Old customer',business_registration_number:null,contact_name:'Contact',payment_method:'cash',payment_term_days:30}],
    transactions:[{id:tx,item_id:item,partner_id:null,transaction_type:'adjustment',quantity:'-1.5000',unit_price:'0.0000',transaction_date:'2026-09-20',created_at:'2026-09-20T00:00:00Z'}]};
  const imported=projectLegacy(v.data,legacy);
  assert.equal(imported.items[0].name,'Old name');assert.equal(imported.transactions[0].quantity,'-1.5000');
  assert.equal(imported.partners[0].businessNumber,'');assert.equal(scaledQuantity('-1.5000'),-15000n);
  assert.deepEqual(projectLegacy(imported,legacy),imported);
  await assert.rejects(()=>publicRecord(imported,imported.transactions[0]));
});

test('장부 비밀번호 바꾸기: 새 키로 모두 다시 봉인하고 예전 키 사본을 남기지 않는다',async()=>{
  const company=randomUUID(),user=randomUUID(),namespace=`${company}:${user}`,oldPass='old-ledger-passphrase-2026!',newPass='new-ledger-passphrase-2026!';
  const initial=await createVault(company,oldPass);
  const original=await readAttachment(new File([pdfBytes],'private-contract.pdf'));
  const first=await saveStoredVault(namespace,{...initial.data,documents:[original]},initial,null);
  const oldKeyId=first.vault.envelope.keyId;

  // 지금 비밀번호가 틀리면 아무것도 바꾸지 않는다.
  await assert.rejects(()=>changeVaultPassphrase(namespace,first.vault,'wrong-ledger-passphrase-2026',newPass),/지금 장부 비밀번호가 맞지 않아요/);
  await assert.rejects(()=>changeVaultPassphrase(namespace,first.vault,oldPass,oldPass),/지금과 다른 비밀번호/);
  assert.equal((await loadEnvelope(namespace)).keyId,oldKeyId);

  const changed=await changeVaultPassphrase(namespace,first.vault,oldPass,newPass);
  const stored=await loadEnvelope(namespace);
  assert.notEqual(stored.keyId,oldKeyId);assert.equal(stored.revision,1);
  assert.ok(changed.vault.data.activity.some(entry=>entry.action==='vault.passphrase_changed'));
  await assert.rejects(()=>openStoredVault(namespace,company,oldPass));
  assert.deepEqual((await openStoredVault(namespace,company,newPass)).data.documents,[original]);

  // 기기 저장소에는 새 키로 봉인한 원본만 남는다.
  const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('napum-device-vault',3);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  const keys=await new Promise((resolve,reject)=>{const request=db.transaction('objects','readonly').objectStore('objects').getAllKeys(IDBKeyRange.bound(`${namespace}:`,`${namespace}:￿`));request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});db.close();
  assert.deepEqual(keys,[`${namespace}:${stored.keyId}:${original.hash}`]);
  const bundle=JSON.parse(await (await exportVaultBackup(namespace)).text());
  await assert.rejects(()=>openVaultBackup(bundle,company,oldPass));
  assert.deepEqual((await openVaultBackup(bundle,company,newPass)).data.documents,[original]);
});

test('회사 폴더: 이 사용자의 다른 키 원본만 지우고 현재 키·다른 사용자 파일은 둔다',async()=>{
  const company=randomUUID(),user=randomUUID(),other=randomUUID(),namespace=`${company}:${user}`;
  const keep='a'.repeat(64),old='b'.repeat(64),hash='c'.repeat(64);
  const names=new Set([
    companyObjectFilename(namespace,keep,hash),companyObjectFilename(namespace,old,hash),companyObjectFilename(namespace,old,'d'.repeat(64)),
    companyObjectFilename(`${company}:${other}`,old,hash),companyBackupFilename(namespace),'unrelated.txt',
  ]);
  const removed=[];
  const directory={keys:async function*(){yield* [...names];},removeEntry:async name=>{removed.push(name);names.delete(name);}};
  assert.equal(await removeStaleKeyObjects(directory,namespace,keep),2);
  assert.deepEqual(removed.sort(),[companyObjectFilename(namespace,old,hash),companyObjectFilename(namespace,old,'d'.repeat(64))].sort());
  assert.ok(names.has(companyObjectFilename(namespace,keep,hash))&&names.has(companyObjectFilename(`${company}:${other}`,old,hash))&&names.has(companyBackupFilename(namespace)));
  await assert.rejects(()=>removeStaleKeyObjects(directory,namespace,'not-a-key'));
});
