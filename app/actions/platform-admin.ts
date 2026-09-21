'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { trustedGatewayUrl, trustedSiteOrigin } from '@/lib/security/policy';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';

const timestampSchema = z.string().datetime({ offset: true });

const overviewSchema = z.object({
  platformAdminCount: z.number().int().nonnegative(),
  securityEventCount24h: z.number().int().nonnegative(),
  deniedSecurityEventCount24h: z.number().int().nonnegative(),
  rateLimitedSecurityEventCount24h: z.number().int().nonnegative(),
  lastSecurityEventAt: timestampSchema.nullable(),
  securityChainCheckedCount: z.number().int().nonnegative(),
  securityChainRecentHealthy: z.boolean(),
}).strict();

const administratorSchema = z.object({
  userId: z.string().uuid(),
  displayName: z.string().min(1).max(80),
  email: z.string().email(),
  active: z.boolean(),
  createdAt: timestampSchema,
  emailConfirmed: z.boolean(),
}).strict();

const consoleSchema = z.object({
  overview: overviewSchema,
  administrators: z.array(administratorSchema),
}).strict();

const administratorAccessSchema = z.object({
  userId: z.string().uuid(),
  active: z.boolean(),
  confirmed: z.literal(true),
}).strict();

export type PlatformAdminOverview = z.infer<typeof overviewSchema>;
export type PlatformAdministrator = z.infer<typeof administratorSchema>;

type ServiceState = 'ok' | 'configured' | 'not_configured' | 'unavailable';

export interface PlatformServiceHealth {
  database: ServiceState;
  gateway: ServiceState;
  nationalTaxService: ServiceState;
  publicSiteOrigin: ServiceState;
  checkedAt: string;
}

export interface PlatformAdminConsole {
  overview: PlatformAdminOverview;
  administrators: PlatformAdministrator[];
  serviceHealth: PlatformServiceHealth;
  migrationReady: boolean;
}

async function gatewayState(): Promise<ServiceState> {
  try {
    const base = trustedGatewayUrl(
      process.env.SECURITY_GATEWAY_URL,
      process.env.NODE_ENV !== 'production',
      process.env.SECURITY_GATEWAY_PRIVATE_HTTP_HOST,
    );
    const response = await fetch(new URL('/healthz', base), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(2_500),
    });
    return response.ok ? 'ok' : 'unavailable';
  } catch {
    return process.env.SECURITY_GATEWAY_URL ? 'unavailable' : 'not_configured';
  }
}

function siteOriginState(): ServiceState {
  try {
    trustedSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL, process.env.NODE_ENV !== 'production');
    return 'ok';
  } catch {
    return 'not_configured';
  }
}

function externalServiceHealth(gateway: ServiceState): PlatformServiceHealth {
  return {
    database: 'ok',
    gateway,
    nationalTaxService:
      process.env.NTS_BUSINESS_VALIDATION_API_KEY && process.env.BUSINESS_VERIFICATION_SECRET
        ? 'configured'
        : 'not_configured',
    publicSiteOrigin: siteOriginState(),
    checkedAt: new Date().toISOString(),
  };
}

export async function getPlatformAdminConsole(): Promise<ActionResult<PlatformAdminConsole>> {
  const supabase = await createSupabaseServerClient();
  // Every console RPC derives the actor from the JWT, requires AAL2, and returns
  // a fixed purpose-limited projection. No client-supplied tenant id is trusted.
  const { data, error } = await supabase.rpc('platform_admin_console');
  const gateway = await gatewayState();

  if (error) return { ok: false, error: toActionError(error) };
  const parsed = consoleSchema.safeParse(data);
  if (!parsed.success) return fail('UNEXPECTED', '관리자 보안 응답을 검증하지 못했습니다.');
  return ok({
    ...parsed.data,
    migrationReady: true,
    serviceHealth: externalServiceHealth(gateway),
  });
}

export async function setPlatformAdministratorActive(
  input: z.input<typeof administratorAccessSchema>,
): Promise<ActionResult<null>> {
  const parsed = administratorAccessSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '관리자 상태 변경값이 올바르지 않습니다.');

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc('platform_admin_set_active', {
    p_user_id: parsed.data.userId,
    p_active: parsed.data.active,
  });
  if (error) return { ok: false, error: toActionError(error) };
  revalidatePath('/platform-admin');
  return ok(null);
}
