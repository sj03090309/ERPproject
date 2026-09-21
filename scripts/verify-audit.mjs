import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
export function verifyAudit(rows, expectedPreviousHash='0'.repeat(64)) {
  let previous=expectedPreviousHash;let lastId=0;
  for(const row of rows){
    if(!/^\d+$/.test(String(row.id))||Number(row.id)<=lastId)throw new Error('Audit IDs are not strictly increasing');
    if(row.previous_hash!==previous)throw new Error('Audit chain does not match the external checkpoint');
    if(createHash('sha256').update(row.previous_hash+row.canonical_body,'utf8').digest('hex')!==row.event_hash)throw new Error('Audit hash mismatch');
    const body=JSON.parse(row.canonical_body);
    for(const [field,key] of [['actor_id','actor'],['actor_company_id','company'],['target_company_id','target'],['action','action'],['resource_id','resource']]){
      if(row[field]!==body[key])throw new Error('Audit row differs from its hashed body');
    }
    if(new Date(row.occurred_at).valueOf()!==new Date(body.at).valueOf())throw new Error('Audit timestamp mismatch');
    if(JSON.stringify(row.metadata)!==JSON.stringify(body.metadata))throw new Error('Audit metadata mismatch');
    previous=row.event_hash;lastId=Number(row.id);
  }
  return {count:rows.length,lastId,lastHash:previous};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const rows=(await readFile(process.argv[2],'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
  const result=verifyAudit(rows,process.argv[3]??'0'.repeat(64));
  process.stdout.write(JSON.stringify(result)+'\n');
}
