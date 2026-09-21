import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/app/actions/auth';
import { PageHeader } from '@/components/ui';
import { VaultPanel } from './vault-panel';
import { LedgerPanel } from './ledger-panel';
import { FinancePanel } from './finance-panel';
import { StorageReadiness } from './storage-readiness';
import { RoleDashboard } from '../dashboard/role-dashboard';
const pageCopy: Record<string, { title: string; description: string }> = {
  dashboard: { title: '홈', description: '오늘 확인할 거래와 증빙 준비 상태를 한곳에서 봅니다.' },
  imports: { title: '파일 가져오기', description: '기존 거래 파일을 먼저 검토한 뒤 필요한 행만 장부에 기록합니다.' },
  items: { title: '품목', description: '품목명과 규격은 이 기기의 암호화 보관함에만 저장됩니다.' },
  partners: { title: '거래처', description: '거래처 상세정보는 기기에 보관하고 사업자번호만 확인에 사용합니다.' },
  inventory: { title: '입출고', description: '입고와 납품을 기록하고, 외부에는 확인에 필요한 최소정보만 보냅니다.' },
  deliveries: { title: '납품 확인', description: '거래 상대방이 납품 사실을 확인하거나 이의를 기록합니다.' },
  'tax-invoices': { title: '세금계산서', description: '원본은 기기에 보관하고 거래 근거와 함께 관리합니다.' },
  evidence: { title: '원본 보관', description: '원본을 변환하지 않고 암호화해 기기와 선택한 회사 폴더에 보관합니다.' },
  financing: { title: '금융 준비', description: '확인된 매출채권 중 금융기관 검토에 제공할 수 있는 거래를 살펴봅니다.' },
  access: { title: '제공 동의', description: '거래별 제공 범위와 기간을 확인하고 언제든 새 열람을 철회합니다.' },
  inbox: { title: '검토 자료', description: '기업이 동의한 거래만 정해진 기간 동안 확인합니다.' },
  audit: { title: '이용 기록', description: '중요한 열람과 변경이 언제 누구에 의해 일어났는지 확인합니다.' },
};
export async function WorkspacePage({view='dashboard'}:{view?:string}){
  const session=await getSessionProfile();
  if(!session.authenticated)redirect('/login');
  if(session.requiresReauthentication)redirect('/session-recovery');
  if(session.requiresMfa)redirect('/mfa');
  if(session.suspended)redirect('/suspended');
  if(!session.profile)redirect('/onboarding');
  const p=session.profile;const isFinancial=p.company.company_type==='financial_institution';
  const isDashboard=view==='dashboard';
  const local=['dashboard','items','partners','inventory','tax-invoices','evidence','imports'].includes(view)&&!isFinancial;
  const copy=view==='financing'&&isFinancial
    ? {title:'은행 제출 자료',description:'기업이 동의한 거래를 확인하고 내부 심사에 바로 쓸 수 있는 검토 묶음을 만듭니다.'}
    : pageCopy[view]??{title:'장부',description:'거래와 증빙 상태를 확인합니다.'};
  return <>{!isDashboard?<PageHeader title={copy.title} description={copy.description} actions={<div className="flex flex-wrap gap-2 text-[12px] font-semibold text-muted" aria-label="현재 보안 방식"><span className="rounded-full border border-line bg-surface px-3 py-1.5">기기 암호화 보관</span><span className="rounded-full border border-line bg-surface px-3 py-1.5">추가 인증 적용</span></div>}/>:null}
    <div className="space-y-6">
      {isDashboard?<RoleDashboard companyId={p.company.id} companyName={p.company.name} companyType={p.company.company_type} role={p.role} userName={p.name}/>:null}
      {local&&isDashboard?<StorageReadiness companyId={p.company.id} userId={p.userId}/>:null}
      {local?<VaultPanel companyId={p.company.id} userId={p.userId} isAdmin={p.role==='admin'} view={view as 'dashboard'|'items'|'partners'|'inventory'|'tax-invoices'|'evidence'|'imports'}/>:null}
      {['deliveries','access','inbox','audit'].includes(view)?<LedgerPanel companyId={p.company.id} isAdmin={p.role==='admin'} isFinancial={isFinancial} view={view}/>:null}
      {view==='financing'?<FinancePanel companyId={p.company.id} isAdmin={p.role==='admin'} isFinancial={isFinancial}/>:null}
    </div></>;
}
