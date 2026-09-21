'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { trustedGatewayUrl, trustedSiteOrigin } from '@/lib/security/policy';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';

const timestampSchema = z.string().datetime({ offset: true });

const overviewSchema = z.object({
  companyCount: z.number().int().nonnegative(),
  activeUserCount: z.number().int().nonnegative(),
  suspendedUserCount: z.number().int().nonnegative(),
  newCompanyCount30d: z.number().int().nonnegative(),
  pendingInstitutionCount: z.number().int().nonnegative(),
  approvedInstitutionCount: z.number().int().nonnegative(),
  platformAdminCount: z.number().int().nonnegative(),
  securityEventCount24h: z.number().int().nonnegative(),
  deniedSecurityEventCount24h: z.number().int().nonnegative(),
  rateLimitedSecurityEventCount24h: z.number().int().nonnegative(),
  failedNotificationCount24h: z.number().int().nonnegative(),
  unknownNotificationCount24h: z.number().int().nonnegative(),
  skippedNotificationCount24h: z.number().int().nonnegative(),
  stalledNotificationCount: z.number().int().nonnegative(),
  notificationConfigured: z.boolean(),
  lastNotificationSentAt: timestampSchema.nullable(),
  lastSecurityEventAt: timestampSchema.nullable(),
  securityChainCheckedCount: z.number().int().nonnegative(),
  securityChainRecentHealthy: z.boolean(),
}).strict();

const institutionSchema = z.object({
  companyId: z.string().uuid(),
  legalName: z.string().min(1).max(200),
  businessRegistrationNumber: z.string().regex(/^\d{10}$/),
  businessVerifiedAt: timestampSchema.nullable(),
  registeredAt: timestampSchema,
  approved: z.boolean(),
  reviewReference: z.string().nullable(),
  reviewedAt: timestampSchema.nullable(),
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
  institutions: z.array(institutionSchema),
  administrators: z.array(administratorSchema),
}).strict();

const legacyOverviewSchema = z.object({
  companyCount: z.number().int().nonnegative(),
  activeUserCount: z.number().int().nonnegative(),
  suspendedUserCount: z.number().int().nonnegative(),
  newCompanyCount30d: z.number().int().nonnegative(),
  securityEventCount24h: z.number().int().nonnegative(),
  lastSecurityEventAt: timestampSchema.nullable(),
}).strict();

const institutionReviewSchema = z.object({
  companyId: z.string().uuid(),
  decision: z.enum(['approve', 'revoke']),
  reviewReference: z.string().trim().min(3).max(120),
  confirmed: z.literal(true),
}).strict();

const administratorAccessSchema = z.object({
  userId: z.string().uuid(),
  active: z.boolean(),
  confirmed: z.literal(true),
}).strict();

export type PlatformAdminOverview = z.infer<typeof overviewSchema>;
export type InstitutionReviewItem = z.infer<typeof institutionSchema>;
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
  institutions: InstitutionReviewItem[];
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

function legacyConsole(
  overview: z.infer<typeof legacyOverviewSchema>,
  gateway: ServiceState,
): PlatformAdminConsole {
  return {
    migrationReady: false,
    institutions: [],
    administrators: [],
    serviceHealth: externalServiceHealth(gateway),
    overview: {
      ...overview,
      pendingInstitutionCount: 0,
      approvedInstitutionCount: 0,
      platformAdminCount: 0,
      deniedSecurityEventCount24h: 0,
      rateLimitedSecurityEventCount24h: 0,
      failedNotificationCount24h: 0,
      unknownNotificationCount24h: 0,
      skippedNotificationCount24h: 0,
      stalledNotificationCount: 0,
      notificationConfigured: false,
      lastNotificationSentAt: null,
      securityChainCheckedCount: 0,
      securityChainRecentHealthy: false,
    },
  };
}

export async function getPlatformAdminConsole(): Promise<ActionResult<PlatformAdminConsole>> {
  const supabase = await createSupabaseServerClient();
  // Every console RPC derives the actor from the JWT, requires AAL2, and returns
  // a fixed purpose-limited projection. No client-supplied tenant id is trusted.
  const { data, error } = await supabase.rpc('platform_admin_console');
  const gateway = await gatewayState();

  if (!error) {
    const parsed = consoleSchema.safeParse(data);
    if (!parsed.success) return fail('UNEXPECTED', '관리자 운영 응답을 검증하지 못했습니다.');
    return ok({
      ...parsed.data,
      migrationReady: true,
      serviceHealth: externalServiceHealth(gateway),
    });
  }

  // Keep the previously deployed aggregate screen usable until migration 0052
  // is applied. Mutating controls remain absent and therefore fail closed.
  const legacy = await supabase.rpc('platform_admin_overview');
  if (legacy.error) return { ok: false, error: toActionError(error) };
  const parsedLegacy = legacyOverviewSchema.safeParse(legacy.data);
  if (!parsedLegacy.success) return fail('UNEXPECTED', '관리자 현황 응답을 검증하지 못했습니다.');
  return ok(legacyConsole(parsedLegacy.data, gateway));
}

export async function reviewFinancialInstitution(
  input: z.input<typeof institutionReviewSchema>,
): Promise<ActionResult<null>> {
  const parsed = institutionReviewSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '심사 결정과 내부 확인번호를 확인해 주세요.');

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc('platform_admin_review_institution', {
    p_company_id: parsed.data.companyId,
    p_decision: parsed.data.decision,
    p_review_reference: parsed.data.reviewReference,
  });
  if (error) return { ok: false, error: toActionError(error) };
  revalidatePath('/platform-admin');
  return ok(null);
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
