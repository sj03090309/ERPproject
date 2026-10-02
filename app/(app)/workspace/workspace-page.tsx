import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { safeReturnPath } from '@/lib/security/return-path';
import { getSessionProfile } from '@/app/actions/auth';
import { PageHeader } from '@/components/ui';
import { WorkspacePanels } from './workspace-panels';
import { StorageReadiness } from './storage-readiness';
import { RoleDashboard } from '../dashboard/role-dashboard';
const pageCopy: Record<string, { title: string; description: string }> = {
  inbox: { title: '알림', description: '확인 요청, 이의, 다가오는 지급예정일을 한곳에서 봅니다.' },
  dashboard: { title: '홈', description: '오늘 할 일과 거래 현황을 한눈에 봅니다.' },
  imports: { title: '파일 가져오기', description: '엑셀·CSV 거래 파일을 미리 확인하고 필요한 줄만 기록합니다.' },
  items: { title: '품목', description: '거래에 쓰는 품목과 규격을 등록합니다.' },
  partners: { title: '거래처', description: '사고파는 회사의 정보를 등록합니다.' },
  inventory: { title: '입출고', description: '들어온 물건(입고)과 납품한 물건(출고)을 기록합니다.' },
  deliveries: { title: '거래 확인', description: '상대 회사가 거래 내용을 확인하거나 이의를 남깁니다.' },
  'tax-invoices': { title: '세금계산서', description: '세금계산서 원본을 이 기기에 안전하게 보관합니다.' },
  evidence: { title: '원본 보관', description: '거래명세서·계약서 같은 원본 파일을 이 기기에 안전하게 보관합니다.' },
  financing: { title: '제출 자료', description: '확인이 끝난 거래를 골라 제출할 파일로 만듭니다.' },
  audit: { title: '이용 기록', description: '누가 언제 무엇을 보고 바꿨는지 확인합니다.' },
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
      {session.mfaBypassedForTest ? <p role="status" className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-2 text-[13px] font-semibold text-warn">테스트 서버 · 추가 인증 생략</p> : null}
      {isDashboard?<RoleDashboard companyId={p.company.id} companyName={p.company.name} companyType={p.company.company_type} role={p.role} userName={p.name}/>:null}
      {local&&isDashboard?<StorageReadiness companyId={p.company.id} userId={p.userId}/>:null}
      <WorkspacePanels companyId={p.company.id} userId={p.userId} isAdmin={p.role==='admin'} view={view} companySide={p.company.company_type === 'buyer' ? 'buyer' : 'supplier'}/>
    </div></>;
}
