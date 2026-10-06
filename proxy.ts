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

  // 로그인 쿠키가 없는 요청(공개 화면·상태 확인·첫 방문)은 갱신할 세션이 없다.
  // supabase-js 기본 저장 키는 `sb-<주소 첫 부분>-auth-token`(긴 값은 `.0`·`.1` 로 나뉨)이다.
  if (!request.cookies.getAll().some(({ name }) => name.startsWith('sb-') && name.includes('-auth-token'))) return response;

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

  try {
    await supabase.auth.getUser();
  } catch {
    // 갱신 요청이 네트워크 오류로 던져도 요청 전체를 500 으로 끝내지 않는다.
    // 쿠키를 새로 심지 못했을 뿐이고, 접근 판정은 레이아웃 가드와 DB 가 다시 하므로 닫힌 채로 남는다.
  }

  return response;
}

// /api/visit 는 쿠키를 쓰지 않는 방문 집계라 세션 갱신(Auth 호출)을 거치지 않는다.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/visit$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
