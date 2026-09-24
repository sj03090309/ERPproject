import 'server-only';
import { isLocalTestServer } from './local-test-server.ts';

/**
 * Only the loopback test-server command enables password-only test sessions.
 *
 * 판정은 lib/security/local-test-server.ts 한 곳에 있다. 테스트 계정 목록도 같은 판정을 쓰므로
 * 두 기능이 서로 다른 조건으로 켜지는 일이 없다. `process.env.X` 를 정적으로 읽어 넘긴다.
 */
export function localTestMfaBypassEnabled(): boolean {
  return isLocalTestServer({
    NODE_ENV: process.env.NODE_ENV,
    NAPUM_LOCAL_TEST_MFA_BYPASS: process.env.NAPUM_LOCAL_TEST_MFA_BYPASS,
    NAPUM_LOCAL_WEB_HOST: process.env.NAPUM_LOCAL_WEB_HOST,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });
}
