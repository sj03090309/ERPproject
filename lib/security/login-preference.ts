import type { CookieOptions } from '@supabase/ssr';

export const LOGIN_PREFERENCE_COOKIE = 'moarc-login-persistence';
// Cookie persistence never extends the database's idle/absolute lifetime or MFA.
export const LOGIN_COOKIE_SECONDS = 12 * 60 * 60;
// 사이트가 HTTPS 로 서비스되면 로그인 쿠키에 Secure 를 붙여 평문 HTTP 로는 절대 나가지 않게 한다.
// 로컬 개발·테스트 서버(http://127.0.0.1)는 Secure 쿠키를 받지 못하는 브라우저가 있어 붙이지 않는다.
// NEXT_PUBLIC_ 값이라 브라우저 번들과 서버가 같은 판정을 한다.
const SECURE_COOKIES = (process.env.NEXT_PUBLIC_SITE_URL ?? '').startsWith('https://');
export function authCookieOptions(options: CookieOptions, remember: boolean): CookieOptions {
  const secure = SECURE_COOKIES ? { secure: true } : {};
  if (options.maxAge === 0) return { ...options, ...secure };
  return { ...options, ...secure, maxAge: remember ? LOGIN_COOKIE_SECONDS : undefined, expires: undefined };
}
