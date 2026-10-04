import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/app/actions/auth';
import { getMyInvitations } from '@/app/actions/members';
import { InvitationAccept } from './invitation-accept';
import { OnboardingForm } from './onboarding-form';
import { StandaloneFrame } from '@/components/standalone-frame';

export default async function OnboardingPage() {
  const session = await getSessionProfile();

  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect('/mfa');
  if (session.platformAdmin) redirect('/platform-admin');
  if (session.suspended) redirect('/suspended');
  if (session.profile) redirect('/dashboard');

  const invitations = await getMyInvitations();
  const pending = invitations.ok ? invitations.data : [];

  return (
    <StandaloneFrame width="wide">
      <p className="text-[15px] font-semibold text-muted">처음 시작하기 1단계: 소속 정하기</p>

      {pending.length > 0 ? (
        <>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">
            초대를 받으셨습니다
          </h1>
          <p className="mt-2 text-muted">
            초대받은 기업에 합류하거나, 새 기업을 직접 등록할 수 있습니다.
          </p>

          <div className="mt-6 space-y-4">
            <InvitationAccept invitations={pending} />

            <details className="rounded-lg border border-line bg-surface">
              <summary className="cursor-pointer px-4 py-3 font-semibold">
                대신 새 기업을 등록하기
              </summary>
              <div className="border-t border-line px-4 py-4">
                <OnboardingForm />
              </div>
            </details>
          </div>
        </>
      ) : (
        <>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">기업 정보를 등록해 주세요</h1>
          <p className="mt-2 text-muted">
            등록한 기업이 이 계정의 테넌트가 됩니다. 사업자등록번호와 기업 유형은 등록 후 변경할 수
            없습니다 — 기업 유형이 바뀌면 열람 권한 경계가 달라지기 때문입니다.
          </p>

          <div className="mt-6">
            <OnboardingForm />
          </div>
        </>
      )}
    </StandaloneFrame>
  );
}
