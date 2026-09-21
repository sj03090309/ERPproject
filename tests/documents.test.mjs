import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { zipSync,strToU8 } from 'fflate';
import { inspectDocument,MAX_FILE_BYTES } from '../lib/local/documents.ts';
import { readAttachment,readAttachments,mergeAttachments,verifiedAttachmentBytes,matchesOriginal,createVault,sealVault,openVault } from '../lib/local/vault.ts';
import { pdfBytes,officeBytes,hwpxBytes,compoundBytes } from './helpers/documents.mjs';

test('document formats are checked locally without trusting MIME or converting bytes',async()=>{
  for(const [name,bytes] of [['계약서.pdf',pdfBytes],['납품.xlsx',officeBytes()],['수정.DOCX',officeBytes('docx')],
    ['거래.hwpx',hwpxBytes],['구형.hwp',compoundBytes()],['구형.xls',compoundBytes()],['문서.doc',compoundBytes()]]) {
    const file=await readAttachment(new File([bytes],name,{type:'text/html'}));
    assert.notEqual(file.type,'text/html');assert.equal(file.name,name);
    assert.equal(file.size,bytes.length);assert.ok(file.registeredAt);
    assert.deepEqual(Buffer.from(await verifiedAttachmentBytes(file)),Buffer.from(bytes));
    assert.equal(await matchesOriginal(file,new File([bytes],'다른이름.bin')),true);
    assert.equal(await matchesOriginal(file,new File([Buffer.concat([bytes,Buffer.from('edited')])],name)),false);
  }
});

test('renamed executables, wrong packages, ambiguous names and oversized batches fail closed',async()=>{
  for(const [name,bytes] of [['report.pdf',Buffer.from('MZ-not-a-PDF')],['invoice.xlsx',officeBytes('docx')],
    ['invoice.hwpx',officeBytes()],['file.exe',pdfBytes],['bad\u202epdf.exe.pdf',pdfBytes],['dir/file.pdf',pdfBytes],
    ['bad:stream.pdf',pdfBytes],['empty.pdf',Buffer.alloc(0)],['large.pdf',new Uint8Array(MAX_FILE_BYTES+1)],
    ['truncated.xlsx',Buffer.from('PK\x03\x04')],['traversal.xlsx',officeBytes('xlsx',{'../payload':strToU8('test')})]]) {
    assert.throws(()=>inspectDocument(name,bytes),name);
  }
  const tooMany=Object.fromEntries(Array.from({length:2049},(_,i)=>[`part${i}`,strToU8('x')]));
  assert.throws(()=>inspectDocument('too-many.xlsx',officeBytes('xlsx',tooMany)));
  const bomb=officeBytes('xlsx',{'large.xml':new Uint8Array(129*1024*1024)});
  assert.throws(()=>inspectDocument('expanded.xlsx',bomb));
  const file=new File([pdfBytes],'document.pdf');
  await assert.rejects(()=>readAttachments(Array(21).fill(file)));
  await assert.rejects(()=>readAttachments([file,new File(['invalid'],'fake.pdf')]));
  assert.throws(()=>inspectDocument('empty.xlsx',zipSync({})));
});

test('encrypted document roundtrip preserves originals and rejects mismatches before release',async()=>{
  const file=await readAttachment(new File([pdfBytes],'original.pdf'));
  const same=await readAttachment(new File([pdfBytes],'renamed.pdf'));
  const changed=await readAttachment(new File([Buffer.concat([pdfBytes,Buffer.from('new-version')])],'original.pdf'));
  const files=mergeAttachments([file],[same,changed]);
  assert.equal(files.length,2);assert.equal(files[0].id,file.id);assert.equal(files[1].name,file.name);
  const v=await createVault(randomUUID(),'a-document-test-passphrase');v.data.documents=files;
  const envelope=await sealVault(v.data,v.key,v.envelope.salt,1);
  assert.ok(!JSON.stringify(envelope).includes('original.pdf'));
  const restored=await openVault(envelope,v.data.companyId,'a-document-test-passphrase');
  assert.deepEqual(Buffer.from(await verifiedAttachmentBytes(restored.data.documents[0])),pdfBytes);
  await assert.rejects(()=>verifiedAttachmentBytes({...file,bytes:Buffer.from('changed').toString('base64')}));
  await assert.rejects(()=>verifiedAttachmentBytes({...file,size:file.size+1}));
  v.data.documents=[{...file,hash:'0'.repeat(64)}];
  const inconsistent=await sealVault(v.data,v.key,v.envelope.salt,2);
  await assert.rejects(()=>openVault(inconsistent,v.data.companyId,'a-document-test-passphrase'));
});
