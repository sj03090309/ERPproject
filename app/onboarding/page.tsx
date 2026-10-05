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
      <p className="text-[15px] font-semibold text-muted">처음 시작하기</p>

      {pending.length > 0 ? (
        <>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">
            초대가 와 있어요
          </h1>
          <p className="mt-2 text-muted">
            초대한 회사에 들어가거나, 우리 회사를 새로 등록할 수 있어요.
          </p>

          <div className="mt-6 space-y-4">
            <InvitationAccept invitations={pending} />

            <details className="rounded-lg border border-line bg-surface">
              <summary className="cursor-pointer px-4 py-3 font-semibold">
                대신 우리 회사를 새로 등록하기
              </summary>
              <div className="border-t border-line px-4 py-4">
                <OnboardingForm />
              </div>
            </details>
          </div>
        </>
      ) : (
        <>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">회사 정보를 등록해 주세요</h1>
          <p className="mt-2 text-muted">
            사업자등록증을 옆에 두고 그대로 적어 주세요. 사업자등록번호와 회사 종류는 등록한 뒤에 바꿀 수 없어요.
          </p>

          <div className="mt-6">
            <OnboardingForm />
          </div>
        </>
      )}
    </StandaloneFrame>
  );
}
