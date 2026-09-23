/** Pure policy helpers shared by the proxy and security tests. No secrets. */
// Includes the private container's cold start, not just its 2s DB readiness
// probe. Keep the caller deadline below the 14s business-request deadline.
export const GATEWAY_HEALTH_TIMEOUT_MS = 8_000;

export function trustedSiteOrigin(configured: string | undefined, development = false): string {
  if (!configured && development) return 'http://localhost:3000';
  if (!configured) throw new Error('NEXT_PUBLIC_SITE_URL is required');
  const url = new URL(configured);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      (url.protocol !== 'https:' && !(development && local && url.protocol === 'http:'))) {
    throw new Error('Invalid site origin');
  }
  return url.origin;
}

/**
 * Next.js 서버가 Go 게이트웨이에 연결할 때 사용하는 고정 주소를 검사한다.
 * 운영 기본값은 HTTPS다. 온프레미스 Docker 내부망의 평문 연결은 관리자가
 * 허용한 정확한 호스트 하나에만 열어 두고, 브라우저에는 이 설정을 노출하지 않는다.
 */
export function trustedGatewayUrl(
  configured: string | undefined,
  development = false,
  allowedPrivateHttpHost?: string,
): URL {
  if (!configured) throw new Error('SECURITY_GATEWAY_URL is required');
  const url = new URL(configured);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const allowedHost = allowedPrivateHttpHost?.trim().toLowerCase();
  const privateHttp = Boolean(allowedHost) && url.hostname.toLowerCase() === allowedHost;
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ((development && local) || privateHttp)))) {
    throw new Error('Invalid security gateway URL');
  }
  return url;
}

export function contentSecurityPolicy(nonce: string, supabaseUrl: string, development: boolean): string {
  const endpoint = new URL(supabaseUrl);
  if (endpoint.protocol !== 'https:' && !(development && ['localhost', '127.0.0.1'].includes(endpoint.hostname))) {
    throw new Error('Supabase must use HTTPS');
  }
  return [
    "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "frame-src 'none'", "manifest-src 'self'",
    "form-action 'self'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    // Keep this after script-src. Next extracts the nonce from the first
    // directive whose name starts with "script-src".
    "script-src-attr 'none'",
    // React has a few runtime style attributes; scripts never allow unsafe-inline.
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self'",
    `connect-src 'self' ${endpoint.origin}${development ? ' ws://localhost:* ws://127.0.0.1:*' : ''}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:", ...(development ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}
