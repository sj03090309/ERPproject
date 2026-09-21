import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSessionProfile } from '@/app/actions/auth';
import { LoginForm } from './login-form';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [session, params] = await Promise.all([getSessionProfile(), searchParams]);
  if (session.authenticated) {
    if (session.requiresReauthentication) {
      redirect('/session-recovery');
    }
    redirect(
      session.requiresMfa
        ? '/mfa'
        : session.platformAdmin
          ? '/platform-admin'
          : session.suspended
            ? '/suspended'
            : session.profile
              ? session.profile.company.company_type === 'financial_institution'
                && !session.profile.company.institution_approved
                ? '/institution-review'
                : '/dashboard'
              : '/onboarding',
    );
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="grid w-full max-w-5xl gap-10 md:grid-cols-[1.1fr_0.9fr] md:items-center lg:gap-16">
        <section className="max-w-lg">
          <div className="mb-7 flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-[14px] bg-accent text-[17px] font-bold text-white shadow-[0_6px_18px_rgba(49,130,246,0.22)]" aria-hidden>매</span>
            <span className="font-bold tracking-[-0.02em]">매출채권 증빙</span>
          </div>
          <h1 className="text-[32px] font-bold leading-[1.25] tracking-[-0.035em] sm:text-[40px]">
            거래 기록을,
            <br />확인 가능한 증빙으로.
          </h1>
          <p className="mt-5 max-w-md text-[16px] leading-7 text-muted">
            납품 기록을 상대방과 함께 확인하고, 필요한 거래만 금융기관에 기간을 정해 제공합니다.
          </p>
          <ul className="mt-8 space-y-4 text-[14px] text-muted">
            <li className="flex gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent">1</span>
              <span><b className="font-semibold text-foreground">기기에 보관</b><br />품목·단가·원본과 복호화 키는 플랫폼에 저장하지 않습니다.</span>
            </li>
            <li className="flex gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent">2</span>
              <span><b className="font-semibold text-foreground">상대방 확인</b><br />거래 사실의 확인과 이의 기록을 변경할 수 없는 이력으로 남깁니다.</span>
            </li>
            <li className="flex gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-bold text-accent">3</span>
              <span><b className="font-semibold text-foreground">거래별 동의</b><br />제공 범위·기관·기간을 직접 확인하고 새 열람을 철회할 수 있습니다.</span>
            </li>
          </ul>
        </section>

        <div>
          <LoginForm linkError={params.error} />
          <p className="mt-4 text-center text-[12px] text-muted">
            어떤 정보를 저장하는지 궁금하신가요?{' '}
            <Link href="/trust" className="font-semibold text-accent hover:underline">데이터 보호 방식 확인</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
