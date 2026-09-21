import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {activeGrant,financingPackage,receivableReadiness,sumRecordAmounts} from '../lib/security/finance.ts';

const supplier=randomUUID(),buyer=randomUUID(),bank=randomUUID();
const event={id:randomUUID(),supplier_id:supplier,buyer_id:buyer,supplier_number:'8881112222',buyer_number:'9992223331',amount:'99999999999999999999.9999',delivered_on:'2026-09-20',due_on:'2026-10-20',previous_id:null,reason_code:'initial',document_hash:'a'.repeat(64),evidence_hashes:['b'.repeat(64)],created_by:randomUUID(),created_at:'2026-09-20T00:00:00.000Z',event_hash:'c'.repeat(64)};
const decision={event_id:event.id,decision:'confirmed',reason_code:'accepted',decided_at:'2026-09-20T01:00:00.000Z',actor_id:randomUUID()};
const grant={id:randomUUID(),event_id:event.id,supplier_id:supplier,recipient_id:bank,expires_at:'2026-09-22T00:00:00.000Z',revoked:false};

test('financial readiness distinguishes confirmation, evidence, dispute and maturity without claiming approval',()=>{
  assert.equal(receivableReadiness(event,decision,'2026-09-21').code,'ready');
  assert.equal(receivableReadiness(event,undefined,'2026-09-21').code,'waiting_confirmation');
  assert.equal(receivableReadiness(event,{...decision,decision:'disputed'},'2026-09-21').code,'disputed');
  assert.equal(receivableReadiness({...event,evidence_hashes:[]},decision,'2026-09-21').code,'missing_original');
  assert.equal(receivableReadiness(event,decision,'2026-10-21').code,'matured');
  assert.equal(receivableReadiness({...event,reason_code:'cancellation',amount:'0.0000'},decision,'2026-09-21').code,'cancelled');
});

test('evidence package preserves exact money and one consent recipient',()=>{
  assert.equal(sumRecordAmounts([event.amount,'0.0001']),'100000000000000000000.0000');
  assert.equal(activeGrant(grant,Date.parse('2026-09-21T00:00:00Z')),true);
  assert.equal(activeGrant({...grant,revoked:true},Date.parse('2026-09-21T00:00:00Z')),false);
  const packet={consent:grant,event,confirmation:decision,lineage:[event]};
  const bundle=financingPackage([packet],'2026-09-21T00:00:00.000Z');
  assert.equal(bundle.totalAmount,event.amount);assert.equal(bundle.transactionCount,1);
  assert.match(bundle.notice,/보증하지 않습니다/);
  assert.throws(()=>financingPackage([{...packet,consent:{...grant,recipient_id:randomUUID()}},packet],'2026-09-21T00:00:00.000Z'));
});
