import { type EmailOtpType } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { registerSecuritySession } from '@/lib/security/session';

/** 메일 링크에서 열 수 있는 목적지. 열린 리다이렉트를 막기 위해 화이트리스트로 둔다. */
const ALLOWED_NEXT = new Set(['/reset-password', '/onboarding', '/dashboard']);
/** 메일 링크가 만들 수 있는 토큰 종류. 그 밖의 값은 verifyOtp 에 넘기지 않는다. */
const ALLOWED_TYPES = new Set<string>(['recovery', 'signup', 'email', 'invite', 'magiclink', 'email_change']);

/**
 * 메일 링크의 일회용 토큰을 세션으로 바꾼다.
 *
 * SSR 환경에서는 PKCE(code) 방식을 쓸 수 없다. code verifier 가 '요청을 보낸 브라우저'의
 * 쿠키에 있으므로, 데스크톱에서 재설정을 요청하고 휴대폰에서 메일을 열면 실패한다.
 * token_hash 는 그 제약이 없어 어느 기기에서 열어도 동작한다.
 *
 * 이 경로가 동작하려면 Supabase 대시보드의 메일 템플릿이 token_hash 를 넘겨야 한다
 * (README 의 '비밀번호 재설정' 절 참고).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const tokenHash = searchParams.get('token_hash');
  const rawType = searchParams.get('type');
  const type = rawType && ALLOWED_TYPES.has(rawType) ? (rawType as EmailOtpType) : null;
  const code = searchParams.get('code');
  const requestedNext = searchParams.get('next');
  const next = requestedNext && ALLOWED_NEXT.has(requestedNext) ? requestedNext : '/dashboard';

  // 링크의 비밀 토큰이 주소창에 남지 않게, 리다이렉트 주소에서는 지운다
  const redirectTo = request.nextUrl.clone();
  redirectTo.search = '';

  const supabase = await createSupabaseServerClient();

  // 두 형태를 모두 받는다.
  //   token_hash : 권장. 메일 템플릿을 바꿔 두면 이 형태로 온다. 기기 제약이 없다.
  //   code       : 기본 템플릿(PKCE). code verifier 가 '요청을 보낸 브라우저' 쿠키에
  //                있으므로 같은 브라우저에서 열어야 동작한다. 템플릿을 아직 바꾸지
  //                않은 환경에서도 재설정이 되도록 남겨 둔 폴백이다.
  const error = tokenHash && type
    ? (await supabase.auth.verifyOtp({ type, token_hash: tokenHash })).error
    : code
      ? (await supabase.auth.exchangeCodeForSession(code)).error
      : { message: 'missing_token' };

  if (error) {
    redirectTo.pathname = '/login';
    // 만료·사용 완료·다른 기기를 구분하지 않는다. 사용자가 할 일은 어느 쪽이든 같다.
    redirectTo.searchParams.set('error', tokenHash || code ? 'link_expired' : 'link_invalid');
    return NextResponse.redirect(redirectTo);
  }

  if (!await registerSecuritySession(supabase)) {
    await supabase.auth.signOut({ scope: 'local' });
    redirectTo.pathname = '/login';
    redirectTo.searchParams.set('error', 'session_start_failed');
    return NextResponse.redirect(redirectTo);
  }

  redirectTo.pathname = next;
  return NextResponse.redirect(redirectTo);
}
