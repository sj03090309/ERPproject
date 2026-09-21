'use client';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { Alert, Badge, Button, Card, Field, Input, Select, Stat, Table } from '@/components/ui';
import { workspaceRequest } from '@/lib/security/api';
import { activeGrant, receivableReadiness, sumRecordAmounts, type EvidencePacket } from '@/lib/security/finance';
import { formatRecordAmount, type LedgerEvent, type WorkspaceState } from '@/lib/security/workspace';
import { downloadFile } from '@/lib/local/vault';

function todayInKorea(timestamp:number){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(timestamp);}
function currentEvents(events:LedgerEvent[]){const old=new Set(events.flatMap(event=>event.previous_id?[event.previous_id]:[]));return events.filter(event=>!old.has(event.id));}

export function FinancePanel({companyId,isAdmin,isFinancial}:{companyId:string;isAdmin:boolean;isFinancial:boolean}){
  const [state,setState]=useState<WorkspaceState|null>(null);
  const [bankPackets,setBankPackets]=useState<EvidencePacket[]>([]);
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [notice,setNotice]=useState('');
  const [pending,start]=useTransition();
  const [referenceTime]=useState(()=>Date.now());
  const today=todayInKorea(referenceTime);
  async function refresh(){setState(await workspaceRequest<WorkspaceState>('state'));}
  useEffect(()=>{let mounted=true;void (async()=>{try{
    const value=await workspaceRequest<WorkspaceState>('state');if(!mounted)return;setState(value);
    if(isFinancial){
      const grants=value.grants.filter(row=>row.recipient_id===companyId&&activeGrant(row,referenceTime)).slice(0,20);
      const results=await Promise.allSettled(grants.map(grant=>workspaceRequest<EvidencePacket>('read_grant',{grantId:grant.id})));
      if(mounted)setBankPackets(results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]));
    }
  }catch{if(mounted)setNotice('금융 검토 준비 상태를 불러오지 못했습니다.');}})();return()=>{mounted=false;};},[companyId,isFinancial,referenceTime]);
  function run(work:()=>Promise<void>){start(async()=>{setNotice('');try{await work();}catch(error){setNotice(error instanceof Error?error.message:'요청을 완료하지 못했습니다.');}});}
  const events=useMemo(()=>currentEvents(state?.events??[]),[state]);
  const decisions=useMemo(()=>new Map((state?.decisions??[]).map(decision=>[decision.event_id,decision])),[state]);
  const supplierEvents=events.filter(event=>event.supplier_id===companyId&&event.reason_code!=='cancellation');
  const readinessByEvent=new Map(supplierEvents.map(event=>[event.id,receivableReadiness(event,decisions.get(event.id),today)]));
  const ready=supplierEvents.filter(event=>readinessByEvent.get(event.id)?.ready);
  const confirmed=supplierEvents.filter(event=>decisions.get(event.id)?.decision==='confirmed');
  const blockerCounts=Array.from(readinessByEvent.values()).filter(row=>!row.ready).reduce<Record<string,{label:string;count:number}>>((result,row)=>{
    result[row.code]={label:row.label,count:(result[row.code]?.count??0)+1};return result;
  },{});
  const grants=state?.grants??[];
  const bankRows=bankPackets.map(packet=>({grant:packet.consent,event:packet.event}));
  const activeBankRows=bankRows.filter(row=>activeGrant(row.grant,referenceTime));
  function choose(id:string,checked:boolean){setSelected(previous=>{const next=new Set(previous);if(checked){if(next.size>=20){setNotice('한 번에 최대 20건까지 선택할 수 있습니다.');return previous;}next.add(id);}else next.delete(id);return next;});}

  function submit(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const chosen=ready.filter(row=>selected.has(row.id));
    if(!isAdmin) return setNotice('기업 관리자만 금융기관 제공에 동의할 수 있습니다.');
    if(!chosen.length)return setNotice('금융 검토에 제공할 거래를 선택해 주세요.');
    if(form.get('consent')!=='on')return setNotice('선택 거래와 제공 범위를 확인하고 동의해 주세요.');
    const recipientNumber=String(form.get('recipient'));const hours=Number(form.get('hours'));
    run(async()=>{let completed=0;const failures:string[]=[];
      for(const row of chosen){try{await workspaceRequest('grant',{eventId:row.id,recipientNumber,hours,consentVersion:'2026-09-20'});completed++;}catch(error){failures.push(`${row.id.slice(0,8)}: ${error instanceof Error?error.message:'실패'}`);}}
      await refresh();setSelected(new Set());
      setNotice(`${completed}건의 검토 권한을 제공했습니다.${failures.length?` ${failures.length}건은 제공되지 않았습니다: ${failures.join(' · ')}`:''}`);
    });
  }

  function downloadSelected(){run(async()=>{
    const chosen=activeBankRows.filter(row=>selected.has(row.grant.id));if(!chosen.length)throw new Error('내려받을 거래를 선택해 주세요.');
    const exported=await Promise.allSettled(chosen.map(row=>workspaceRequest<EvidencePacket>('export_grant',{grantId:row.grant.id})));
    const packets=exported.flatMap(result=>result.status==='fulfilled'?[result.value]:[]);
    const failed=exported.flatMap((result,index)=>result.status==='rejected'?[chosen[index].grant.id.slice(0,8)]:[]);
    if(!packets.length)throw new Error('현재 열람 가능한 거래가 없습니다. 만료·철회·정정 여부를 확인해 주세요.');
    const {createFinancingSubmissionArchive}=await import('@/lib/security/financing-submission');
    const result=await createFinancingSubmissionArchive(packets,new Date().toISOString());
    downloadFile(new Blob([Uint8Array.from(result.bytes)],{type:'application/zip'}),result.filename);
    setNotice(`${packets.length}건을 ${result.packageId} 묶음으로 만들었습니다. ZIP 해시 ${result.archiveHash.slice(0,16)}…${failed.length?` ${failed.length}건은 만료·철회·정정으로 제외됐습니다.`:''}`);setSelected(new Set());
  });}

  if(!state)return <>{notice?<Alert tone="danger">{notice}</Alert>:<p role="status">매출채권 준비 상태를 확인하는 중…</p>}</>;
  if(isFinancial)return <div className="space-y-5">
    {notice?<Alert>{notice}</Alert>:null}
    <div className="grid gap-3 sm:grid-cols-3"><Stat label="현재 열람 가능" value={`${activeBankRows.length}건`} hint={`최근 최대 20건 · 전체 권한 이력 ${grants.filter(grant=>grant.recipient_id===companyId).length}건`}/><Stat label="선택 금액" value={formatRecordAmount(sumRecordAmounts(activeBankRows.filter(row=>selected.has(row.grant.id)).map(row=>row.event.amount)))} hint="심사 결과나 실행 금액이 아님"/><Stat label="선택 거래" value={`${selected.size}/20건`} hint="검토 자료 한 묶음"/></div>
    <Alert title="금융기관의 역할">이 자료는 거래 당사자가 확인하고 공급기업이 동의한 매출채권 증빙입니다. 상품 적합성, 한도, 금리, 상환 가능성과 금융 실행 여부는 기관이 별도로 심사해야 합니다.</Alert>
    <Card title="은행 제출 자료 만들기" description="선택 거래를 내부 검토용 DOCX, CSV, 검증 JSON, 파일 해시 목록이 든 ZIP 하나로 만듭니다. 각 다운로드는 감사 기록에 남습니다.">
      <div className="mb-4 flex flex-wrap gap-2"><Button type="button" variant="secondary" size="sm" disabled={pending||activeBankRows.length===0} onClick={()=>setSelected(new Set(activeBankRows.slice(0,20).map(row=>row.grant.id)))}>열람 가능한 거래 모두 선택</Button><Button type="button" variant="ghost" size="sm" disabled={pending||selected.size===0} onClick={()=>setSelected(new Set())}>선택 해제</Button></div>
      {bankRows.length?<Table head={<><th>선택</th><th>공급기업 → 구매기업</th><th>금액·만기</th><th>권한 상태</th></>}>{bankRows.map(({grant,event})=>{const active=activeGrant(grant,referenceTime);return <tr key={grant.id}><td><input type="checkbox" aria-label={`${event.id} 거래 선택`} checked={selected.has(grant.id)} disabled={!active||pending} onChange={e=>choose(grant.id,e.target.checked)}/></td><td>{event.supplier_number} → {event.buyer_number}<p className="text-xs text-muted">거래 {event.id}</p></td><td>{formatRecordAmount(event.amount)}<p className="text-xs">{event.delivered_on} · 만기 {event.due_on}</p></td><td><Badge tone={active?'ok':'neutral'}>{grant.revoked?'철회':new Date(grant.expires_at).getTime()<=referenceTime?'만료':'열람 가능'}</Badge></td></tr>;})}</Table>:<p className="text-sm text-muted">현재 유효한 거래별 제공 권한이 없습니다.</p>}
      <Button className="mt-4" disabled={pending||selected.size===0} onClick={downloadSelected}>{pending?'자료 묶는 중…':'은행 제출 ZIP 만들기'}</Button>
      <p className="mt-2 text-xs text-muted">문서에는 요약과 거래 목록을, JSON에는 동의·확인·정정 이력과 전체 SHA-256 해시를 담습니다.</p>
    </Card>
  </div>;

  return <div className="space-y-5">
    {notice?<Alert>{notice}</Alert>:null}
    <div className="grid gap-3 sm:grid-cols-3"><Stat label="현재 매출채권 기록" value={formatRecordAmount(sumRecordAmounts(supplierEvents.map(event=>event.amount)))} hint={`${supplierEvents.length}건 · 지급 여부는 별도 확인`}/><Stat label="상대방 확인 완료" value={formatRecordAmount(sumRecordAmounts(confirmed.map(event=>event.amount)))} hint={`${confirmed.length}건`}/><Stat label="검토 자료 준비" value={formatRecordAmount(sumRecordAmounts(ready.map(event=>event.amount)))} hint={`${ready.length}건 · 금융 승인 의미 아님`} tone="ok"/></div>
    <Alert title="자동 준비 점검">납품일, 구매기업 확인, 원본 해시, 만기를 자동으로 점검합니다. 실제 미수금 여부, 채권 양도 제한, 세금계산서 효력, 기업 신용과 금융 조건은 금융기관과 별도로 확인해야 합니다.</Alert>
    <Card title="1. 제출 가능한 거래 확인" description="막힌 거래에는 다음 행동을 표시하고, 제출 가능한 거래만 선택할 수 있습니다.">
      {Object.keys(blockerCounts).length?<div className="mb-4 flex flex-wrap gap-2" aria-label="보완 필요 요약">{Object.entries(blockerCounts).map(([code,row])=><Badge key={code} tone={code==='disputed'?'danger':'warn'}>{row.label} {row.count}건</Badge>)}</div>:<Alert tone="ok">모든 현재 거래가 금융 검토 자료 요건을 충족했습니다.</Alert>}
      <div className="mb-4 mt-3 flex flex-wrap gap-2"><Button type="button" variant="secondary" size="sm" disabled={!isAdmin||pending||ready.length===0} onClick={()=>setSelected(new Set(ready.slice(0,20).map(row=>row.id)))}>제출 가능 거래 모두 선택</Button><Button type="button" variant="ghost" size="sm" disabled={pending||selected.size===0} onClick={()=>setSelected(new Set())}>선택 해제</Button></div>
      <Table head={<><th>선택</th><th>거래·상대방</th><th>금액·만기</th><th>증빙 준비 상태</th></>}>{supplierEvents.map(event=>{const readiness=readinessByEvent.get(event.id)!;return <tr key={event.id}><td><input type="checkbox" aria-label={`${event.id} 제공 선택`} checked={selected.has(event.id)} disabled={!readiness.ready||pending||!isAdmin} onChange={e=>choose(event.id,e.target.checked)}/></td><td>{event.delivered_on}<p>{event.supplier_number} → {event.buyer_number}</p><p className="text-xs text-muted">원본 해시 {event.evidence_hashes.length}개</p></td><td>{formatRecordAmount(event.amount)}<p className="text-xs">{event.due_on}</p></td><td><Badge tone={readiness.ready?'ok':readiness.code==='disputed'?'danger':'warn'}>{readiness.label}</Badge><p className="mt-1 max-w-sm text-xs text-muted">{readiness.detail}</p></td></tr>;})}</Table>
    </Card>
    <Card title="2. 금융기관과 제공 기간 확인" description="선택한 각 거래에 독립된 동의·만료·철회 기록이 생깁니다. 금융 신청이나 승인으로 자동 처리되지 않습니다.">
      <form method="dialog" onSubmit={submit} className="max-w-2xl space-y-3">
        <p className="text-sm">선택 {selected.size}건 · 합계 {formatRecordAmount(sumRecordAmounts(ready.filter(row=>selected.has(row.id)).map(row=>row.amount)))}</p>
        <Field label="검토할 금융기관 사업자등록번호" hint="플랫폼 운영자가 신원을 확인한 금융기관만 지정할 수 있습니다."><Input name="recipient" pattern="[0-9]{10}" maxLength={10} required disabled={!isAdmin}/></Field>
        <Field label="열람 허용 기간"><Select name="hours" disabled={!isAdmin}><option value="24">24시간</option><option value="72">3일</option><option value="168">7일</option></Select></Field>
        <label className="flex gap-2 text-sm"><input type="checkbox" name="consent" required disabled={!isAdmin}/>선택한 거래별 당사자·금액·날짜·만기·확인 주체와 시각·증빙 해시·정정 이력을 위 금융기관에 제공하는 데 동의합니다.</label>
        <p className="text-xs text-muted">품목·수량·단가·계약 조건·원본 파일은 제공하지 않습니다. 철회·만료 후 새 열람은 막히지만 기관이 이미 내려받은 자료는 회수할 수 없습니다.</p>
        <Button disabled={pending||!isAdmin||selected.size===0}>{pending?'제공 중…':'선택 거래별 동의하고 검토 권한 제공'}</Button>
      </form>
    </Card>
  </div>;
}
