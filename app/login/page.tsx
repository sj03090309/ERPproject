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
    <main className="auth-page flex flex-1 flex-col px-4 sm:px-6">
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col">
        <nav className="flex items-center justify-between border-b border-line py-5 sm:py-7" aria-label="로그인 화면 메뉴">
          <Link href="/trust" className="text-[19px] font-bold tracking-[-0.055em]">납품<span className="ml-2 border-l border-line-strong pl-2 text-[13px] font-medium tracking-normal text-muted">매출채권 증빙</span></Link>
          <Link href="/trust" className="text-[13px] font-semibold text-muted hover:text-accent">서비스 안내</Link>
        </nav>
        <div className="grid flex-1 gap-10 py-8 md:grid-cols-[minmax(0,1fr)_minmax(360px,440px)] md:items-center md:gap-16 md:py-14">
          <section className="order-2 max-w-xl md:order-1">
            <p className="text-[12px] font-bold text-accent">기업 거래를 확인 가능한 기록으로</p>
            <h1 className="mt-4 text-[30px] font-bold leading-[1.32] tracking-[-0.045em] sm:text-[39px]">납품 기록부터<br className="hidden md:block" /> 제출 자료까지, 한곳에서.</h1>
            <p className="mt-4 max-w-md text-[15px] leading-7 text-muted">거래 상대방과 사실을 확인하고, 필요한 증빙을 직접 준비합니다.</p>
            <div className="mt-8 border-t border-line pt-5">
              <h2 className="text-[13px] font-bold">정보는 필요한 만큼만 다룹니다</h2>
              <ul className="mt-3 space-y-2 text-[13px] leading-6 text-muted">
                <li>품목·단가·원본과 복호화 키는 플랫폼에 저장하지 않습니다.</li>
                <li>상대방 확인과 이의 기록은 이력으로 남습니다.</li>
                <li>금융기관 제출 파일은 기업이 직접 내려받습니다.</li>
              </ul>
              <Link href="/trust" className="mt-4 inline-flex min-h-11 items-center text-[13px] font-semibold text-accent hover:underline">데이터 보호 방식 보기 →</Link>
            </div>
          </section>

          <div className="auth-panel order-1 md:order-2">
            <LoginForm linkError={session.expired ? 'session_expired' : params.error} />
          </div>
        </div>
        <footer className="flex items-center justify-between gap-4 border-t border-line py-4 text-[12px] text-muted">
          <span>© 납품 · 기업 거래 증빙</span>
          <AppearanceSetting />
        </footer>
      </div>
    </main>
  );
}
