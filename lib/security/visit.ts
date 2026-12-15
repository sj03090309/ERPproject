/**
 * 방문 집계(0065)용 경로 분류와 봇 판정. 화면 단위 묶음만 DB 로 보낸다. 실제 경로·검색어·IP 는 보내지 않는다.
 * 운영자 화면은 고객 방문이 아니므로 세지 않는다.
 */
export type VisitPageGroup = 'home' | 'auth' | 'legal' | 'workspace';

const AUTH_PATHS = ['/login', '/onboarding', '/reset-password', '/mfa', '/session-recovery', '/suspended', '/auth'];
const LEGAL_PATHS = ['/trust', '/privacy', '/terms'];
const WORKSPACE_PATHS = [
  '/dashboard', '/access', '/audit', '/collections', '/deliveries', '/evidence', '/financing', '/imports', '/orders',
  '/inbox', '/inventory', '/items', '/partners', '/settings', '/tax-invoices', '/workspace',
];

function under(pathname: string, roots: string[]): boolean {
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

export function visitPageGroup(pathname: string): VisitPageGroup | null {
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.length > 256) return null;
  if (pathname === '/') return 'home';
  if (under(pathname, AUTH_PATHS)) return 'auth';
  if (under(pathname, LEGAL_PATHS)) return 'legal';
  if (under(pathname, WORKSPACE_PATHS)) return 'workspace';
  return null;
}

const BOT_PATTERN = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|embedly|monitor|uptime|curl|wget|python|go-http|java\/|okhttp|axios|node-fetch|undici/i;

export function isLikelyBot(userAgent: string): boolean {
  return userAgent.length < 12 || BOT_PATTERN.test(userAgent);
}

/**
 * Vercel 은 x-forwarded-for 를 직접 덮어써 외부에서 보낸 값을 전달하지 않는다(docs: headers/request-headers).
 * 다른 배포에서는 앞단 프록시가 같은 일을 해야 한다. 틀려도 하루 방문자 중복 제거만 흐려진다.
 */
export function clientAddress(headers: Headers): string {
  const forwarded = (headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
  return (forwarded || headers.get('x-real-ip')?.trim() || '').slice(0, 64);
}
