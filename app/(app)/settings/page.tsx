import { getSessionProfile, signOut } from '@/app/actions/auth';
import { Box, Button, COMPANY_TYPE_LABEL, PageHeader, Row, Rows, formatBusinessNumber } from '@/components/ui';
import { StorageReadiness } from '../workspace/storage-readiness';
import { CompanyFolderSettings } from './company-folder-settings';
import { PasswordChange } from './password-change';
import { SecureMembers } from './secure-members';
import { StorageHealth } from './storage-health';
import { ThemeToggle } from '@/components/theme-toggle';

/** 설정. 자주 보는 것(내 정보·백업·화면)을 위에, 관리자 기능과 기록 보기를 아래에 둔다. */
export default async function SettingsPage() {
  const session = await getSessionProfile();
  const profile = session.authenticated ? session.profile : null;
  if (!profile) return null;

  const isAdmin = profile.role === 'admin';
  const onPrem = process.env.NAPUM_DEPLOYMENT_MODE === 'on-prem';

  return (
    <>
      <PageHeader title="설정" />
      <div className="stack">
        <Box title="내 정보" id="me">
          <dl className="info-list">
            <div><dt>회사</dt><dd>{profile.company.name}</dd></div>
            <div><dt>사업자등록번호</dt><dd className="tnum">{formatBusinessNumber(profile.company.business_registration_number)}</dd></div>
            <div><dt>회사 종류</dt><dd>{COMPANY_TYPE_LABEL[profile.company.company_type]}</dd></div>
            <div><dt>이름</dt><dd>{profile.name} · {isAdmin ? '관리자' : '담당자'}</dd></div>
            <div><dt>이메일</dt><dd className="break-all">{profile.email}</dd></div>
            <div><dt>사용 방식</dt><dd>{onPrem ? '회사 서버에서 사용' : '무설치 웹 사용'}</dd></div>
          </dl>
        </Box>

        <PasswordChange email={profile.email} />

        <div id="backup" className="stack scroll-mt-6">
          <StorageReadiness companyId={profile.company.id} userId={profile.userId} />
          <details className="box settings-more">
            <summary>회사 폴더에 자동으로 백업하기</summary>
            <div className="mt-4"><CompanyFolderSettings companyId={profile.company.id} userId={profile.userId} /></div>
          </details>
          <details className="box settings-more">
            <summary>이 기기의 저장 공간</summary>
            <div className="mt-4"><StorageHealth /></div>
          </details>
        </div>

        <Box title="화면 모드" id="appearance">
          <ThemeToggle />
        </Box>

        {isAdmin ? (
          <SecureMembers userId={profile.userId} />
        ) : (
          <Box title="구성원">
            <p className="text-[16px] text-muted">직원 초대와 권한 변경은 관리자에게 부탁해 주세요.</p>
          </Box>
        )}

        <Box>
          <Rows label="더 보기">
            <Row href="/audit" title="이용 기록" sub="누가 언제 무엇을 했는지 볼 수 있어요" />
            <Row href="/trust" title="서비스 안내" sub="자료를 어떻게 보호하는지 알려 드려요" />
            <Row href="/privacy" title="개인정보 처리방침" sub="어떤 정보를 얼마나 보관하는지, 탈퇴·삭제 요청 방법" />
            <Row href="/terms" title="이용약관" />
          </Rows>
        </Box>

        <form action={signOut}>
          <Button type="submit" variant="soft" size="lg" className="w-full">로그아웃</Button>
        </form>
      </div>
    </>
  );
}
