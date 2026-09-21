import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DOMParser} from '@xmldom/xmldom';
import {zipSync,strToU8} from 'fflate';
import {parseCSV,parseXLSX,readImport,prepareImport,suggestMapping,correctImportedRow} from '../lib/local/imports.ts';
import {createVault,sealVault,openVault,verifiedAttachmentBytes} from '../lib/local/vault.ts';
globalThis.DOMParser=DOMParser;
const headers='거래번호,사업자등록번호,거래일,지급예정일,합계금액,부가세,품목상세';
const line='PRIVATE-0001,0992223331,2026-09-20,2026-10-20,"1,234.5678",10.0001,PRIVATE-DETAIL';
const csv=`${headers}\r\n${line}\r\n`;
const encode=s=>new TextEncoder().encode(s);
export function workbookBytes(sheet,extra={}){return zipSync(Object.fromEntries(Object.entries({
  '[Content_Types].xml':'<Types/>','_rels/.rels':'<Relationships/>',
  'xl/workbook.xml':'<workbook xmlns:r="urn:relationships"><sheets><sheet name="납품" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml':sheet,...extra,
}).map(([k,v])=>[k,strToU8(v)])));}

test('local CSV mapping preserves exact money, identifiers, original bytes and stable retry payload',async()=>{
  const source=await readImport(new File([csv],'PRIVATE-import.csv'));
  const v=await createVault(randomUUID(),'local-import-passphrase-2026!');
  const mapping=suggestMapping(source.sheets[0].rows[0]);
  const batch=await prepareImport(source,0,mapping,v.data.companyId,[]);
  assert.equal(batch.rows[0].status,'pending');assert.equal(batch.rows[0].record.amount,'1234.5678');assert.equal(batch.rows[0].record.buyerNumber,'0992223331');
  for(const value of ['PRIVATE-0001','PRIVATE-DETAIL','PRIVATE-import.csv',batch.rows[0].nonce])assert.ok(!JSON.stringify(batch.rows[0].record).includes(value));
  v.data.documents.push(source.file);v.data.imports.push(batch);
  const saved=await sealVault(v.data,v.key,v.envelope.salt,1);assert.ok(!JSON.stringify(saved).includes('PRIVATE'));
  const restored=await openVault(saved,v.data.companyId,'local-import-passphrase-2026!');
  assert.deepEqual(restored.data.imports[0].rows[0].record,batch.rows[0].record);
  assert.deepEqual(await verifiedAttachmentBytes(restored.data.documents[0]),encode(csv));
  const vat=await prepareImport(source,0,{...mapping,amountMode:'supply_vat',vat:5},v.data.companyId,[]);
  assert.equal(vat.rows[0].record.amount,'1244.5679');
  const registered={...batch.rows[0],status:'registered'};
  const correction=await correctImportedRow(v.data.companyId,batch,registered,{kind:'correction',amount:'50.0001',date:'2026-09-20',due:'2026-10-20',reason:'PRIVATE-correction-reason'});
  assert.equal(correction.record.previousId,registered.id);assert.equal(correction.record.amount,'50.0001');assert.equal(registered.record.amount,'1234.5678');
  assert.ok(!JSON.stringify(correction.record).includes('PRIVATE'));assert.notEqual(correction.nonce,registered.nonce);
  const cancel=await correctImportedRow(v.data.companyId,batch,{...correction,status:'registered'},{kind:'cancellation',amount:'bad',date:'2026-09-20',due:'2026-10-20',reason:'PRIVATE-cancel-reason'});
  assert.equal(cancel.record.amount,'0.0000');assert.equal(cancel.record.previousId,correction.id);

  const duplicate=await prepareImport(source,0,mapping,v.data.companyId,[batch]);assert.equal(duplicate.rows[0].status,'blocked');
});

test('ambiguous and duplicate rows remain local and cannot become publishable',async()=>{
  const source=await readImport(new File([`${headers}\n${line}\n${line}\n`],'duplicate.csv'));
  const mapping=suggestMapping(source.sheets[0].rows[0]);
  assert.ok((await prepareImport(source,0,mapping,randomUUID(),[])).rows.every(r=>r.status==='blocked'));
  for(const bad of [line.replace('2026-09-20','09/20/26'),line.replace('2026-09-20','2026-02-30'),line.replace('PRIVATE-DETAIL','=1+1'),line.replace('1,234.5678','1,23'),line.replace('1,234.5678','-1')]){
    const sheet=parseCSV(encode(`${headers}\n${bad}`));const result=await prepareImport({...source,sheets:[sheet]},0,mapping,randomUUID(),[]);assert.equal(result.rows[0].status,'blocked');
  }
  assert.throws(()=>parseCSV(encode('a,b\n"unclosed')));
  assert.throws(()=>parseCSV(new Uint8Array([0xff])));
  assert.throws(()=>parseCSV(encode('a,a\n1,2')));
});

test('XLSX parses values only and refuses formulas, external links, zip expansion and numeric invoice IDs',async()=>{
  const rows=[headers.split(','),['0001','0992223331','2026-09-20','2026-10-20','12.3456','1','PRIVATE-XLSX']];
  const sheet=`<worksheet><sheetData>${rows.map((row,i)=>`<row r="${i+1}">${row.map((v,j)=>`<c r="${String.fromCharCode(65+j)}${i+1}" t="inlineStr"><is><t>${v}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const bytes=workbookBytes(sheet);const parsed=parseXLSX(bytes);assert.deepEqual(parsed[0].rows,rows);
  const shared=workbookBytes(sheet.replace('<c r="A2" t="inlineStr"><is><t>0001</t></is></c>','<c r="A2" t="s"><v>0</v></c>'),{'xl/sharedStrings.xml':'<sst><si><t>0001</t><rPh><t>annotation</t></rPh></si></sst>'});
  assert.equal(parseXLSX(shared)[0].rows[1][0],'0001');
  const source=await readImport(new File([bytes],'data.xlsx'));const mapping=suggestMapping(rows[0]);
  assert.equal((await prepareImport(source,0,mapping,randomUUID(),[])).rows[0].record.amount,'12.3456');
  assert.throws(()=>parseXLSX(workbookBytes(sheet.replace('<is>','<f>WEBSERVICE("http://bad")</f><is>'))));
  assert.throws(()=>parseXLSX(workbookBytes(sheet,{'xl/_rels/extra.rels':'<Relationships><Relationship TargetMode="External" Target="https://attacker"/></Relationships>'})));
  assert.throws(()=>parseXLSX(workbookBytes(sheet,{'xl/vbaProject.bin':'macro'})));
  assert.throws(()=>parseXLSX(workbookBytes(sheet,{'xl/big.xml':'x'.repeat(17*1024*1024)})));
  const numericSheet=sheet.replace('<c r="A2" t="inlineStr"><is><t>0001</t></is></c>','<c r="A2"><v>1</v></c>');
  const numeric={...source,sheets:parseXLSX(workbookBytes(numericSheet))};assert.equal((await prepareImport(numeric,0,mapping,randomUUID(),[])).rows[0].status,'blocked');
});
