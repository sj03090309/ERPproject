'use client';
import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { Alert, Button, Card, Field, Input, Select, Table, formatDateTime } from '@/components/ui';
import { workspaceRequest } from '@/lib/security/api';
import type { Grant, SecurityEvent, WorkspaceState } from '@/lib/security/workspace';
import { formatRecordAmount } from '@/lib/security/workspace';
import { downloadFile } from '@/lib/local/vault';

export function LedgerPanel({companyId,isAdmin,isFinancial,view}:{companyId:string;isAdmin:boolean;isFinancial:boolean;view:string}){
  const [state,setState]=useState<WorkspaceState|null>(null);
  const [logs,setLogs]=useState<SecurityEvent[]>([]);
  const [notice,setNotice]=useState('');
  const [pending,start]=useTransition();
  const [opened,setOpened]=useState<{event:{amount:string;delivered_on:string;due_on:string;buyer_number:string;document_hash:string}}|null>(null);
  const [grantTarget,setGrantTarget]=useState('');
  async function refresh(){setState(await workspaceRequest<WorkspaceState>('state'));}
  useEffect(()=>{
    let active=true;
    const request=view==='audit'?workspaceRequest<SecurityEvent[]>('audit'):workspaceRequest<WorkspaceState>('state');
    request.then(result=>{if(active){if(view==='audit')setLogs(result as SecurityEvent[]);else setState(result as WorkspaceState);}}).catch(()=>{if(active)setNotice('자료를 불러오지 못했습니다. 추가 인증과 데이터베이스 보안 업데이트 적용 상태를 확인해 주세요.');});
    return()=>{active=false;};
  },[view]);
  function run(fn:()=>Promise<void>){start(async()=>{setNotice('');try{await fn();}catch(e){setNotice(e instanceof Error?e.message:'요청을 완료하지 못했습니다.');}});}
  function grant(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();const form=event.currentTarget;const data=new FormData(form);
    if(data.get('consent')!=='on'){setNotice('제공 범위와 목적을 확인하고 동의해 주세요.');return;}
    run(async()=>{await workspaceRequest('grant',{eventId:grantTarget,recipientNumber:String(data.get('recipient')),hours:Number(data.get('hours')),consentVersion:'2026-09-20'});setGrantTarget('');await refresh();});
  }
  function read(g:Grant,download:boolean){run(async()=>{
    const packet=await workspaceRequest<{event:{amount:string;delivered_on:string;due_on:string;buyer_number:string;document_hash:string}}>(download?'export_grant':'read_grant',{grantId:g.id});
    if(download)downloadFile(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}),`거래증빙-${g.event_id}.json`);
    else setOpened(packet);
  });}
  const events=state?.events??[];
  const superseded=new Set(events.flatMap(e=>e.previous_id?[e.previous_id]:[]));
  const current=events.filter(e=>!superseded.has(e.id));
  return <div className="space-y-5">
    {notice?<Alert tone="danger">{notice}</Alert>:null}
    {view==='audit'?<><Card title="접근과 변경 이력" description="서버가 검증한 행위와 기기가 보고한 행위는 구분해 기록합니다. 로컬 파일 열람은 기기 보고이며 독립적으로 증명한 사실이 아닙니다.">
      <Table head={<><th>시각</th><th>행위</th><th>행위자</th><th>기록 해시</th></>}>{logs.map(l=><tr key={l.id}><td>{formatDateTime(l.occurred_at)}</td><td>{l.action}</td><td className="break-all text-xs">{l.actor_id}</td><td className="max-w-60 break-all text-xs">{l.event_hash}</td></tr>)}</Table>
      {logs.length>=200?<Button className="mt-3" disabled={pending} onClick={()=>run(async()=>{const rows=await workspaceRequest<SecurityEvent[]>('audit',{beforeId:String(logs.at(-1)!.id)});setLogs([...logs,...rows]);})}>이전 이력 더 보기</Button>:null}
    </Card></>:<>
      {!state?<p role="status">검증 기록을 불러오는 중…</p>:null}
      {view==='dashboard'&&state?<Card title="납품에서 금융 검토까지" description="ERP를 바꾸는 대신, 평소 거래 자료가 금융기관이 확인할 수 있는 증빙으로 이어지게 합니다.">
        <ol className="grid gap-3 md:grid-cols-4">
          <li className="rounded-md border border-line p-3"><p className="text-xs text-subtle">1 · 거래 가져오기</p><p className="mt-1 font-semibold">{isFinancial?'공급기업이 등록':`${current.filter(event=>event.supplier_id===companyId).length}건 등록`}</p><p className="mt-1 text-xs text-muted">CSV·XLSX와 원본은 기업 기기에서 처리</p>{!isFinancial?<Link className="mt-2 inline-block text-sm text-accent hover:underline" href="/imports">파일 가져오기</Link>:null}</li>
          <li className="rounded-md border border-line p-3"><p className="text-xs text-subtle">2 · 거래 상대방 확인</p><p className="mt-1 font-semibold">{isFinancial?'당사자가 사실 확인':`${current.filter(event=>state.decisions.some(decision=>decision.event_id===event.id&&decision.decision==='confirmed')).length}건 확인`}</p><p className="mt-1 text-xs text-muted">정정·이의도 기존 기록을 남겨 처리</p>{!isFinancial?<Link className="mt-2 inline-block text-sm text-accent hover:underline" href="/deliveries">확인 현황</Link>:null}</li>
          <li className="rounded-md border border-line p-3"><p className="text-xs text-subtle">3 · 거래별 제공 동의</p><p className="mt-1 font-semibold">{isFinancial?`${state.grants.filter(grant=>grant.recipient_id===companyId).length}건 수신`:`${state.grants.filter(grant=>grant.supplier_id===companyId).length}건 제공 이력`}</p><p className="mt-1 text-xs text-muted">관리자가 금융기관·범위·기간을 선택</p><Link className="mt-2 inline-block text-sm text-accent hover:underline" href="/financing">{isFinancial?'검토 자료 보기':'금융 준비 확인'}</Link></li>
          <li className="rounded-md border border-line p-3"><p className="text-xs text-subtle">4 · 금융기관 심사</p><p className="mt-1 font-semibold">기관이 별도 판단</p><p className="mt-1 text-xs text-muted">플랫폼은 금융 승인·금리·실행을 결정하지 않음</p>{isFinancial?<Link className="mt-2 inline-block text-sm text-accent hover:underline" href="/financing">검토 자료 만들기</Link>:null}</li>
        </ol>
      </Card>:null}
      {!isFinancial?<Card title={view==='deliveries'?'상대방 확인':'서버에 등록된 최소 거래정보'} description="품목·수량·단가·원본 파일은 포함하지 않습니다. 정정하면 새 확인과 새 제공 동의가 필요합니다.">
        <Table head={<><th>거래일·당사자</th><th>금액·만기</th><th>확인</th><th>작업</th></>}>{current.filter(e=>view!=='deliveries'||e.buyer_id===companyId).map(e=>{
          const decision=state?.decisions.find(d=>d.event_id===e.id);
          return <tr key={e.id}><td>{e.delivered_on}<p className="text-xs">{e.supplier_number} → {e.buyer_number}</p>{e.previous_id?<p className="text-xs text-muted">이전 기록의 {e.reason_code==='cancellation'?'취소':'정정'}</p>:null}</td>
            <td>{formatRecordAmount(e.amount)}<p className="text-xs">{e.due_on}</p></td><td>{decision?.decision==='confirmed'?'확인 완료':decision?.decision==='disputed'?'이의 제기':'확인 대기'}</td>
            <td>{e.buyer_id===companyId&&!decision?<form onSubmit={event=>{event.preventDefault();const f=new FormData(event.currentTarget);const value=String(f.get('decision'));run(async()=>{await workspaceRequest('decide',{eventId:e.id,decision:value==='accepted'?'confirmed':'disputed',reasonCode:value});await refresh();});}} className="flex gap-2">
              <Select name="decision" aria-label="거래 확인 결과"><option value="accepted">거래 사실 확인</option><option value="amount">금액 이의</option><option value="date">날짜 이의</option><option value="not_received">미수령</option><option value="other">기타 이의</option></Select><Button size="sm" disabled={pending}>기록</Button>
            </form>:e.supplier_id===companyId&&isAdmin&&decision?.decision==='confirmed'&&e.reason_code!=='cancellation'?<Button size="sm" disabled={pending} onClick={()=>setGrantTarget(e.id)}>건별 제공 동의</Button>:null}</td></tr>;
        })}</Table>
      </Card>:null}
      {grantTarget?<Card title="금융기관에 제공할 범위 확인"><form onSubmit={grant} className="max-w-xl space-y-3">
        <p>선택한 거래 1건의 당사자·금액·날짜·만기일·생성/확인 주체와 시각·증빙 해시·관련 정정 이력을 제공합니다. 목적은 매출채권 사실 증빙 검토입니다. 품목·수량·단가·원본은 제공하지 않습니다.</p>
        <Field label="제공받을 금융기관 사업자등록번호"><Input name="recipient" pattern="[0-9]{10}" maxLength={10} required/></Field>
        <Field label="열람 허용 기간"><Select name="hours"><option value="24">24시간</option><option value="72">3일</option><option value="168">7일</option></Select></Field>
        <label className="flex gap-2 text-sm"><input type="checkbox" name="consent" required/>제공받는 기관·목적·거래 1건·정보 범위·기간을 확인하고 동의합니다.</label>
        <p className="text-xs text-muted">동의하지 않아도 장부를 이용할 수 있습니다. 철회·만료 후 새 조회는 차단되지만 이미 내려받은 자료는 회수할 수 없습니다. 수신 기관의 보유·파기는 별도 약정에 따릅니다.</p>
        <Button disabled={pending}>동의하고 열람 허용</Button><Button type="button" variant="secondary" onClick={()=>setGrantTarget('')}>닫기</Button>
      </form></Card>:null}
      <Card title="건별 제공 이력"><Table head={<><th>거래·수신 기관</th><th>만료</th><th>상태</th><th>작업</th></>}>{(state?.grants??[]).map(g=><tr key={g.id}>
        <td className="max-w-60 break-all text-xs">{g.event_id}<p>{g.recipient_id}</p></td><td>{formatDateTime(g.expires_at)}</td><td>{g.revoked?'철회':new Date(g.expires_at)<=new Date()?'만료':'허용'}</td>
        <td><div className="flex flex-wrap gap-2">{g.recipient_id===companyId?<><Button size="sm" disabled={pending} onClick={()=>read(g,false)}>열람</Button><Button size="sm" disabled={pending} onClick={()=>read(g,true)}>증빙 내려받기</Button></>:isAdmin&&!g.revoked?<Button size="sm" variant="danger" disabled={pending} onClick={()=>run(async()=>{await workspaceRequest('revoke',{grantId:g.id});await refresh();})}>동의 철회</Button>:null}</div></td>
      </tr>)}</Table></Card>
      {opened?<Card title="승인된 거래 증빙"><p>금액 {formatRecordAmount(opened.event.amount)} · 납품일 {opened.event.delivered_on} · 지급예정일 {opened.event.due_on}</p><p>거래 상대방 {opened.event.buyer_number}</p><p className="mt-3 break-all text-xs text-muted">증빙 해시 {opened.event.document_hash}</p><Button variant="secondary" className="mt-3" onClick={()=>setOpened(null)}>닫기</Button></Card>:null}
    </>}
  </div>;
}
