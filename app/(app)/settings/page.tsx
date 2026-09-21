import { getSessionProfile } from '@/app/actions/auth';
import { getCompanyKeyStatus } from '@/app/actions/keys';
import { Alert, Badge, Card, PageHeader, formatBusinessNumber } from '@/components/ui';
import { CompanyFolderSettings } from './company-folder-settings';
import { RecipientKeyManager } from './recipient-key-manager';
import { SecureMembers } from './secure-members';
import { StorageHealth } from './storage-health';

export default async function SettingsPage() {
  const session = await getSessionProfile();
  const profile = session.authenticated ? session.profile : null;
  if (!profile) return null;

  const isFinancial = profile.company.company_type === 'financial_institution';
  const isAdmin = profile.role === 'admin';
  const onPrem = process.env.NAPUM_DEPLOYMENT_MODE === 'on-prem';
  const keyStatus = isFinancial ? await getCompanyKeyStatus() : null;
  const title = isFinancial
    ? isAdmin ? '기관 관리' : '기관 보안 설정'
    : isAdmin ? '기업 관리' : '보관 및 설정';

  return (
    <>
      <PageHeader
        title={title}
        description={isFinancial
          ? '검토 자료를 받는 키와 기관 구성원 권한을 관리합니다.'
          : '기기 보관 상태와 회사 구성원 권한을 관리합니다.'}
        actions={<Badge tone={isAdmin ? 'accent' : 'neutral'}>{isAdmin ? '관리자' : '담당자'}</Badge>}
      />
      <div className="space-y-5">
        <Card title={isFinancial ? '기관 정보' : '기업 정보'}>
          <p className="font-semibold">{profile.company.name}</p>
          <p className="mono mt-1 text-[12px] text-muted">
            {formatBusinessNumber(profile.company.business_registration_number)}
          </p>
          <p className="mt-3 text-sm leading-6 text-muted">
            {isFinancial
              ? '모든 계정은 추가 인증을 사용하며, 기업이 동의한 거래만 정해진 기간 동안 확인할 수 있습니다.'
              : '모든 계정은 추가 인증을 사용합니다. 원본과 복호화 키는 기기 밖으로 보내지 않습니다.'}
          </p>
        </Card>

        <Card title="사용 방식">
          <p className="font-semibold">{onPrem ? '선택형 회사 내부 운영' : '무설치 웹 사용'}</p>
          <p className="mt-2 text-sm leading-6 text-muted">
            {onPrem
              ? '직원은 설치 없이 브라우저로 사용하고 서버 구성만 회사 내부 장비에서 실행합니다.'
              : isFinancial
                ? '웹에서 바로 사용하며, 검토 권한은 거래별 동의 범위와 만료 시각에 따라 제한됩니다.'
                : '웹에서 바로 사용합니다. 상세자료는 이 기기에 암호화하고 서버에는 확인에 필요한 최소정보만 보냅니다.'}
          </p>
        </Card>

        {isFinancial && keyStatus?.ok ? (
          <RecipientKeyManager
            publicKeyRegisteredAt={keyStatus.data.publicKeyRegisteredAt}
            canRegister={keyStatus.data.isAdmin}
          />
        ) : null}
        {isFinancial && keyStatus && !keyStatus.ok ? (
          <Alert tone="danger" title="수신용 키 상태를 확인하지 못했습니다">
            {keyStatus.error.message}
          </Alert>
        ) : null}

        {!isFinancial ? <StorageHealth /> : null}
        {!isFinancial ? <CompanyFolderSettings companyId={profile.company.id} userId={profile.userId} /> : null}

        {isAdmin ? (
          <SecureMembers userId={profile.userId} />
        ) : (
          <Alert tone="info" title={isFinancial ? '기관 구성원 관리는 관리자 권한입니다' : '기업 구성원 관리는 관리자 권한입니다'}>
            내 기기 보관과 보안 상태는 직접 확인할 수 있습니다. 구성원 초대와 권한 변경은 관리자에게 요청해 주세요.
          </Alert>
        )}
      </div>
    </>
  );
}
