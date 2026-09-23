'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { GATEWAY_HEALTH_TIMEOUT_MS, trustedGatewayUrl, trustedSiteOrigin } from '@/lib/security/policy';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';

const timestampSchema = z.string().datetime({ offset: true });

const legacyOverviewSchema = z.object({
  platformAdminCount: z.number().int().nonnegative(),
  securityEventCount24h: z.number().int().nonnegative(),
  deniedSecurityEventCount24h: z.number().int().nonnegative(),
  rateLimitedSecurityEventCount24h: z.number().int().nonnegative(),
  lastSecurityEventAt: timestampSchema.nullable(),
  securityChainCheckedCount: z.number().int().nonnegative(),
  securityChainRecentHealthy: z.boolean(),
});

const overviewSchema = legacyOverviewSchema.extend({
  activeCompanyHoldCount: z.number().int().nonnegative(),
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
  hardeningVersion: z.union([z.literal(56), z.literal(60)]).optional(),
  // 0052~0054 may contain retired fields. They are stripped here and never
  // reach the browser; the remaining minimal DTO still lets us show a safe,
  // actionable migration warning instead of a generic failure.
  overview: z.union([overviewSchema, legacyOverviewSchema]),
  administrators: z.array(administratorSchema),
});

const administratorAccessSchema = z.object({
  userId: z.string().uuid(),
  active: z.boolean(),
  confirmed: z.literal(true),
}).strict();

