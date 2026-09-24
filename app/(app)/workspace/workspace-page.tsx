import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { safeReturnPath } from '@/lib/security/return-path';
import { getSessionProfile } from '@/app/actions/auth';
import { PageHeader } from '@/components/ui';
import { WorkspacePanels } from './workspace-panels';
import { StorageReadiness } from './storage-readiness';
import { RoleDashboard } from '../dashboard/role-dashboard';
const pageCopy: Record<string, { title: string; description: string }> = {
  inbox: { title: '내 업무 알림', description: '확인 요청과 이의, 다가오는 지급예정일을 모아봅니다.' },
  dashboard: { title: '홈', description: '오늘 확인할 거래와 증빙 준비 상태를 한곳에서 봅니다.' },
  imports: { title: '파일 가져오기', description: '기존 거래 파일을 먼저 검토한 뒤 필요한 행만 장부에 기록합니다.' },
  items: { title: '품목', description: '거래에 사용하는 품목과 규격을 관리합니다.' },
  partners: { title: '거래처', description: '매입처와 매출처의 정보와 거래관계를 관리합니다.' },
  inventory: { title: '입출고', description: '입고와 납품 내역을 기록하고 거래 흐름을 확인합니다.' },
  deliveries: { title: '납품 확인', description: '거래 상대방이 납품 사실을 확인하거나 이의를 기록합니다.' },
  'tax-invoices': { title: '세금계산서', description: '원본은 기기에 보관하고 거래 근거와 함께 관리합니다.' },
  evidence: { title: '원본 보관', description: '거래명세서와 계약서 등 거래의 근거가 되는 원본을 보관합니다.' },
  financing: { title: '제출 자료', description: '확인된 매출채권을 점검하고 기업이 직접 제출할 묶음을 만듭니다.' },
  audit: { title: '이용 기록', description: '중요한 열람과 변경이 언제 누구에 의해 일어났는지 확인합니다.' },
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
  const copy=pageCopy[view]??{title:'장부',description:'거래와 증빙 상태를 확인합니다.'};
  return <>{!isDashboard?<PageHeader title={copy.title} description={copy.description}/>:null}
    <div className="space-y-6">
      {session.mfaBypassedForTest ? <p role="status" className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-2 text-[12px] font-semibold text-warn">테스트 서버 · 추가 인증 생략</p> : null}
      {isDashboard?<RoleDashboard companyId={p.company.id} companyName={p.company.name} companyType={p.company.company_type} role={p.role} userName={p.name}/>:null}
      {local&&isDashboard?<StorageReadiness companyId={p.company.id} userId={p.userId}/>:null}
      <WorkspacePanels companyId={p.company.id} userId={p.userId} isAdmin={p.role==='admin'} view={view} companySide={p.company.company_type === 'buyer' ? 'buyer' : 'supplier'}/>
    </div></>;
}
