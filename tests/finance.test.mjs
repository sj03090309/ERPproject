import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {unzipSync} from 'fflate';
import {activeGrant,financingPackage,receivableReadiness,sumRecordAmounts} from '../lib/security/finance.ts';
import {createFinancingSubmissionArchive} from '../lib/security/financing-submission.ts';

const supplier=randomUUID(),buyer=randomUUID(),bank=randomUUID();
const event={id:randomUUID(),supplier_id:supplier,buyer_id:buyer,supplier_number:'8881112222',buyer_number:'9992223331',amount:'99999999999999999999.9999',delivered_on:'2026-09-20',due_on:'2026-10-20',previous_id:null,reason_code:'initial',document_hash:'a'.repeat(64),evidence_hashes:['b'.repeat(64)],created_by:randomUUID(),created_at:'2026-09-20T00:00:00.000Z',event_hash:'c'.repeat(64)};
const decision={event_id:event.id,decision:'confirmed',reason_code:'accepted',decided_at:'2026-09-20T01:00:00.000Z',actor_id:randomUUID()};
const grant={id:randomUUID(),event_id:event.id,supplier_id:supplier,recipient_id:bank,expires_at:'2026-09-22T00:00:00.000Z',revoked:false};

test('financial readiness distinguishes confirmation, evidence, dispute and maturity without claiming approval',()=>{
  assert.equal(receivableReadiness(event,decision,'2026-09-21').code,'ready');
  assert.equal(receivableReadiness(event,undefined,'2026-09-21').code,'waiting_confirmation');
  assert.equal(receivableReadiness(event,{...decision,decision:'disputed'},'2026-09-21').code,'disputed');
  assert.equal(receivableReadiness({...event,evidence_hashes:[]},decision,'2026-09-21').code,'missing_original');
  assert.equal(receivableReadiness({...event,delivered_on:'2026-09-22'},decision,'2026-09-21').code,'future_delivery');
  assert.equal(receivableReadiness(event,decision,'2026-10-21').code,'matured');
  assert.equal(receivableReadiness({...event,reason_code:'cancellation',amount:'0.0000'},decision,'2026-09-21').code,'cancelled');
});

test('evidence package preserves exact money and one consent recipient',()=>{
  assert.equal(sumRecordAmounts([event.amount,'0.0001']),'100000000000000000000.0000');
  assert.equal(activeGrant(grant,Date.parse('2026-09-21T00:00:00Z')),true);
  assert.equal(activeGrant({...grant,revoked:true},Date.parse('2026-09-21T00:00:00Z')),false);
  const packet={consent:grant,event,confirmation:decision,lineage:[event]};
  const bundle=financingPackage([packet],'2026-09-21T00:00:00.000Z');
  assert.equal(bundle.format,'napum-financing-evidence-v2');
  assert.equal(bundle.summary.totalAmount,event.amount);assert.equal(bundle.summary.transactionCount,1);
  assert.match(bundle.notice,/보증하지 않습니다/);
  assert.throws(()=>financingPackage([{...packet,consent:{...grant,recipient_id:randomUUID()}},packet],'2026-09-21T00:00:00.000Z'));
  assert.throws(()=>financingPackage([{...packet,consent:{...grant,revoked:true}}],'2026-09-21T00:00:00.000Z'),/철회/);
  assert.throws(()=>financingPackage([{...packet,event:{...event,event_hash:'broken'}}],'2026-09-21T00:00:00.000Z'),/해시/);
  assert.throws(()=>financingPackage([{...packet,event:{...event,delivered_on:'2026-09-22'}}],'2026-09-21T00:00:00.000Z'),/미래 납품/);
});

test('bank submission ZIP contains a readable summary, CSV, verifiable JSON and file manifest',async()=>{
  const packet={consent:grant,event,confirmation:decision,lineage:[event]};
  const result=await createFinancingSubmissionArchive([packet],'2026-09-21T00:00:00.000Z');
  assert.match(result.filename,/^매출채권-은행제출-NRP-20260921-[A-F0-9]{12}\.zip$/);
  assert.match(result.archiveHash,/^[a-f0-9]{64}$/);
  const files=unzipSync(result.bytes);
  assert.deepEqual(Object.keys(files).sort(),['MANIFEST.json','거래목록.csv','검증자료.json','매출채권 검토요약.docx'].sort());
  const manifest=JSON.parse(new TextDecoder().decode(files['MANIFEST.json']));
  const submission=JSON.parse(new TextDecoder().decode(files['검증자료.json']));
  assert.equal(submission.format,'napum-financing-submission-v2');
  assert.equal(submission.packageId,result.packageId);
  assert.equal(submission.payload.summary.transactionCount,1);
  assert.equal(submission.payload.summary.totalAmount,event.amount);
  assert.equal(JSON.stringify(submission).includes('unit_price'),false);
  assert.equal(JSON.stringify(submission).includes('item_name'),false);
  for(const entry of manifest.files){
    assert.equal(entry.bytes,files[entry.name].byteLength);
    assert.equal(entry.sha256,createHash('sha256').update(files[entry.name]).digest('hex'));
  }
  const docx=unzipSync(files['매출채권 검토요약.docx']);
  assert.ok(docx['word/document.xml']);
  assert.match(new TextDecoder().decode(docx['word/document.xml']),/매출채권 검토 자료/);
});
