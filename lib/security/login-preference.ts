import type { CookieOptions } from '@supabase/ssr';

export const LOGIN_PREFERENCE_COOKIE = 'moarc-login-persistence';
// Cookie persistence never extends the database's idle/absolute lifetime or MFA.
export const LOGIN_COOKIE_SECONDS = 12 * 60 * 60;
export function authCookieOptions(options: CookieOptions, remember: boolean): CookieOptions {
  if (options.maxAge === 0) return options;
  return { ...options, maxAge: remember ? LOGIN_COOKIE_SECONDS : undefined, expires: undefined };
}
