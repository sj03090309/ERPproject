import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/app/actions/auth';
import { LoginForm } from './login-form';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [session, params] = await Promise.all([getSessionProfile(), searchParams]);
  if (session.authenticated) {
    redirect(session.profile ? '/dashboard' : '/onboarding');
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-4xl grid gap-10 md:grid-cols-[1.1fr_1fr] md:items-center">
        <section className="max-w-lg">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-accent">
            매출채권 증빙 플랫폼
          </p>
          <h1 className="mt-3 text-[28px] font-semibold leading-tight tracking-tight">
            납품은 끝났는데
            <br />
            대금은 60일 뒤에 들어옵니다.
          </h1>
          <p className="mt-4 text-muted">
            은행의 매출채권담보대출은 이미 존재합니다. 막히는 지점은 <b>증빙</b>입니다. 이 시스템은
            납품 기록을 <b>거래 상대방이 확인한 기록</b>으로 만들고, 위변조 여부를 해시로 증명해
            금융기관이 심사할 수 있는 형태로 바꿉니다.
          </p>
          <ul className="mt-6 space-y-2.5 text-[13px] text-muted">
            <li className="flex gap-2">
              <span className="text-accent">—</span>
              원본은 브라우저에서 암호화됩니다. 플랫폼은 복호화 키를 갖지 않습니다.
            </li>
            <li className="flex gap-2">
              <span className="text-accent">—</span>
              금융기관 열람은 협력사가 동의한 거래 범위로만, 기간을 정해 열립니다.
            </li>
            <li className="flex gap-2">
              <span className="text-accent">—</span>
              누가 언제 무엇을 열람했는지는 수정·삭제할 수 없는 로그로 남습니다.
            </li>
          </ul>
        </section>

        <LoginForm linkError={params.error} />
      </div>
    </main>
  );
}
