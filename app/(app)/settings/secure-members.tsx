'use client';
import { useEffect, useState, useTransition } from 'react';
import { Alert, Button, Card, Field, Input, Select } from '@/components/ui';
import { workspaceRequest } from '@/lib/security/api';
import { inviteUser } from '@/app/actions/members';
import type { Member } from '@/lib/security/workspace';
export function SecureMembers({userId}:{userId:string}){
  const [members,setMembers]=useState<Member[]>([]);const [notice,setNotice]=useState('');const [pending,start]=useTransition();
  useEffect(()=>{let active=true;workspaceRequest<Member[]>('members').then(m=>{if(active)setMembers(m);}).catch(()=>{if(active)setNotice('구성원을 불러오지 못했습니다.');});return()=>{active=false;};},[]);
  function run(fn:()=>Promise<void>){start(async()=>{try{setNotice('');await fn();setMembers(await workspaceRequest<Member[]>('members'));}catch(e){setNotice(e instanceof Error?e.message:'변경하지 못했습니다.');}});}
  return <Card title="구성원 접근권한" description="접근 중지는 기존 로그인 세션에도 즉시 적용됩니다. 기기에 보관된 자료의 회수는 회사 기기 관리 절차로 진행하세요. 초대받은 이메일로 가입·로그인하면 참여할 기업을 확인할 수 있으며, 별도 업무 알림 메일은 기본적으로 보내지 않습니다."><div className="space-y-4">
    {notice?<Alert>{notice}</Alert>:null}
    {members.map(m=><form key={m.id} className="flex flex-wrap items-center gap-3 border-b border-line pb-3" onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);const active=form.get('active')==='on';
      // 접근 중지는 즉시 적용되므로 설명을 미리 늘어놓지 않고, 누르는 순간 결과를 알려 확인받는다.
      if(m.is_active&&!active&&!window.confirm(`${m.name}님의 접근을 중지할까요? 지금 로그인된 화면에서도 바로 로그아웃됩니다. 그 기기에 저장된 자료는 회사 기기 관리 절차로 회수해 주세요.`))return;
      run(()=>workspaceRequest('member_access',{userId:m.id,role:String(form.get('role')),active}));}}>
      <span className="min-w-48">{m.name}<span className="block text-[13px] text-muted">{m.email}</span></span>
      <Select name="role" aria-label={`${m.name} 권한`} defaultValue={m.role} disabled={m.id===userId}><option value="staff">담당자</option><option value="admin">관리자</option></Select>
      <label className="flex gap-2"><input type="checkbox" name="active" defaultChecked={m.is_active} disabled={m.id===userId}/>접근 허용</label>
      {m.id!==userId?<Button disabled={pending}>적용</Button>:<span className="text-[15px]">본인</span>}
    </form>)}
    <form className="max-w-lg space-y-3" onSubmit={event=>{event.preventDefault();const form=event.currentTarget;const data=new FormData(form);run(async()=>{const result=await inviteUser({email:String(data.get('email')),role:data.get('role')==='admin'?'admin':'staff'});if(!result.ok)throw new Error(result.error.message);form.reset();setNotice('초대를 생성했습니다.');});}}>
      <Field label="초대할 이메일"><Input name="email" type="email" required/></Field><Field label="초대 권한"><Select name="role"><option value="staff">담당자</option><option value="admin">관리자</option></Select></Field>
      <Button disabled={pending}>직원 초대</Button>
    </form></div></Card>;
}
