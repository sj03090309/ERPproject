'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { trustedGatewayUrl, trustedSiteOrigin } from '@/lib/security/policy';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';

const timestampSchema = z.string().datetime({ offset: true });

const overviewSchema = z.object({
  platformAdminCount: z.number().int().nonnegative(),
  activeCompanyHoldCount: z.number().int().nonnegative(),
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

const incidentReferenceSchema = z.string().trim().min(3).max(64).regex(
  /^[A-Za-z0-9][A-Za-z0-9._/-]{2,63}$/,
);

const incidentLookupSchema = z.object({
  businessRegistrationNumber: z.string().regex(/^\d{10}$/),
  incidentReference: incidentReferenceSchema,
}).strict();

const suspensionReasonSchema = z.enum([
  'suspected_account_takeover',
  'suspected_data_exposure',
  'malicious_activity',
  'customer_request',
]);

const restorationReasonSchema = z.enum([
  'threat_contained',
  'identity_verified',
  'false_positive',
  'customer_request',
]);

const companyHoldSchema = z.discriminatedUnion('holdActive', [
  z.object({
    companyId: z.string().uuid(),
    holdActive: z.literal(true),
    reasonCode: suspensionReasonSchema,
    incidentReference: incidentReferenceSchema,
    confirmed: z.literal(true),
  }).strict(),
  z.object({
    companyId: z.string().uuid(),
    holdActive: z.literal(false),
    reasonCode: restorationReasonSchema,
    incidentReference: incidentReferenceSchema,
    confirmed: z.literal(true),
  }).strict(),
]);

const customerUserAccessSchema = z.discriminatedUnion('active', [
  z.object({
    userId: z.string().uuid(),
    active: z.literal(false),
    reasonCode: suspensionReasonSchema,
    incidentReference: incidentReferenceSchema,
    confirmed: z.literal(true),
  }).strict(),
  z.object({
    userId: z.string().uuid(),
    active: z.literal(true),
    reasonCode: restorationReasonSchema,
    incidentReference: incidentReferenceSchema,
    confirmed: z.literal(true),
  }).strict(),
]);

const incidentTargetSchema = z.object({
  company: z.object({
    id: z.string().uuid(),
    name: z.string().min(1),
    businessRegistrationNumber: z.string().regex(/^\d{10}$/),
    companyType: z.enum(['supplier', 'buyer']),
    tier: z.number().int().min(1).max(5).nullable(),
  }).strict(),
  access: z.object({
    held: z.boolean(),
    changedAt: timestampSchema.nullable(),
    reasonCode: z.string().nullable(),
    incidentReference: z.string().nullable(),
  }).strict(),
  security: z.object({
    deniedCount24h: z.number().int().nonnegative(),
    rateLimitedCount24h: z.number().int().nonnegative(),
    lastEventAt: timestampSchema.nullable(),
  }).strict(),
  members: z.array(z.object({
    userId: z.string().uuid(),
    name: z.string().min(1),
    email: z.string().email(),
    role: z.enum(['admin', 'staff']),
    active: z.boolean(),
    createdAt: timestampSchema,
  }).strict()),
}).strict();

export type PlatformAdminOverview = z.infer<typeof overviewSchema>;
export type PlatformAdministrator = z.infer<typeof administratorSchema>;
export type PlatformIncidentTarget = z.infer<typeof incidentTargetSchema>;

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

export async function lookupPlatformIncidentTarget(
  input: z.input<typeof incidentLookupSchema>,
): Promise<ActionResult<PlatformIncidentTarget | null>> {
  const parsed = incidentLookupSchema.safeParse(input);
  if (!parsed.success) {
    return fail('VALIDATION_FAILED', '사업자등록번호와 사건번호를 확인해 주세요.');
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_incident_target', {
    p_business_registration_number: parsed.data.businessRegistrationNumber,
    p_incident_reference: parsed.data.incidentReference.toUpperCase(),
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (data === null) return ok(null);
  const target = incidentTargetSchema.safeParse(data);
  if (!target.success) return fail('UNEXPECTED', '사고 대응 대상을 검증하지 못했습니다.');
  return ok(target.data);
}

export async function setPlatformCompanyHold(
  input: z.input<typeof companyHoldSchema>,
): Promise<ActionResult<null>> {
  const parsed = companyHoldSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '회사 접근 변경값을 확인해 주세요.');

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc('platform_admin_set_company_hold', {
    p_company_id: parsed.data.companyId,
    p_hold_active: parsed.data.holdActive,
    p_reason_code: parsed.data.reasonCode,
    p_incident_reference: parsed.data.incidentReference.toUpperCase(),
    p_confirmed: parsed.data.confirmed,
  });
  if (error) return { ok: false, error: toActionError(error) };
  revalidatePath('/platform-admin');
  return ok(null);
}

export async function setPlatformCustomerUserActive(
  input: z.input<typeof customerUserAccessSchema>,
): Promise<ActionResult<null>> {
  const parsed = customerUserAccessSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '사용자 접근 변경값을 확인해 주세요.');

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc('platform_admin_set_customer_user_active', {
    p_user_id: parsed.data.userId,
    p_active: parsed.data.active,
    p_reason_code: parsed.data.reasonCode,
    p_incident_reference: parsed.data.incidentReference.toUpperCase(),
    p_confirmed: parsed.data.confirmed,
  });
  if (error) return { ok: false, error: toActionError(error) };
  revalidatePath('/platform-admin');
  return ok(null);
}
