import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { safeReturnPath } from '@/lib/security/return-path';
import { getSessionProfile } from '@/app/actions/auth';
import { PageHeader } from '@/components/ui';
import { WorkspacePanels } from './workspace-panels';
import { StorageReadiness } from './storage-readiness';
import { RoleDashboard } from '../dashboard/role-dashboard';
// 메뉴 화면은 제목만 보여 준다. 메뉴 이름과 같은 말로 다시 설명하지 않는다.
const pageTitle: Record<string, string> = {
  inbox: '알림',
  dashboard: '홈',
  imports: '파일 가져오기',
  items: '품목',
  partners: '거래처',
  inventory: '입출고',
  deliveries: '거래 확인',
  'tax-invoices': '세금계산서',
  evidence: '원본 보관',
  financing: '제출 자료',
  audit: '이용 기록',
};
export async function WorkspacePage({view='dashboard'}:{view?:string}){
  const session=await getSessionProfile();
  const returnPath=safeReturnPath((await headers()).get('x-workspace-path'))??'/'+view;
  const next=`?next=${encodeURIComponent(returnPath)}`;
  if(!session.authenticated)redirect(`/login${next}`);
  if(session.requiresReauthentication)redirect('/session-recovery');
  if(session.requiresMfa)redirect(`/mfa${next}`);
  if(session.suspended)redirect('/suspended');
  if(!session.profile)redirect('/onboarding');
  if(session.profile.company.company_type==='financial_institution')redirect('/institution-review');
  const p=session.profile;
  const isDashboard=view==='dashboard';
  const local=['dashboard','items','partners','inventory','tax-invoices','evidence','imports'].includes(view);
  const title=pageTitle[view]??'장부';
  return <>{!isDashboard?<PageHeader title={title}/>:null}
    <div className="space-y-6">
      {session.mfaBypassedForTest ? <p role="status" className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-2 text-[13px] font-semibold text-warn">테스트 서버 · 추가 인증 생략</p> : null}
      {isDashboard?<RoleDashboard companyId={p.company.id} companyName={p.company.name} companyType={p.company.company_type} role={p.role} userName={p.name}/>:null}
      {local&&isDashboard?<StorageReadiness companyId={p.company.id} userId={p.userId}/>:null}
      <WorkspacePanels companyId={p.company.id} userId={p.userId} isAdmin={p.role==='admin'} view={view} companySide={p.company.company_type === 'buyer' ? 'buyer' : 'supplier'}/>
    </div></>;
}
