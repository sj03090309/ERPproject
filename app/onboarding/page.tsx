import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/app/actions/auth';
import { OnboardingForm } from './onboarding-form';

export default async function OnboardingPage() {
  const session = await getSessionProfile();

  if (!session.authenticated) redirect('/login');
  if (session.profile) redirect('/dashboard');

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
      <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-accent">
        1단계 · 기업 등록
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">기업 정보를 등록해 주세요</h1>
      <p className="mt-2 text-muted">
        등록한 기업이 이 계정의 테넌트가 됩니다. 사업자등록번호와 기업 유형은 등록 후 변경할 수
        없습니다 — 기업 유형이 바뀌면 열람 권한 경계가 달라지기 때문입니다.
      </p>

      <div className="mt-6">
        <OnboardingForm />
      </div>
    </main>
  );
}
