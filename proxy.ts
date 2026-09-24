import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { authCookieOptions, LOGIN_PREFERENCE_COOKIE } from '@/lib/security/login-preference';
import { contentSecurityPolicy } from '@/lib/security/policy';

/**
 * Supabase 세션 갱신 전용 프록시 (Next.js 16 에서 middleware 가 proxy 로 이름이 바뀌었다).
 *
 * 여기서 라우트 접근 통제를 하지 않는다. 인증·테넌트 판정은
 *   1) app/(app)/layout.tsx 의 서버 측 가드
 *   2) DB 의 RLS
 * 두 곳에서 이뤄진다. 프록시는 만료가 임박한 토큰을 갱신해 쿠키를 다시 심는 역할만 한다.
 */
export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(nonce, process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NODE_ENV !== 'production');
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-workspace-path', request.nextUrl.pathname + request.nextUrl.search);
  requestHeaders.set('Content-Security-Policy', csp);
  const next = () => {
    requestHeaders.set('cookie', request.cookies.toString());
    const result = NextResponse.next({ request: { headers: requestHeaders } });
    result.headers.set('Content-Security-Policy', csp);
    result.headers.set('Cache-Control', 'private, no-store, max-age=0');
    return result;
  };
  let response = next();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = next();
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, authCookieOptions(options, request.cookies.get(LOGIN_PREFERENCE_COOKIE)?.value === '1'));
          });
        },
      },
    },
  );

  await supabase.auth.getUser();

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
