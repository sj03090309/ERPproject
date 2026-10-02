import { getSessionProfile } from '@/app/actions/auth';
import { Alert, Badge, Card, PageHeader, formatBusinessNumber } from '@/components/ui';
import { CompanyFolderSettings } from './company-folder-settings';
import { SecureMembers } from './secure-members';
import { StorageHealth } from './storage-health';
import { ThemeToggle } from '@/components/theme-toggle';

export default async function SettingsPage() {
  const session = await getSessionProfile();
  const profile = session.authenticated ? session.profile : null;
  if (!profile) return null;

  const isAdmin = profile.role === 'admin';
  const onPrem = process.env.NAPUM_DEPLOYMENT_MODE === 'on-prem';

  return (
    <>
      <PageHeader
        title="설정"
        description={isAdmin ? '회사 정보, 백업, 직원 초대와 화면 표시를 관리합니다.' : '내 기기의 백업 상태와 화면 표시를 관리합니다.'}
        actions={<Badge tone={isAdmin ? 'accent' : 'neutral'}>{isAdmin ? '관리자' : '담당자'}</Badge>}
      />
      <div className="space-y-5">
        <Card title="기업 정보">
          <p className="font-semibold">{profile.company.name}</p>
          <p className="mono mt-1 text-[13px] text-muted">
            {formatBusinessNumber(profile.company.business_registration_number)}
          </p>
          <p className="mt-3 text-[15px] leading-6 text-muted">
            모든 계정은 추가 인증을 사용합니다. 원본과 복호화 키는 기기 밖으로 보내지 않습니다.
          </p>
        </Card>

        <Card title="사용 방식">
          <p className="font-semibold">{onPrem ? '선택형 회사 내부 운영' : '무설치 웹 사용'}</p>
          <p className="mt-2 text-[15px] leading-6 text-muted">
            {onPrem
              ? '직원은 설치 없이 브라우저로 사용하고 서버 구성만 회사 내부 장비에서 실행합니다.'
              : '웹에서 바로 사용합니다. 상세자료는 이 기기에 암호화하고 서버에는 확인에 필요한 최소정보만 보냅니다.'}
          </p>
        </Card>

        <StorageHealth />
        <CompanyFolderSettings companyId={profile.company.id} userId={profile.userId} />

        {isAdmin ? (
          <SecureMembers userId={profile.userId} />
        ) : (
          <Alert tone="info" title="기업 구성원 관리는 관리자 권한입니다">
            내 기기 보관과 보안 상태는 직접 확인할 수 있습니다. 구성원 초대와 권한 변경은 관리자에게 요청해 주세요.
          </Alert>
        )}
        <Card title="화면 표시" description="업무 자료에는 영향을 주지 않습니다. 이 기기의 표시 방식만 바꿉니다.">
          <ThemeToggle />
        </Card>
      </div>
    </>
  );
}
