import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Supabase 세션 갱신 전용 프록시 (Next.js 16 에서 middleware 가 proxy 로 이름이 바뀌었다).
 *
 * 여기서 라우트 접근 통제를 하지 않는다. 인증·테넌트 판정은
 *   1) app/(app)/layout.tsx 의 서버 측 가드
 *   2) DB 의 RLS
 * 두 곳에서 이뤄진다. 프록시는 만료가 임박한 토큰을 갱신해 쿠키를 다시 심는 역할만 한다.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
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
