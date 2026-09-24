import { safeReturnPath } from '@/lib/security/return-path';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSessionProfile } from '@/app/actions/auth';
import { AppearanceSetting } from '@/components/appearance-setting';
import { Brand, BrandMark } from '@/components/brand';
import { BRAND } from '@/lib/brand';
import { NavigationIcon } from '@/components/navigation-icon';
import { localTestAccounts } from '@/lib/security/test-accounts';
import { LoginForm } from './login-form';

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
          <p className="auth-intro">입출고와 거래 확인, 제출할 자료까지.<br />우리 회사의 업무를 모아크에서 이어가세요.</p>
          <ol className="auth-workflow" aria-label="기업 거래 업무 흐름">
            {[
              { icon: 'inventory', title: '거래 기록' },
              { icon: 'deliveries', title: '상대방 확인' },
              { icon: 'financing', title: '증빙 준비' },
            ].map((step) => <li key={step.icon}>
              <span className="auth-step-icon"><NavigationIcon name={step.icon} /></span>
              <span>{step.title}</span>
            </li>)}
          </ol>
        </div>
        <p className="auth-story-note">원본은 회사에. 확인에 필요한 정보만 플랫폼에.</p>
      </section>
      <section className="auth-entry" aria-label="계정 접속">
        <nav className="auth-entry-nav" aria-label="로그인 화면 메뉴">
          <Link href="/trust">서비스 안내</Link>
          <AppearanceSetting />
        </nav>
        <div className="auth-panel">
          <LoginForm
            returnTo={returnTo}
            linkError={session.expired ? 'session_expired' : params.error}
            // 로컬 테스트 서버에서만 채워진다. 운영에서는 빈 배열이라 비밀번호가 브라우저로 가지 않는다.
            testAccounts={localTestAccounts()}
          />
          <p className="auth-help">처음 이용하시나요? 계정을 만든 뒤 회사 정보를 등록해 주세요.</p>
        </div>
        <footer className="auth-footer"><span>© {BRAND.englishName}</span><Link href="/trust">데이터 보호 방식</Link></footer>
      </section>
    </main>
  );
}
