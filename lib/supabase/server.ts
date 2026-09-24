import { cookies } from 'next/headers';
import { authCookieOptions, LOGIN_PREFERENCE_COOKIE } from '@/lib/security/login-preference';
import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

export type TypedSupabaseClient = SupabaseClient<Database>;

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`환경변수 ${name} 가 설정되지 않았습니다.`);
  }
  return value;
}

/**
 * 사용자 세션으로 동작하는 서버 클라이언트.
 * service_role 키를 사용하지 않으므로 모든 질의가 RLS 를 통과해야 한다.
 */
export async function createSupabaseServerClient(remember?: boolean): Promise<TypedSupabaseClient> {
  const cookieStore = await cookies();

  return createServerClient<Database>(
    requiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requiredEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'),
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, authCookieOptions(options, remember ?? cookieStore.get(LOGIN_PREFERENCE_COOKIE)?.value === '1'));
            });
          } catch {
            // Server Component 렌더링 중에는 쿠키를 쓸 수 없다(Next.js 제약).
            // 세션 갱신은 다음 요청에서 처리된다.
          }
        },
      },
    },
  );
}
