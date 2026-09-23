import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSessionProfile } from '@/app/actions/auth';
import { AppearanceSetting } from '@/components/appearance-setting';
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
                ? '/institution-review'
                : '/dashboard'
              : '/onboarding',
    );
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-5xl">
        <nav className="mb-10 flex items-center justify-between gap-4 sm:mb-14" aria-label="로그인 화면 메뉴">
          <Link href="/trust" className="flex items-center gap-3 font-bold tracking-[-0.02em]">
            <span className="grid size-9 place-items-center rounded-[10px] border border-accent bg-accent text-[15px] text-accent-foreground shadow-[0_5px_14px_rgb(36_107_221/20%)]" aria-hidden>매</span>
            매출채권 증빙
          </Link>
        </nav>
        <div className="grid gap-10 md:grid-cols-[1.08fr_0.92fr] md:items-center lg:gap-16">
        <section className="max-w-lg">
          <p className="mb-4 text-[12px] font-bold tracking-[0.08em] text-accent">확인 가능한 거래 장부</p>
          <h1 className="text-[32px] font-bold leading-[1.25] tracking-[-0.035em] sm:text-[40px]">
            거래 기록을,
            <br />확인 가능한 증빙으로.
          </h1>
          <p className="mt-5 max-w-md text-[16px] leading-7 text-muted">
            납품 기록을 상대방과 함께 확인하고, 필요한 거래만 은행 제출용 파일로 자동 정리합니다.
          </p>
          <ul className="mt-8 overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
            <li className="grid grid-cols-[5rem_1fr] gap-3 border-b border-line px-4 py-3.5 text-[13px]">
              <span className="font-bold text-accent">기기 보관</span>
              <span className="leading-5 text-muted">품목·단가·원본과 복호화 키는 플랫폼에 저장하지 않습니다.</span>
            </li>
            <li className="grid grid-cols-[5rem_1fr] gap-3 border-b border-line px-4 py-3.5 text-[13px]">
              <span className="font-bold text-accent">상대 확인</span>
              <span className="leading-5 text-muted">거래 사실의 확인과 이의를 변경할 수 없는 이력으로 남깁니다.</span>
            </li>
            <li className="grid grid-cols-[5rem_1fr] gap-3 px-4 py-3.5 text-[13px]">
              <span className="font-bold text-accent">직접 제출</span>
              <span className="leading-5 text-muted">DOCX·CSV·검증 JSON을 묶어 기업이 원하는 금융기관에 직접 제출합니다.</span>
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
        <div className="mt-8 flex justify-end"><AppearanceSetting /></div>
      </div>
    </main>
  );
}