const administratorAccessResultSchema = z.object({
  userId: z.string().uuid(),
  active: z.boolean(),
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

const rateLimitedResultSchema = z.object({
  error: z.literal('RATE_LIMITED'),
}).strict();

const companyHoldResultSchema = z.discriminatedUnion('held', [
  z.object({
    companyId: z.string().uuid(),
    held: z.literal(true),
    changedAt: timestampSchema,
    reasonCode: suspensionReasonSchema,
    incidentReference: incidentReferenceSchema,
  }).strict(),
  z.object({
    companyId: z.string().uuid(),
    held: z.literal(false),
    changedAt: timestampSchema,
    reasonCode: restorationReasonSchema,
    incidentReference: incidentReferenceSchema,
  }).strict(),
]);

const customerUserAccessResultSchema = z.discriminatedUnion('active', [
  z.object({
    userId: z.string().uuid(),
    companyId: z.string().uuid(),
    active: z.literal(false),
    changedAt: timestampSchema,
    reasonCode: suspensionReasonSchema,
    incidentReference: incidentReferenceSchema,
  }).strict(),
  z.object({
    userId: z.string().uuid(),
    companyId: z.string().uuid(),
    active: z.literal(true),
    changedAt: timestampSchema,
    reasonCode: restorationReasonSchema,
    incidentReference: incidentReferenceSchema,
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
    reasonCode: z.union([suspensionReasonSchema, restorationReasonSchema]).nullable(),
    incidentReference: incidentReferenceSchema.nullable(),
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
  }).strict()).max(200),
  memberCount: z.number().int().nonnegative(),
  membersTruncated: z.boolean(),
}).strict().superRefine((target, context) => {
  if (target.memberCount < target.members.length) {
    context.addIssue({ code: 'custom', path: ['memberCount'], message: 'memberCount is smaller than members' });
  }
  if (target.membersTruncated !== (target.memberCount > target.members.length)) {
    context.addIssue({ code: 'custom', path: ['membersTruncated'], message: 'membersTruncated is inconsistent' });
  }
  const hasAccessHistory = target.access.changedAt !== null;
  if (hasAccessHistory !== (target.access.reasonCode !== null)
    || hasAccessHistory !== (target.access.incidentReference !== null)) {
    context.addIssue({ code: 'custom', path: ['access'], message: 'access audit fields are incomplete' });
  }
});

const activeIncidentSchema = z.object({
  companyName: z.string().min(1),
  businessRegistrationNumber: z.string().regex(/^\d{10}$/),
  reasonCode: suspensionReasonSchema,
  incidentReference: incidentReferenceSchema,
  changedAt: timestampSchema,
}).strict();

const activeIncidentsSchema = z.object({
  incidents: z.array(activeIncidentSchema).max(20),
}).strict();

export type PlatformAdminOverview = z.infer<typeof overviewSchema>;
export type PlatformAdministrator = z.infer<typeof administratorSchema>;
export type PlatformIncidentTarget = z.infer<typeof incidentTargetSchema>;
export type PlatformActiveIncident = z.infer<typeof activeIncidentSchema>;

const incidentHistorySchema = z.object({
  entries: z.array(z.object({
    action: z.enum(['platform.company_access_suspended', 'platform.company_access_restored', 'platform.customer_user_suspended', 'platform.customer_user_restored', 'platform.customer_sessions_blocked']),
    occurredAt: timestampSchema,
    reasonCode: z.union([suspensionReasonSchema, restorationReasonSchema]),
    actorName: z.string(),
    userId: z.string().uuid().nullable(),
  }).strict()).max(100),
  truncated: z.boolean(),
}).strict();
export type PlatformIncidentHistory = z.infer<typeof incidentHistorySchema>;
const blockSessionsSchema = z.object({
  userId: z.string().uuid(), reasonCode: suspensionReasonSchema,
  incidentReference: incidentReferenceSchema, confirmed: z.literal(true),
}).strict();
const blockSessionsResultSchema = blockSessionsSchema.omit({ confirmed: true }).extend({
  companyId: z.string().uuid(), changedAt: timestampSchema,
}).strict();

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
  incidentResponseReady: boolean;
  sessionResponseReady: boolean;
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
      signal: AbortSignal.timeout(GATEWAY_HEALTH_TIMEOUT_MS),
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
  const [{ data, error }, gateway] = await Promise.all([
    supabase.rpc('platform_admin_console'),
    gatewayState(),
  ]);

  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) {
    return fail('RATE_LIMITED', '보호를 위해 관리자 화면 요청을 잠시 제한했습니다. 1분 후 다시 시도해 주세요.');
  }
  const parsed = consoleSchema.safeParse(data);
  if (!parsed.success) return fail('UNEXPECTED', '관리자 보안 응답을 검증하지 못했습니다.');
  const { hardeningVersion, ...consoleData } = parsed.data;
  const currentOverview = overviewSchema.safeParse(consoleData.overview);
  const incidentResponseReady = currentOverview.success;
  const overview: PlatformAdminOverview = currentOverview.success
    ? currentOverview.data
    : overviewSchema.parse({ ...consoleData.overview, activeCompanyHoldCount: 0 });
  return ok({
    ...consoleData,
    overview,
    migrationReady: hardeningVersion === 56 || hardeningVersion === 60,
    sessionResponseReady: hardeningVersion === 60,
    incidentResponseReady,
    serviceHealth: externalServiceHealth(gateway),
  });
}

export async function getPlatformIncidentHistory(input: { companyId: string; incidentReference: string }): Promise<ActionResult<PlatformIncidentHistory>> {
  const parsed = z.object({ companyId: z.string().uuid(), incidentReference: incidentReferenceSchema }).strict().safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '회사와 사건번호를 확인해 주세요.');
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_incident_history', {
    p_company_id: parsed.data.companyId, p_incident_reference: parsed.data.incidentReference.toUpperCase(),
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) return fail('RATE_LIMITED', '이력 조회가 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  const result = incidentHistorySchema.safeParse(data);
  return result.success ? ok(result.data) : fail('UNEXPECTED', '조치 이력을 검증하지 못했습니다.');
}

