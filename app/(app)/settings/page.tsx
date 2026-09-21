import { getSessionProfile } from '@/app/actions/auth';
import { Card, PageHeader } from '@/components/ui';
import { SecureMembers } from './secure-members';
import { CompanyFolderSettings } from './company-folder-settings';
import { StorageHealth } from './storage-health';
export default async function SettingsPage(){
  const session=await getSessionProfile();const p=session.authenticated?session.profile:null;
  if(!p)return null;
  const onPrem=process.env.NAPUM_DEPLOYMENT_MODE==='on-prem';
  return <><PageHeader title="기업과 보안 설정"/><div className="space-y-5"><Card title="기업 정보"><p>{p.company.name} · {p.company.business_registration_number}</p><p className="mt-2 text-sm text-muted">모든 계정은 추가 인증을 사용합니다. 복호화 키는 기기 밖으로 보내지 않습니다.</p></Card>
    <Card title="사용 방식"><p>{onPrem?'선택형 회사 내부 운영':'무설치 웹 사용'}</p><p className="mt-2 text-sm text-muted">{onPrem?'직원은 설치 없이 브라우저로 사용하고 서버 구성만 회사 내부 장비에서 실행합니다.':'웹주소로 바로 사용합니다. 품목·단가·원본은 이 기기에 암호화하고 서버에는 확인에 필요한 최소정보만 보냅니다.'}</p></Card>
    {p.company.company_type!=='financial_institution'?<StorageHealth/>:null}
    {p.company.company_type!=='financial_institution'?<CompanyFolderSettings companyId={p.company.id} userId={p.userId}/>:null}
    {p.role==='admin'?<SecureMembers userId={p.userId}/>:<p>구성원 관리는 기업 관리자에게 문의해 주세요.</p>}
  </div></>;
}
