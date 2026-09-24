import { createBrowserClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';
import { authCookieOptions, LOGIN_PREFERENCE_COOKIE } from '@/lib/security/login-preference';
import type { Database } from '@/types/database';

/**
 * 브라우저 클라이언트. 로그인/세션 유지와 클라이언트 측 암호화 흐름에서 사용한다.
 * 민감한 원본 파일은 이 클라이언트로 업로드하기 전에 브라우저에서 암호화된다.
 */
export function createSupabaseBrowserClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: {
      getAll: () => parseCookieHeader(typeof document === 'undefined' ? '' : document.cookie).map(({name, value}) => ({name, value: value ?? ''})),
      setAll: cookies => {
        const remember = parseCookieHeader(document.cookie).some(cookie => cookie.name === LOGIN_PREFERENCE_COOKIE && cookie.value === '1');
        cookies.forEach(({name, value, options}) => { document.cookie = serializeCookieHeader(name, value, authCookieOptions(options, remember)); });
      },
    } },
  );
}