export async function blockPlatformCustomerSessions(input: z.input<typeof blockSessionsSchema>): Promise<ActionResult<z.infer<typeof blockSessionsResultSchema>>> {
  const parsed = blockSessionsSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '세션 차단 대상과 사유를 확인해 주세요.');
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_block_user_sessions', {
    p_user_id: parsed.data.userId, p_reason_code: parsed.data.reasonCode,
    p_incident_reference: parsed.data.incidentReference.toUpperCase(), p_confirmed: true,
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) return fail('RATE_LIMITED', '변경이 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  const result = blockSessionsResultSchema.safeParse(data);
  if (!result.success) return fail('UNEXPECTED', '세션 차단 결과를 검증하지 못했습니다.');
  revalidatePath('/platform-admin');
  return ok(result.data);
}

export async function getPlatformActiveIncidents(): Promise<ActionResult<PlatformActiveIncident[]>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_active_incidents');
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) {
    return fail('RATE_LIMITED', '사고 목록 조회가 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  }
  const parsed = activeIncidentsSchema.safeParse(data);
  if (!parsed.success) return fail('UNEXPECTED', '사고 목록 응답을 검증하지 못했습니다.');
  return ok(parsed.data.incidents);
}

export async function setPlatformAdministratorActive(
  input: z.input<typeof administratorAccessSchema>,
): Promise<ActionResult<null>> {
  const parsed = administratorAccessSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '관리자 상태 변경값이 올바르지 않습니다.');

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_set_active', {
    p_user_id: parsed.data.userId,
    p_active: parsed.data.active,
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) {
    return fail('RATE_LIMITED', '관리자 권한 변경이 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  }
  const result = administratorAccessResultSchema.safeParse(data);
  if (!result.success) return fail('UNEXPECTED', '관리자 상태 변경 결과를 검증하지 못했습니다.');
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
  if (rateLimitedResultSchema.safeParse(data).success) {
    return fail('RATE_LIMITED', '사고 대상 조회가 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  }
  if (data === null) return ok(null);
  const target = incidentTargetSchema.safeParse(data);
  if (!target.success) return fail('UNEXPECTED', '사고 대응 대상을 검증하지 못했습니다.');
  return ok(target.data);
}

export async function setPlatformCompanyHold(
  input: z.input<typeof companyHoldSchema>,
): Promise<ActionResult<z.infer<typeof companyHoldResultSchema>>> {
  const parsed = companyHoldSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '회사 접근 변경값을 확인해 주세요.');

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_set_company_hold', {
    p_company_id: parsed.data.companyId,
    p_hold_active: parsed.data.holdActive,
    p_reason_code: parsed.data.reasonCode,
    p_incident_reference: parsed.data.incidentReference.toUpperCase(),
    p_confirmed: parsed.data.confirmed,
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) {
    return fail('RATE_LIMITED', '사고 대응 변경이 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  }
  const result = companyHoldResultSchema.safeParse(data);
  if (!result.success) return fail('UNEXPECTED', '회사 접근 변경 결과를 검증하지 못했습니다.');
  revalidatePath('/platform-admin');
  return ok(result.data);
}

export async function setPlatformCustomerUserActive(
  input: z.input<typeof customerUserAccessSchema>,
): Promise<ActionResult<z.infer<typeof customerUserAccessResultSchema>>> {
  const parsed = customerUserAccessSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '사용자 접근 변경값을 확인해 주세요.');

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_set_customer_user_active', {
    p_user_id: parsed.data.userId,
    p_active: parsed.data.active,
    p_reason_code: parsed.data.reasonCode,
    p_incident_reference: parsed.data.incidentReference.toUpperCase(),
    p_confirmed: parsed.data.confirmed,
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) {
    return fail('RATE_LIMITED', '사고 대응 변경이 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  }
  const result = customerUserAccessResultSchema.safeParse(data);
  if (!result.success) return fail('UNEXPECTED', '사용자 접근 변경 결과를 검증하지 못했습니다.');
  revalidatePath('/platform-admin');
  return ok(result.data);
}
