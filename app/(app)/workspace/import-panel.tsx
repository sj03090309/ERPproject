'use client';
import { useEffect, useRef, useState } from 'react';
import { FilePicker } from '@/components/file-picker';
import { useUnsavedChanges } from '@/components/use-unsaved-changes';
import { Alert, Button, Card, Field, Input, Select, Table, formatBusinessNumber } from '@/components/ui';
import { readImport, prepareImport, suggestMapping, type correctImportedRow, type ImportSource } from '@/lib/local/imports';
import type { ImportBatch, ImportMapping } from '@/lib/local/import-schema';
import type { Attachment, VaultData } from '@/lib/local/vault';
import { formatRecordAmount, type PublicRecord } from '@/lib/security/workspace';
import { HelpNote } from '@/components/help-text';

type Props={data:VaultData; existing:()=>Promise<PublicRecord[]>; save:(batch:ImportBatch,file:Attachment)=>Promise<void>; publish:(batchId:string,rowId:string)=>Promise<void>; correct:(batchId:string,rowId:string,input:Parameters<typeof correctImportedRow>[3])=>Promise<void>; select:(batchId:string,rowId:string,included:boolean)=>Promise<void>};
export function ImportPanel({data,existing,save,publish,select,correct}:Props){
  const [source,setSource]=useState<ImportSource|null>(null);
  const [sheet,setSheet]=useState(0);const [mapping,setMapping]=useState<ImportMapping|null>(null);
  const [preview,setPreview]=useState<ImportBatch|null>(null);const [busy,setBusy]=useState(false);const [notice,setNotice]=useState('');
  const [correction,setCorrection]=useState<{batchId:string;rowId:string}|null>(null);
  const [page,setPage]=useState(0);const alive=useRef(true);const cancel=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;cancel.current=true;};},[]);
  async function run(work:()=>Promise<void>){setBusy(true);setNotice('');try{await work();}catch(e){if(alive.current)setNotice(e instanceof Error?e.message:'가져오지 못했어요.');}finally{if(alive.current)setBusy(false);}}
  function mappingFor(headers:string[]){return data.imports.toReversed().find(b=>JSON.stringify(b.headers)===JSON.stringify(headers))?.mapping??suggestMapping(headers);}
  function choose(index:number){if(!source)return;setSheet(index);setMapping(mappingFor(source.sheets[index].rows[0]));setPreview(null);setPage(0);}
  function change(next:ImportMapping){setMapping(next);setPreview(null);setPage(0);}
  async function publishPending(batch:ImportBatch){
    cancel.current=false;let success=0;let failed=0;
    for(const row of batch.rows.filter(r=>r.status==='pending').slice(0,40)){
      if(!alive.current||cancel.current)break;
      try{await publish(batch.id,row.id);success++;}catch{failed++;break;}
      if(alive.current)setNotice(`${success}건 보냈어요${failed?' · 못 보낸 건은 그대로 남아 있어요.':''}`);
      // Stay below the DB quota and leave capacity for profile/audit requests.
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    if(alive.current)setNotice(`${success}건 보냈어요${failed?'. 보내지 못한 건이 있어요. 아래 이유를 확인하고 다시 눌러 주세요.':'. 남은 건은 이어서 보낼 수 있어요.'}`);
  }
  useUnsavedChanges(Boolean(source || correction) && !busy);
  const current=source?.sheets[sheet];
  const prior=correction?data.imports.find(b=>b.id===correction.batchId)?.rows.find(r=>r.id===correction.rowId):undefined;
  const superseded=new Set(data.imports.flatMap(b=>b.rows.flatMap(r=>r.record?.previousId?[r.record.previousId]:[])));

  const columns:[keyof Pick<ImportMapping,'invoice'|'buyer'|'date'|'due'|'amount'|'vat'>,string][]=[['invoice','거래번호'],['buyer','사업자등록번호'],['date','거래일'],['due','결제일'],['amount',mapping?.amountMode==='supply_vat'?'공급가액':'합계금액'],...(mapping?.amountMode==='supply_vat'?[['vat','부가세'] as ['vat',string]]:[])];
  return <div className="space-y-5">
    <Card title="엑셀로 한 번에 등록" description="엑셀(XLSX)이나 CSV 파일을 이 기기에서 읽어요. 첫 줄은 항목 이름, 한 줄에 거래 하나여야 해요. 원화 거래만 되고, 재고 수량은 바뀌지 않아요. 전에 쓴 것과 같은 모양의 파일이면 열 연결을 기억해 둬요.">
      <div className="space-y-4">
        <Field label="엑셀 파일 고르기" hint="XLSX 또는 UTF-8 CSV · 10MB · 5,000줄까지. 수식·매크로·병합 셀은 읽지 않아요."><FilePicker accept=".csv,.xlsx" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(!file)return;void run(async()=>{setSource(null);setPreview(null);const result=await readImport(file);if(alive.current){setSource(result);setSheet(0);setMapping(mappingFor(result.sheets[0].rows[0]));setPage(0);}});}}/></Field>
        {source&&current&&mapping?<>
          <p className="text-[15px]">{source.file.name} · {current.rows.length-1}줄</p>
          <Field label="시트"><Select value={sheet} disabled={busy} onChange={e=>choose(Number(e.target.value))}>{source.sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</Select></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="금액 열에 들어 있는 것"><Select value={mapping.amountMode} disabled={busy} onChange={e=>change({...mapping,amountMode:e.target.value as ImportMapping['amountMode']})}><option value="total">부가세까지 더한 금액</option><option value="supply_vat">공급가액 (부가세는 다른 열)</option></Select></Field>
            <Field label="날짜 형식"><Select value={mapping.dateMode} disabled={busy} onChange={e=>change({...mapping,dateMode:e.target.value as ImportMapping['dateMode']})}><option value="iso">YYYY-MM-DD</option><option value="excel">엑셀 날짜 번호 ({current.date1904?'1904':'1900'} 기준) 또는 YYYY-MM-DD</option></Select></Field>
            {columns.map(([key,label])=><Field key={key} label={`${label} 열`}><Select value={mapping[key]} disabled={busy} onChange={e=>change({...mapping,[key]:Number(e.target.value)})}><option value={-1}>열을 골라 주세요</option>{current.rows[0].map((header,index)=><option key={index} value={index}>{header}</option>)}</Select></Field>)}
          </div>
          <HelpNote label="같은 거래를 두 번 넣지 않게 하려면?">이 기기에서 전에 가져온 것과 최근 거래 1,000건을 비교해 같은 거래를 찾아요. 한 사람이 맡아서 가져오면 더 안전해요.</HelpNote><Button disabled={busy} onClick={()=>void run(async()=>{const records=await existing();const result=await prepareImport(source,sheet,mapping,data.companyId,data.imports,records);if(alive.current){setPreview(result);setPage(0);}})}>확인하기</Button>
        </>:null}
        {notice?<Alert>{notice}</Alert>:null}
      </div>
    </Card>
    {preview&&source?<Card title="저장하기 전에 확인해 주세요" description="상대 회사에는 사업자번호·금액·거래일·결제일만 보내요. 거래번호와 나머지 열은 이 기기에만 남아요.">
      <p className="mb-3">등록할 수 있어요 {preview.rows.filter(r=>r.status==='pending'||r.status==='held').length}건 · 확인이 필요해요 {preview.rows.filter(r=>r.status==='blocked').length}건</p>
      <Table head={<><th>넣기</th><th>줄</th><th>거래번호</th><th>사업자번호</th><th>금액</th><th>거래일 / 결제일</th><th>확인 결과</th></>}>{preview.rows.slice(page*50,(page+1)*50).map(row=><tr key={row.id}><td><input type="checkbox" aria-label={`${row.rowNumber}행 넣기`} disabled={busy||row.status==='blocked'} checked={row.status==='pending'} onChange={e=>{const included=e.target.checked;setPreview({...preview,rows:preview.rows.map(r=>r.id===row.id?{...r,status:included?'pending':'held'}:r)});}}/></td><td>{row.rowNumber}</td><td>{row.cells[preview.mapping.invoice]}</td><td className="tnum">{row.record?formatBusinessNumber(row.record.buyerNumber):'확인 필요'}</td><td className="tnum">{row.record?formatRecordAmount(row.record.amount):'확인 필요'}</td><td>{row.record?.deliveredOn}<br/>{row.record?.dueOn}</td><td>{row.issues.join(' ')||(row.status==='held'?'빼 둠':'등록할 수 있어요')}</td></tr>)}</Table>
      <div className="my-3 flex items-center gap-3"><Button variant="secondary" disabled={busy||page===0} onClick={()=>setPage(page-1)}>이전 50줄</Button><span>{page+1} / {Math.ceil(preview.rows.length/50)}</span><Button variant="secondary" disabled={busy||(page+1)*50>=preview.rows.length} onClick={()=>setPage(page+1)}>다음 50줄</Button></div>
      <Button disabled={busy||!preview.rows.some(r=>r.status==='pending')} onClick={()=>void run(async()=>{await save(preview,source.file);if(alive.current){setPreview(null);setSource(null);setNotice('이 기기에 저장했어요. 아래에서 ‘상대 회사에 보내기’를 눌러 주세요.');}})}>이대로 저장하기</Button>
    </Card>:null}
    {correction&&prior?.record?<Card title="가져온 거래 고치기"><form key={`${correction.batchId}:${correction.rowId}`} method="dialog" className="grid max-w-xl gap-3" onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);const input={kind:String(form.get('kind')) as 'correction'|'cancellation',amount:String(form.get('amount')),date:String(form.get('date')),due:String(form.get('due')),reason:String(form.get('reason'))};void run(async()=>{await correct(correction.batchId,correction.rowId,input);if(alive.current){setCorrection(null);setNotice('고친 내용을 저장했어요. ‘상대 회사에 보내기’를 눌러 주세요.');}});}}>
      <Alert>원래 기록은 그대로 남아요. 고친 기록을 보내면 상대 회사가 다시 확인해요.</Alert>
      <Field label="무엇을 할까요?"><Select name="kind"><option value="correction">금액·날짜 고치기</option><option value="cancellation">거래 취소하기 (0원)</option></Select></Field>
      <Field label="고친 금액"><Input name="amount" defaultValue={prior.record.amount} inputMode="decimal" required/></Field>
      <Field label="고친 거래일"><Input name="date" type="date" defaultValue={prior.record.deliveredOn} required/></Field>
      <Field label="고친 결제일"><Input name="due" type="date" defaultValue={prior.record.dueOn} required/></Field>
      <Field label="고친 이유 (이 기기에만 저장)"><Input name="reason" maxLength={1000} required/></Field>
      <div className="flex gap-2"><Button disabled={busy}>고친 내용 저장하기</Button><Button type="button" variant="secondary" disabled={busy} onClick={()=>setCorrection(null)}>닫기</Button></div>
    </form></Card>:null}
    {data.imports.toReversed().map(batch=><Card key={batch.id} title={`${data.documents.find(d=>d.hash===batch.sourceHash)?.name??'보관 파일'} · ${batch.sheet}`}>
      <p>보냄 {batch.rows.filter(r=>r.status==='registered').length}건 · 보낼 차례 {batch.rows.filter(r=>r.status==='pending').length}건 · 확인 필요 {batch.rows.filter(r=>r.status==='blocked').length}건</p>
      <p className="my-2 text-[15px] text-muted">빼 둔 줄 {batch.rows.filter(r=>r.status==='held').length}건 · 상대 회사도 모아크에 가입돼 있어야 보낼 수 있어요.</p>
      {batch.rows.some(r=>r.lastError)?<Alert>{batch.rows.find(r=>r.lastError)?.lastError}</Alert>:null}
      <div className="my-3 flex gap-2"><Button disabled={busy||!batch.rows.some(r=>r.status==='pending')} onClick={()=>void run(()=>publishPending(batch))}>상대 회사에 보내기 (한 번에 40건)</Button>{busy?<Button variant="secondary" onClick={()=>{cancel.current=true;}}>멈추기</Button>:null}</div>
      <details><summary className="cursor-pointer text-[15px]">줄마다 결과 보기</summary><ul className="mt-2 max-h-64 overflow-auto text-[15px]">{batch.rows.map(row=><li key={row.id}>{row.status==='held'||row.status==='pending'?<Button size="sm" variant="secondary" aria-label={`${row.rowNumber}행 ${row.status==='pending'?'빼기':'다시 넣기'}`} disabled={busy} onClick={()=>void run(()=>select(batch.id,row.id,row.status==='held'))}>{row.status==='pending'?'빼기':'다시 넣기'}</Button>:null} {row.rowNumber}행 · {row.cells[batch.mapping.invoice]} · {row.status==='registered'?'보냄':row.status==='pending'?'보낼 차례':row.status==='held'?'빼 둠':'확인 필요'} {row.record?.reasonCode==='correction'?' · 고침':row.record?.reasonCode==='cancellation'?' · 취소':''} {row.issues.join(' ')} {row.lastError} {row.status==='registered'&&row.record?.reasonCode!=='cancellation'&&!superseded.has(row.id)?<Button size="sm" variant="secondary" disabled={busy} onClick={()=>setCorrection({batchId:batch.id,rowId:row.id})}>고치기·취소</Button>:null}</li>)}</ul></details>
    </Card>)}
  </div>;
}
