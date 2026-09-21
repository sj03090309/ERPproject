import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyAudit } from '../scripts/verify-audit.mjs';
test('independent archive detects payload alteration, forks and missing checkpoints',()=>{
  const make=(id,previous_hash)=>{
    const body={actor:'a',company:'c',target:null,action:'read',resource:null,metadata:{},at:'2026-09-20T00:00:00.000Z'};
    const canonical_body=JSON.stringify(body);
    return {id,previous_hash,canonical_body,event_hash:createHash('sha256').update(previous_hash+canonical_body).digest('hex'),actor_id:'a',actor_company_id:'c',target_company_id:null,action:'read',resource_id:null,metadata:{},occurred_at:body.at};
  };
  const a=make(1,'0'.repeat(64)),b=make(3,a.event_hash);
  assert.equal(verifyAudit([a,b]).lastHash,b.event_hash);
  assert.equal(verifyAudit([b],a.event_hash).lastId,3);
  assert.throws(()=>verifyAudit([b]));
  assert.throws(()=>verifyAudit([a,{...b,action:'forged'}]));
  assert.throws(()=>verifyAudit([a,{...b,canonical_body:b.canonical_body.replace('read','write')}]));
  assert.throws(()=>verifyAudit([a,{...b,metadata:{secret:'injected'}}]));
});
