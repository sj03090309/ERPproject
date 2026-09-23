import 'server-only';

const testSupabaseOrigin = 'https://mjawogjncaxksgjrxput.supabase.co';

/** Only the loopback test-server command enables password-only tenant sessions. */
export function localTestMfaBypassEnabled(): boolean {
  return process.env.NODE_ENV === 'development'
    && process.env.NAPUM_LOCAL_TEST_MFA_BYPASS === '1'
    && process.env.NAPUM_LOCAL_WEB_HOST === '127.0.0.1'
    && process.env.NEXT_PUBLIC_SUPABASE_URL === testSupabaseOrigin;
}
