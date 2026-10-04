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
  async function run(work:()=>Promise<void>){setBusy(true);setNotice('');try{await work();}catch(e){if(alive.current)setNotice(e instanceof Error?e.message:'가져오기를 완료하지 못했습니다.');}finally{if(alive.current)setBusy(false);}}
  function mappingFor(headers:string[]){return data.imports.toReversed().find(b=>JSON.stringify(b.headers)===JSON.stringify(headers))?.mapping??suggestMapping(headers);}
  function choose(index:number){if(!source)return;setSheet(index);setMapping(mappingFor(source.sheets[index].rows[0]));setPreview(null);setPage(0);}
  function change(next:ImportMapping){setMapping(next);setPreview(null);setPage(0);}
  async function publishPending(batch:ImportBatch){
    cancel.current=false;let success=0;let failed=0;
    for(const row of batch.rows.filter(r=>r.status==='pending').slice(0,40)){
      if(!alive.current||cancel.current)break;
      try{await publish(batch.id,row.id);success++;}catch{failed++;break;}
      if(alive.current)setNotice(`${success}건 등록 완료${failed?' · 실패한 건은 대기로 유지됩니다.':''}`);
      // Stay below the DB quota and leave capacity for profile/audit requests.
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    if(alive.current)setNotice(`${success}건 등록 완료${failed?' · 등록하지 못한 건이 있습니다. 아래 사유를 확인한 뒤 재시도해 주세요.':'. 남은 건은 이어서 등록할 수 있습니다.'}`);
  }
  useUnsavedChanges(Boolean(source || correction) && !busy);
  const current=source?.sheets[sheet];
  const prior=correction?data.imports.find(b=>b.id===correction.batchId)?.rows.find(r=>r.id===correction.rowId):undefined;
  const superseded=new Set(data.imports.flatMap(b=>b.rows.flatMap(r=>r.record?.previousId?[r.record.previousId]:[])));

  const columns:[keyof Pick<ImportMapping,'invoice'|'buyer'|'date'|'due'|'amount'|'vat'>,string][]=[['invoice','거래번호'],['buyer','사업자등록번호'],['date','거래일'],['due','지급예정일'],['amount',mapping?.amountMode==='supply_vat'?'공급가액':'합계금액'],...(mapping?.amountMode==='supply_vat'?[['vat','부가세'] as ['vat',string]]:[])];
  return <div className="space-y-5">
    <Card title="기존 ERP·엑셀에서 거래 가져오기" description="파일을 기기에서 읽습니다. 첫 행은 항목 이름, 거래 한 건은 한 행이어야 합니다. 품목·단가·원본은 기기에만 보관하고, 원화 거래만 지원하며 재고 수량은 자동으로 바꾸지 않습니다. 같은 항목 이름의 이전 연결 설정은 다시 씁니다.">
      <div className="space-y-4">
        <Field label="거래 파일 선택" hint="UTF-8 CSV 또는 XLSX · 10MB · 최대 5,000건. 수식·매크로·외부 연결·병합 셀은 지원하지 않습니다."><FilePicker accept=".csv,.xlsx" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(!file)return;void run(async()=>{setSource(null);setPreview(null);const result=await readImport(file);if(alive.current){setSource(result);setSheet(0);setMapping(mappingFor(result.sheets[0].rows[0]));setPage(0);}});}}/></Field>
        {source&&current&&mapping?<>
          <p className="text-[15px]">{source.file.name} · {current.rows.length-1}건 · 원본 해시 <span className="break-all font-mono">{source.file.hash}</span></p>
          <Field label="가져올 시트"><Select value={sheet} disabled={busy} onChange={e=>choose(Number(e.target.value))}>{source.sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</Select></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="금액의 의미"><Select value={mapping.amountMode} disabled={busy} onChange={e=>change({...mapping,amountMode:e.target.value as ImportMapping['amountMode']})}><option value="total">부가세 포함 합계금액</option><option value="supply_vat">공급가액 + 별도 부가세 열</option></Select></Field>
            <Field label="날짜 형식"><Select value={mapping.dateMode} disabled={busy} onChange={e=>change({...mapping,dateMode:e.target.value as ImportMapping['dateMode']})}><option value="iso">YYYY-MM-DD</option><option value="excel">엑셀 날짜 번호 ({current.date1904?'1904':'1900'} 기준) 또는 YYYY-MM-DD</option></Select></Field>
            {columns.map(([key,label])=><Field key={key} label={`${label} 연결`}><Select value={mapping[key]} disabled={busy} onChange={e=>change({...mapping,[key]:Number(e.target.value)})}><option value={-1}>열을 선택하세요</option>{current.rows[0].map((header,index)=><option key={index} value={index}>{header}</option>)}</Select></Field>)}
          </div>
          <HelpNote label="중복 검사 방식">이 기기의 가져오기 이력과 서버가 보여주는 최근 거래(최대 1,000건)를 비교합니다. 회사의 담당자를 정해 중복 제출을 관리해 주세요.</HelpNote><Button disabled={busy} onClick={()=>void run(async()=>{const records=await existing();const result=await prepareImport(source,sheet,mapping,data.companyId,data.imports,records);if(alive.current){setPreview(result);setPage(0);}})}>오류·중복 검사</Button>
        </>:null}
        {notice?<Alert>{notice}</Alert>:null}
      </div>
    </Card>
    {preview&&source?<Card title="등록 전 확인" description="사업자번호·합계금액·거래일·만기일과 검증용 해시만 서버에 전달됩니다. 원본의 거래번호와 상세 열은 기기에 남습니다.">
      <p className="mb-3">등록 가능 {preview.rows.filter(r=>r.status==='pending'||r.status==='held').length}건 · 확인 필요 {preview.rows.filter(r=>r.status==='blocked').length}건</p>
      <Table head={<><th>등록 선택</th><th>원본 행</th><th>거래번호 (기기 보관)</th><th>사업자번호</th><th>합계금액</th><th>거래일 / 만기일</th><th>검사 결과</th></>}>{preview.rows.slice(page*50,(page+1)*50).map(row=><tr key={row.id}><td><input type="checkbox" aria-label={`${row.rowNumber}행 등록 선택`} disabled={busy||row.status==='blocked'} checked={row.status==='pending'} onChange={e=>{const included=e.target.checked;setPreview({...preview,rows:preview.rows.map(r=>r.id===row.id?{...r,status:included?'pending':'held'}:r)});}}/></td><td>{row.rowNumber}</td><td>{row.cells[preview.mapping.invoice]}</td><td className="tnum">{row.record?formatBusinessNumber(row.record.buyerNumber):'확인 필요'}</td><td className="tnum">{row.record?formatRecordAmount(row.record.amount):'확인 필요'}</td><td>{row.record?.deliveredOn}<br/>{row.record?.dueOn}</td><td>{row.issues.join(' ')||(row.status==='held'?'등록 보류':'등록 가능')}</td></tr>)}</Table>
      <div className="my-3 flex items-center gap-3"><Button variant="secondary" disabled={busy||page===0} onClick={()=>setPage(page-1)}>이전 50건</Button><span>{page+1} / {Math.ceil(preview.rows.length/50)}</span><Button variant="secondary" disabled={busy||(page+1)*50>=preview.rows.length} onClick={()=>setPage(page+1)}>다음 50건</Button></div>
      <Button disabled={busy||!preview.rows.some(r=>r.status==='pending')} onClick={()=>void run(async()=>{await save(preview,source.file);if(alive.current){setPreview(null);setSource(null);setNotice('검사 결과와 원본을 기기에 암호화해 보관했습니다. 아래에서 최소정보 등록을 시작하세요.');}})}>검사 결과를 기기에 보관</Button>
    </Card>:null}
    {correction&&prior?.record?<Card title="가져온 거래 정정·취소"><form key={`${correction.batchId}:${correction.rowId}`} method="dialog" className="grid max-w-xl gap-3" onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);const input={kind:String(form.get('kind')) as 'correction'|'cancellation',amount:String(form.get('amount')),date:String(form.get('date')),due:String(form.get('due')),reason:String(form.get('reason'))};void run(async()=>{await correct(correction.batchId,correction.rowId,input);if(alive.current){setCorrection(null);setNotice('이전 기록을 보존하고 정정 내용을 기기에 보관했습니다. 대기 건 등록을 눌러 반영하세요.');}});}}>
      <Alert>이전 기록과 원본 파일을 보존합니다. 정정 기록을 등록하면 상대방의 새 확인을 받은 뒤 제출 묶음에 포함할 수 있습니다.</Alert>
      <Field label="정정 유형"><Select name="kind"><option value="correction">금액·날짜 정정</option><option value="cancellation">취소 (금액 0)</option></Select></Field>
      <Field label="정정 합계금액"><Input name="amount" defaultValue={prior.record.amount} inputMode="decimal" required/></Field>
      <Field label="정정 거래일"><Input name="date" type="date" defaultValue={prior.record.deliveredOn} required/></Field>
      <Field label="정정 지급예정일"><Input name="due" type="date" defaultValue={prior.record.dueOn} required/></Field>
      <Field label="정정 사유 (기기 보관)"><Input name="reason" maxLength={1000} required/></Field>
      <div className="flex gap-2"><Button disabled={busy}>정정 내용을 기기에 보관</Button><Button type="button" variant="secondary" disabled={busy} onClick={()=>setCorrection(null)}>닫기</Button></div>
    </form></Card>:null}
    {data.imports.toReversed().map(batch=><Card key={batch.id} title={`${data.documents.find(d=>d.hash===batch.sourceHash)?.name??'보관 파일'} · ${batch.sheet}`}>
      <p>등록 완료 {batch.rows.filter(r=>r.status==='registered').length}건 · 등록 대기 {batch.rows.filter(r=>r.status==='pending').length}건 · 확인 필요 {batch.rows.filter(r=>r.status==='blocked').length}건</p>
      <p className="my-2 text-[15px] text-muted">등록 보류 {batch.rows.filter(r=>r.status==='held').length}건 · 아래 행별 결과에서 등록 여부를 선택할 수 있습니다. 상대 기업의 등록·진위확인이 필요하며, 등록 후 상대방 확인을 받으면 제출 자료로 사용할 수 있습니다.</p>
      {batch.rows.some(r=>r.lastError)?<Alert>{batch.rows.find(r=>r.lastError)?.lastError}</Alert>:null}
      <div className="my-3 flex gap-2"><Button disabled={busy||!batch.rows.some(r=>r.status==='pending')} onClick={()=>void run(()=>publishPending(batch))}>대기 건 최소정보 등록 (최대 40건)</Button>{busy?<Button variant="secondary" onClick={()=>{cancel.current=true;}}>진행 중인 1건 후 중단</Button>:null}</div>
      <details><summary className="cursor-pointer text-[15px]">행별 처리 결과 보기</summary><ul className="mt-2 max-h-64 overflow-auto text-[15px]">{batch.rows.map(row=><li key={row.id}>{row.status==='held'||row.status==='pending'?<Button size="sm" variant="secondary" aria-label={`${row.rowNumber}행 ${row.status==='pending'?'등록 보류':'등록 대기로'}`} disabled={busy} onClick={()=>void run(()=>select(batch.id,row.id,row.status==='held'))}>{row.status==='pending'?'등록 보류':'등록 대기로'}</Button>:null} {row.rowNumber}행 · {row.cells[batch.mapping.invoice]} · {row.status==='registered'?'등록 완료':row.status==='pending'?'등록 대기':row.status==='held'?'등록 보류':'확인 필요'} {row.record?.reasonCode==='correction'?' · 정정':row.record?.reasonCode==='cancellation'?' · 취소':''} {row.issues.join(' ')} {row.lastError} {row.status==='registered'&&row.record?.reasonCode!=='cancellation'&&!superseded.has(row.id)?<Button size="sm" variant="secondary" disabled={busy} onClick={()=>setCorrection({batchId:batch.id,rowId:row.id})}>정정·취소</Button>:null}</li>)}</ul></details>
    </Card>)}
  </div>;
}
