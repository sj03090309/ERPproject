import { safeReturnPath } from '@/lib/security/return-path';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSessionProfile } from '@/app/actions/auth';
import { AppearanceSetting } from '@/components/appearance-setting';
import { Brand, BrandMark } from '@/components/brand';
import { BRAND } from '@/lib/brand';
import { localTestAccounts } from '@/lib/security/test-accounts';
import { LoginForm } from './login-form';
import { DEMO_ENABLED } from '@/lib/demo/enabled';
import { ServiceNotice } from '@/components/service-notice';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const [session, params] = await Promise.all([getSessionProfile(), searchParams]);
  const returnTo = safeReturnPath(params.next);
  if (session.authenticated) {
    if (session.requiresReauthentication) {
      redirect('/session-recovery');
    }
    redirect(
      session.requiresMfa
        ? `/mfa${returnTo ? `?next=${encodeURIComponent(returnTo)}` : ''}`
        : session.platformAdmin
          ? '/platform-admin'
          : session.suspended
            ? '/suspended'
            : session.profile
              ? session.profile.company.company_type === 'financial_institution'
                ? '/institution-review'
                : returnTo ?? '/dashboard'
              : '/onboarding',
    );
  }

  return (
    <main className="auth-page">
      <section className="auth-story" aria-label={`${BRAND.name} 서비스 소개`}>
        <Link href="/trust" className="auth-brand" aria-label={`${BRAND.name} 서비스 안내`}><Brand /></Link>
        <div className="auth-story-content">
          <BrandMark hero />
          <h1>거래부터 증빙까지,<br />한 흐름으로.</h1>
        </div>
      </section>
      <section className="auth-entry" aria-label="계정 접속">
        <nav className="auth-entry-nav" aria-label="로그인 화면 메뉴">
          <Link href="/trust">서비스 안내</Link>
          <AppearanceSetting />
        </nav>
        <ServiceNotice className="auth-notice" />
        <div className="auth-panel">
          <LoginForm
            returnTo={returnTo}
            linkError={session.expired ? 'session_expired' : params.error}
            // 로컬 테스트 서버에서만 채워진다. 운영에서는 빈 배열이라 비밀번호가 브라우저로 가지 않는다.
            testAccounts={localTestAccounts()}
          />
          {DEMO_ENABLED ? <Link href="/demo" prefetch={false} className="demo-entry">로그인 없이 체험하기</Link> : null}
        </div>
        <footer className="auth-footer"><span>© {BRAND.englishName}</span><span className="auth-footer-links"><Link href="/privacy" className="font-bold">개인정보 처리방침</Link><Link href="/terms">이용약관</Link><Link href="/trust">데이터 보호 방식</Link></span></footer>
      </section>
    </main>
  );
}
