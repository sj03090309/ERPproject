import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { safeReturnPath } from '@/lib/security/return-path';
import { getSessionProfile } from '@/app/actions/auth';
import { PageHeader } from '@/components/ui';
import { SubNav } from '@/components/sub-nav';
import { WorkspacePanels } from './workspace-panels';
import { RoleDashboard } from '../dashboard/role-dashboard';

// 메뉴 화면은 제목만 보여 준다. 장부 아래 화면(품목·거래처·서류·파일 가져오기)은 모두 '장부'다.
const pageTitle: Record<string, string> = {
  inbox: '알림',
  imports: '장부',
  items: '장부',
  partners: '장부',
  inventory: '장부',
  deliveries: '거래 확인',
  'tax-invoices': '장부',
  evidence: '장부',
  financing: '제출 서류',
  audit: '이용 기록',
};
const LEDGER_TABS = [
  { href: '/inventory', label: '거래', match: ['/imports'] },
  { href: '/items', label: '품목' },
  { href: '/partners', label: '거래처' },
  { href: '/evidence', label: '서류', match: ['/tax-invoices'] },
];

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
  const ledger=pageTitle[view]==='장부';
  return <>{!isDashboard?<PageHeader title={pageTitle[view]??'장부'}/>:null}
    {ledger?<SubNav label="장부 메뉴" items={LEDGER_TABS}/>:null}
    <div className="space-y-6">
      {session.mfaBypassedForTest ? <p role="status" className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-2 text-[13px] font-semibold text-warn">테스트 서버 · 추가 인증 생략</p> : null}
      {isDashboard?<RoleDashboard companyId={p.company.id} userId={p.userId} companyType={p.company.company_type} role={p.role} userName={p.name}/>:null}
      <WorkspacePanels companyId={p.company.id} companyName={p.company.name} userId={p.userId} isAdmin={p.role==='admin'} view={view} companySide={p.company.company_type === 'buyer' ? 'buyer' : 'supplier'}/>
    </div></>;
}
