import { GATEWAY_HEALTH_TIMEOUT_MS, trustedGatewayUrl } from '@/lib/security/policy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

// 익명으로 누구나 부를 수 있으므로, 호출마다 게이트웨이로 요청을 보내지 않고 짧게 결과를 재사용한다.
const CACHE_MS = 5_000;
let cached: { at: number; ok: boolean } | null = null;

export async function GET() {
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return cached.ok
      ? Response.json({ status: 'ok' }, { headers })
      : Response.json({ status: 'unavailable' }, { status: 503, headers });
  }
  try {
    const base = trustedGatewayUrl(
      process.env.SECURITY_GATEWAY_URL,
      process.env.NODE_ENV !== 'production',
      process.env.SECURITY_GATEWAY_PRIVATE_HTTP_HOST,
    );
    const response = await fetch(new URL('/healthz', base), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(GATEWAY_HEALTH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error('not ready');
    cached = { at: Date.now(), ok: true };
    return Response.json({ status: 'ok' }, { headers });
  } catch {
    cached = { at: Date.now(), ok: false };
    return Response.json({ status: 'unavailable' }, { status: 503, headers });
  }
}
