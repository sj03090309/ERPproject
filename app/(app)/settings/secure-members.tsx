'use client';
import { useEffect, useState, useTransition } from 'react';
import { Alert, Box, Button, Choice, Field, Input, RowDetail, Rows } from '@/components/ui';
import { workspaceRequest } from '@/lib/security/api';
import { inviteUser } from '@/app/actions/members';
import type { Member } from '@/lib/security/workspace';

/** 구성원 목록과 초대. 한 사람을 누르면 권한·접근을 바꾸는 칸이 나온다. */
export function SecureMembers({userId}:{userId:string}){
  const [members,setMembers]=useState<Member[]|null>(null);const [notice,setNotice]=useState<{tone:'ok'|'danger';text:string}|null>(null);const [pending,start]=useTransition();
  const [inviting,setInviting]=useState(false);
  useEffect(()=>{let active=true;workspaceRequest<Member[]>('members').then(m=>{if(active)setMembers(m);}).catch(()=>{if(active)setNotice({tone:'danger',text:'구성원을 불러오지 못했어요.'});});return()=>{active=false;};},[]);
  function run(fn:()=>Promise<void>,done='바꿨어요.'){start(async()=>{try{setNotice(null);await fn();setMembers(await workspaceRequest<Member[]>('members'));setNotice({tone:'ok',text:done});}catch(e){setNotice({tone:'danger',text:e instanceof Error?e.message:'바꾸지 못했어요.'});}});}
  return <Box title="구성원" id="members">
    {notice?<div className="mb-3"><Alert tone={notice.tone}>{notice.text}</Alert></div>:null}
    {members===null&&!notice?<p role="status" className="py-4 text-[15px] text-muted">구성원을 불러오는 중…</p>:null}
    <Rows label="구성원 목록">
      {(members??[]).map(m=>m.id===userId
        ?<li key={m.id}><div className="row"><span className="row-main"><span className="row-title">{m.name} (나)</span><span className="row-sub">{m.email}</span></span><span className="row-side"><span className="row-note tone-muted">{m.role==='admin'?'관리자':'담당자'}</span></span></div></li>
        :<RowDetail key={m.id} title={m.name} sub={m.email} note={m.is_active?(m.role==='admin'?'관리자':'담당자'):'접근 중지'} tone={m.is_active?'muted':'danger'}>
          <form className="space-y-4" onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);const active=form.get('active')==='on';
            // 접근 중지는 즉시 적용되므로, 누르는 순간 결과를 알려 확인받는다.
            if(m.is_active&&!active&&!window.confirm(`${m.name}님의 접근을 막을까요? 지금 로그인된 화면에서도 바로 로그아웃돼요. 그 기기에 남은 장부는 회사 기기 관리 절차로 회수해 주세요.`))return;
            run(()=>workspaceRequest('member_access',{userId:m.id,role:String(form.get('role')),active}),`${m.name}님의 권한을 바꿨어요.`);}}>
            <Choice legend="권한" name="role" defaultValue={m.role} options={[{value:'staff',label:'담당자',hint:'기록·확인'},{value:'admin',label:'관리자',hint:'구성원·제출 서류까지'}]}/>
            <label className="flex min-h-11 items-center gap-3 text-[16px]"><input type="checkbox" name="active" defaultChecked={m.is_active} className="size-5 accent-accent"/>로그인해서 쓸 수 있어요</label>
            <Button disabled={pending}>바꾸기</Button>
          </form>
        </RowDetail>)}
    </Rows>
    {inviting?<form className="mt-4 space-y-4 rounded-2xl bg-background p-4" onSubmit={event=>{event.preventDefault();const form=event.currentTarget;const data=new FormData(form);const email=String(data.get('email'));run(async()=>{const result=await inviteUser({email,role:data.get('role')==='admin'?'admin':'staff'});if(!result.ok)throw new Error(result.error.message);form.reset();setInviting(false);},`${email}에 초대를 만들었어요. 이 이메일로 가입하고 로그인하면 회사에 들어올 수 있어요.`);}}>
      <Field label="초대할 사람의 이메일"><Input name="email" type="email" required placeholder="name@company.co.kr"/></Field>
      <Choice legend="권한" name="role" defaultValue="staff" options={[{value:'staff',label:'담당자'},{value:'admin',label:'관리자'}]}/>
      <div className="flex gap-2"><Button className="flex-1" disabled={pending}>초대하기</Button><Button type="button" variant="soft" onClick={()=>setInviting(false)}>닫기</Button></div>
    </form>:<Button variant="soft" className="mt-3 w-full" onClick={()=>setInviting(true)}>+ 직원 초대하기</Button>}
  </Box>;
}
