import { getSessionProfile } from '@/app/actions/auth';
import { getCompanyKeyStatus } from '@/app/actions/keys';
import { listCompanyMembers, listInvitations } from '@/app/actions/members';
import { isNotificationDeliveryEnabled } from '@/app/actions/notifications';
import {
  Alert,
  Badge,
  COMPANY_TYPE_LABEL,
  Card,
  PageHeader,
  formatBusinessNumber,
  formatDateTime,
} from '@/components/ui';
import { MemberManager } from './member-manager';
import { RecipientKeyManager } from './recipient-key-manager';

export default async function SettingsPage() {
  const [session, keyStatus, members, invitations, mailEnabled] = await Promise.all([
    getSessionProfile(),
    getCompanyKeyStatus(),
    listCompanyMembers(),
    listInvitations(),
    isNotificationDeliveryEnabled(),
  ]);

  const profile = session.authenticated ? session.profile : null;

  if (!profile || !keyStatus.ok) {
    return (
      <>
        <PageHeader title="설정" />
        <Alert tone="danger">기업 정보를 불러오지 못했습니다.</Alert>
      </>
    );
  }

  const isFinancial = profile.company.company_type === 'financial_institution';
  const status = keyStatus.data;

  return (
    <>
      <PageHeader
        title="설정"
        description="이 플랫폼은 복호화 키를 보관하지 않습니다. 키 관리 방식만 여기서 확인·설정합니다."
      />

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Card title="기업 정보">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-2 text-[13px]">
            <dt className="text-subtle">기업명</dt>
            <dd className="font-medium">{profile.company.name}</dd>

            <dt className="text-subtle">사업자등록번호</dt>
            <dd className="mono flex flex-wrap items-center gap-2">
              {formatBusinessNumber(profile.company.business_registration_number)}
              {profile.company.business_verified_at ? (
                <Badge tone="ok">국세청 진위확인 완료</Badge>
              ) : (
                <Badge tone="warn">미확인</Badge>
              )}
            </dd>

            {profile.company.business_verified_at ? (
              <>
                <dt className="text-subtle">확인 시각</dt>
                <dd className="tnum text-muted">
                  {formatDateTime(profile.company.business_verified_at)}
                </dd>
              </>
            ) : null}

            {profile.company.business_start_date ? (
              <>
                <dt className="text-subtle">개업일자</dt>
                <dd className="tnum">{profile.company.business_start_date}</dd>
              </>
            ) : null}

            <dt className="text-subtle">기업 유형</dt>
            <dd>
              {COMPANY_TYPE_LABEL[profile.company.company_type]}
              {profile.company.tier ? ` · ${profile.company.tier}차` : ''}
            </dd>

            <dt className="text-subtle">내 권한</dt>
            <dd>{profile.role === 'admin' ? '관리자' : '담당자'}</dd>
          </dl>

          <p className="mt-3 text-[12px] text-muted">
            사업자등록번호와 기업 유형은 변경할 수 없습니다. 기업 유형이 바뀌면 열람 권한 경계가
            달라지기 때문입니다.
          </p>
        </Card>

        {isFinancial ? (
          <RecipientKeyManager
            publicKeyRegisteredAt={status.publicKeyRegisteredAt}
            canRegister={status.isAdmin}
          />
        ) : (
          <Card title="원본 암호화 키">
            {status.encryptionSalt ? (
              <>
                <Alert tone="ok" title="키 파라미터 등록됨">
                  증빙 화면에서 암구문을 입력하면 항상 같은 키가 유도됩니다.
                </Alert>
                <dl className="mt-3 grid grid-cols-[7rem_1fr] gap-y-2 text-[13px]">
                  <dt className="text-subtle">salt</dt>
                  <dd className="mono break-all">{status.encryptionSalt}</dd>
                </dl>
                <p className="mt-3 text-[12px] text-muted">
                  salt 는 비밀이 아니므로 서버가 보관합니다. 분실 시 기존 증빙을 영구히 열 수 없기
                  때문입니다. <b>암구문은 저장하지 않습니다</b> — 잊으면 복구할 수 없습니다.
                </p>
              </>
            ) : (
              <Alert tone="info" title="아직 초기화되지 않았습니다">
                증빙 화면에서 첫 문서를 암호화할 때 salt 가 자동으로 생성됩니다
                {status.isAdmin ? '.' : ' (관리자만 초기화할 수 있습니다).'}
              </Alert>
            )}
          </Card>
        )}
      </div>

      <div className="mt-4">
        {mailEnabled ? (
          <Alert tone="ok" title="알림 메일이 발송됩니다">
            초대 · 납품 확인 요청 · 열람 요청이 생기면 상대 기업 관리자에게 메일이 나갑니다.
            수신자 주소는 데이터베이스 안에서만 처리되며 이 화면을 포함해 어디에도 노출되지 않습니다.
          </Alert>
        ) : (
          <Alert tone="warn" title="알림 메일이 발송되지 않습니다">
            발송 설정이 아직 없습니다. 초대를 만들거나 확인을 요청한 뒤에는 상대방에게 직접
            알려 주셔야 합니다. (설정하면 그 즉시 자동으로 나갑니다 — 재배포가 필요 없습니다)
          </Alert>
        )}

        <div className="mt-4" />
        <MemberManager
          members={members.ok ? members.data : []}
          invitations={invitations.ok ? invitations.data : []}
          isAdmin={profile.role === 'admin'}
        />
      </div>

      <div className="mt-4">
        <Card title="이 플랫폼이 보관하지 않는 것">
          <ul className="space-y-1.5 text-[13px] text-muted">
            <li>· 원본 파일의 평문 — 브라우저에서 암호화된 뒤에 업로드됩니다</li>
            <li>· 원본 암호화 키와 암구문 — salt 만 보관하며, 키는 매번 브라우저에서 유도됩니다</li>
            <li>· 봉인 전달용 비밀키 — 수신 기업이 직접 보관합니다</li>
          </ul>
          <p className="mt-3 text-[12px] text-subtle">
            보관하는 것: 평문의 SHA-256 커밋먼트, 암호문, 봉인된 키(수신 기업만 열 수 있음),
            그리고 모든 접근·검증 기록.
          </p>
        </Card>
      </div>
    </>
  );
}
