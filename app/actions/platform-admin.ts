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

const count = z.number().int().nonnegative();
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const noticeSchema = z.object({
  id: z.number().int().positive(),
  message: z.string().min(5).max(200),
  tone: z.enum(['info', 'warning']),
  startsAt: timestampSchema,
  endsAt: timestampSchema.nullable(),
}).strict();

const adminActionSchema = z.object({
  action: z.enum([
    'platform.company_access_suspended', 'platform.company_access_restored',
    'platform.customer_user_suspended', 'platform.customer_user_restored',
    'platform.customer_sessions_blocked', 'platform.admin_access_changed',
    'platform.incident_target_read', 'platform.notice_published', 'platform.notice_cleared',
    'platform.lockdown_placed', 'platform.lockdown_released',
    'platform.member_revealed', 'platform.member_mfa_reset',
  ]),
  occurredAt: timestampSchema,
  actorName: z.string().min(1).max(80),
  // Display-only fields from older audit rows; unknown codes fall back to a generic label.
  reasonCode: z.string().max(64).nullable(),
  incidentReference: z.string().max(64).nullable(),
  active: z.boolean().nullable(),
}).strict();

// 0065: counts only. No company, user, amount or record content is accepted here.
const dashboardShape = {
  generatedAt: timestampSchema,
  today: daySchema,
  totals: z.object({
    companies: count, supplierCompanies: count, buyerCompanies: count, verifiedCompanies: count,
    users: count, activeAccounts: count, pendingInvitations: count, transactions: count,
  }).strict(),
  activity: z.object({
    today: count, last7Days: count, last30Days: count, supplierLast7Days: count, buyerLast7Days: count,
  }).strict(),
  daily: z.array(z.object({
    day: daySchema, pageViews: count, visitors: count, activeUsers: count, signedInVisits: count,
    newUsers: count, newCompanies: count, transactions: count,
  }).strict()).min(1).max(31),
  pageViews7d: z.object({ home: count, auth: count, legal: count, workspace: count }).strict(),
  businessVerification7d: z.object({ matched: count, mismatched: count, apiError: count }).strict(),
  recentAdminActions: z.array(adminActionSchema).max(12),
  notice: noticeSchema.nullable(),
};
const dashboardSchema = z.object(dashboardShape).strict();

const lockdownSchema = z.object({
  since: timestampSchema,
  reasonCode: suspensionReasonSchema,
  incidentReference: incidentReferenceSchema,
  actorName: z.string().min(1).max(80),
  sessionsRevoked: z.boolean(),
}).strict();

// 0066: the dashboard counts plus failures by 5 minutes and opaque failure sources.
const liveSchema = z.object({
  ...dashboardShape,
  lockdown: lockdownSchema.nullable(),
  security: z.object({
    events24h: count, denied24h: count, rateLimited24h: count, activeHolds: count,
    lastEventAt: timestampSchema.nullable(),
    recent: z.array(z.object({ at: timestampSchema, denied: count, rateLimited: count }).strict()).length(12),
    sources: z.array(z.object({
      companyKey: z.string().uuid().nullable(), denied: count, rateLimited: count, lastAt: timestampSchema,
    }).strict()).max(5),
  }).strict(),
}).strict();

const lockdownChangeSchema = z.discriminatedUnion('active', [
  z.object({
    active: z.literal(true),
    reasonCode: suspensionReasonSchema,
    incidentReference: incidentReferenceSchema,
    notice: z.string().trim().min(5).max(200),
    revokeSessions: z.boolean(),
    confirmed: z.literal(true),
  }).strict(),
  z.object({
    active: z.literal(false),
    reasonCode: restorationReasonSchema,
    incidentReference: incidentReferenceSchema,
    confirmed: z.literal(true),
  }).strict(),
]);
const lockdownResultSchema = z.object({
  active: z.boolean(), changedAt: timestampSchema, reasonCode: z.union([suspensionReasonSchema, restorationReasonSchema]),
  incidentReference: incidentReferenceSchema, sessionsRevoked: z.boolean(),
}).strict();

const lookupByKindSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('email'), value: z.string().trim().email().max(254), incidentReference: incidentReferenceSchema }).strict(),
  z.object({ kind: z.literal('company'), value: z.string().uuid(), incidentReference: incidentReferenceSchema }).strict(),
]);

const NOTICE_DURATIONS = { '1h': 1, '4h': 4, '24h': 24, '72h': 72, '7d': 168 } as const;
const publishNoticeSchema = z.object({
  message: z.string().trim().min(5).max(200),
  tone: z.enum(['info', 'warning']),
  duration: z.enum(['none', ...Object.keys(NOTICE_DURATIONS) as Array<keyof typeof NOTICE_DURATIONS>]),
  confirmed: z.literal(true),
}).strict();

// 0067: support directory. Masked values only; the original needs a reason and a ticket per member.
const memberRowSchema = z.object({
  userKey: z.string().uuid(),
  name: z.string().max(80),
  email: z.string().max(80),
  role: z.enum(['admin', 'staff']),
  active: z.boolean(),
  companyKey: z.string().uuid(),
  companyName: z.string().max(80),
  companyType: z.enum(['supplier', 'buyer']),
  companyVerified: z.boolean(),
  companyHeld: z.boolean(),
  mfaEnrolled: z.boolean(),
  createdAt: timestampSchema,
  lastActiveDay: daySchema.nullable(),
}).strict();
const memberDirectorySchema = z.object({
  total: count, page: count, pageSize: z.number().int().positive(), members: z.array(memberRowSchema).max(25),
}).strict();
const directoryInputSchema = z.object({
  companyType: z.enum(['supplier', 'buyer']).nullable(),
  status: z.enum(['active', 'suspended', 'no_mfa']).nullable(),
  page: z.number().int().min(0).max(400),
}).strict();
const revealReasonSchema = z.enum(['customer_support', 'account_recovery', 'legal_request', 'security_incident']);
const revealInputSchema = z.object({
  userId: z.string().uuid(), reasonCode: revealReasonSchema, reference: incidentReferenceSchema, confirmed: z.literal(true),
}).strict();
const revealedMemberSchema = z.object({
  userKey: z.string().uuid(),
  name: z.string().min(1),
  email: z.string().email(),
  role: z.enum(['admin', 'staff']),
  active: z.boolean(),
  createdAt: timestampSchema,
  mfaEnrolled: z.boolean(),
  lastActiveDay: daySchema.nullable(),
  company: z.object({
    id: z.string().uuid(),
    name: z.string().min(1),
    businessRegistrationNumber: z.string().regex(/^\d{10}$/),
    companyType: z.enum(['supplier', 'buyer']),
    verified: z.boolean(),
    held: z.boolean(),
    createdAt: timestampSchema,
    memberCount: count,
  }).strict(),
  reasonCode: revealReasonSchema,
  reference: incidentReferenceSchema,
}).strict();

export type PlatformMemberDirectory = z.infer<typeof memberDirectorySchema>;
export type PlatformMemberRow = z.infer<typeof memberRowSchema>;
export type PlatformRevealedMember = z.infer<typeof revealedMemberSchema>;
export type PlatformAdminDashboard = z.infer<typeof dashboardSchema>;
export type PlatformAdminLive = z.infer<typeof liveSchema>;
export type PlatformLockdown = z.infer<typeof lockdownSchema>;
export type PlatformNotice = z.infer<typeof noticeSchema>;
export type PlatformAdminAction = z.infer<typeof adminActionSchema>;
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
  const { data, error } = await supabase.rpc('platform_admin_console');

  if (error) return { ok: false, error: toActionError(error) };
  // 권한 확인이 끝난 뒤에만 게이트웨이를 확인한다. 서버 액션은 누구나 호출할 수 있어,
  // 먼저 부르면 익명 호출이 게이트웨이로 요청을 증폭시킨다.
  const gateway = await gatewayState();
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

/** PostgREST reports a function missing from its schema cache as PGRST202 (and plain SQL as 42883). */
function missingFunction(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883';
}

export async function getPlatformAdminDashboard(): Promise<ActionResult<PlatformAdminDashboard | null>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_dashboard');
  // Before 0065 the console keeps working; the page shows a DB-update notice instead of usage cards.
  if (missingFunction(error)) return ok(null);
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) {
    return fail('RATE_LIMITED', '보호를 위해 사용 현황 조회를 잠시 제한했습니다. 1분 후 다시 시도해 주세요.');
  }
  const parsed = dashboardSchema.safeParse(data);
  return parsed.success ? ok(parsed.data) : fail('UNEXPECTED', '사용 현황 응답을 검증하지 못했습니다.');
}

/**
 * 0066 실시간 화면용. 화면이 열려 있는 동안 몇십 초마다 부른다. 분당 60회 제한과 같은 통에 들어가고,
 * 읽기 감사 기록은 DB 가 운영자별 10분에 한 번만 남긴다. 0066 전 DB 면 null(화면은 0065 대시보드로 대신 그린다).
 */
export async function getPlatformAdminLive(): Promise<ActionResult<PlatformAdminLive | null>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_live');
  if (missingFunction(error)) return ok(null);
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) {
    return fail('RATE_LIMITED', '실시간 조회가 잠시 제한되었습니다. 1분 후 다시 갱신합니다.');
  }
  const parsed = liveSchema.safeParse(data);
  return parsed.success ? ok(parsed.data) : fail('UNEXPECTED', '실시간 현황 응답을 검증하지 못했습니다.');
}

export async function setPlatformLockdown(
  input: z.input<typeof lockdownChangeSchema>,
): Promise<ActionResult<z.infer<typeof lockdownResultSchema>>> {
  const parsed = lockdownChangeSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '사유, 사건번호, 고객 안내 문구(5~200자)와 확인 항목을 점검해 주세요.');
  const change = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_set_lockdown', {
    p_active: change.active,
    p_reason_code: change.reasonCode,
    p_incident_reference: change.incidentReference.toUpperCase(),
    p_notice: change.active ? change.notice : null,
    p_revoke_sessions: change.active ? change.revokeSessions : false,
    p_confirmed: true,
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) return fail('RATE_LIMITED', '사고 대응 변경이 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  const result = lockdownResultSchema.safeParse(data);
  if (!result.success) return fail('UNEXPECTED', '전체 중지 결과를 검증하지 못했습니다.');
  revalidatePath('/platform-admin');
  return ok(result.data);
}

/** 사업자번호를 모를 때: 직원 이메일(정확히 일치) 또는 이상 징후 목록의 대상 키로 찾는다. 결과·기록은 사업자번호 조회와 같다. */
export async function lookupPlatformIncidentTargetBy(
  input: z.input<typeof lookupByKindSchema>,
): Promise<ActionResult<PlatformIncidentTarget | null>> {
  const parsed = lookupByKindSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '이메일(또는 대상 키)과 사건번호를 확인해 주세요.');
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_incident_lookup', {
    p_kind: parsed.data.kind,
    p_value: parsed.data.value,
    p_incident_reference: parsed.data.incidentReference.toUpperCase(),
  });
  if (missingFunction(error)) return fail('UNEXPECTED', '이메일 조회는 0066 DB 업데이트 후 쓸 수 있습니다. 사업자등록번호로 조회해 주세요.');
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) return fail('RATE_LIMITED', '사고 대상 조회가 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  if (data === null) return ok(null);
  const target = incidentTargetSchema.safeParse(data);
  return target.success ? ok(target.data) : fail('UNEXPECTED', '사고 대응 대상을 검증하지 못했습니다.');
}

/** 회원 목록(가린 값). 펼칠 때만 부르고, 한 쪽(25명)을 볼 때마다 감사 기록에 남는다. */
export async function getPlatformMemberDirectory(
  input: z.input<typeof directoryInputSchema>,
): Promise<ActionResult<PlatformMemberDirectory>> {
  const parsed = directoryInputSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '회원 목록 조건을 확인해 주세요.');
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_member_directory', {
    p_company_type: parsed.data.companyType, p_status: parsed.data.status, p_page: parsed.data.page,
  });
  if (missingFunction(error)) return fail('UNEXPECTED', '회원 목록은 0067 DB 업데이트 후 쓸 수 있습니다.');
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) return fail('RATE_LIMITED', '회원 목록 조회가 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  const result = memberDirectorySchema.safeParse(data);
  return result.success ? ok(result.data) : fail('UNEXPECTED', '회원 목록 응답을 검증하지 못했습니다.');
}

/** 한 명의 원문. 사유와 문의·사건번호가 감사 기록에 남고, 운영자마다 24시간에 50명까지만 열 수 있다. */
export async function revealPlatformMember(
  input: z.input<typeof revealInputSchema>,
): Promise<ActionResult<PlatformRevealedMember>> {
  const parsed = revealInputSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '열람 사유와 문의·사건번호, 확인 항목을 점검해 주세요.');
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_reveal_member', {
    p_user_id: parsed.data.userId, p_reason_code: parsed.data.reasonCode,
    p_reference: parsed.data.reference.toUpperCase(), p_confirmed: true,
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) return fail('RATE_LIMITED', '원문 열람이 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  if (z.object({ error: z.literal('DAILY_LIMIT') }).strict().safeParse(data).success) {
    return fail('RATE_LIMITED', '24시간 동안 열 수 있는 50명을 모두 열었습니다. 더 필요하면 다른 운영자와 함께 확인해 주세요.');
  }
  const result = revealedMemberSchema.safeParse(data);
  return result.success ? ok(result.data) : fail('UNEXPECTED', '회원 정보 응답을 검증하지 못했습니다.');
}

export async function publishPlatformNotice(input: z.input<typeof publishNoticeSchema>): Promise<ActionResult<PlatformNotice>> {
  const parsed = publishNoticeSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION_FAILED', '공지 내용(5~200자)과 확인 항목을 점검해 주세요.');
  const { message, tone, duration } = parsed.data;
  const endsAt = duration === 'none'
    ? null
    : new Date(Date.now() + NOTICE_DURATIONS[duration] * 3_600_000).toISOString();
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_publish_notice', {
    p_message: message, p_tone: tone, p_ends_at: endsAt, p_confirmed: true,
  });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) return fail('RATE_LIMITED', '공지 변경이 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  const result = noticeSchema.safeParse(data);
  if (!result.success) return fail('UNEXPECTED', '공지 등록 결과를 검증하지 못했습니다.');
  revalidatePath('/platform-admin');
  return ok(result.data);
}

export async function clearPlatformNotice(input: { confirmed: true }): Promise<ActionResult<{ cleared: boolean }>> {
  if (input?.confirmed !== true) return fail('VALIDATION_FAILED', '확인 항목을 선택해 주세요.');
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_admin_clear_notice', { p_confirmed: true });
  if (error) return { ok: false, error: toActionError(error) };
  if (rateLimitedResultSchema.safeParse(data).success) return fail('RATE_LIMITED', '공지 변경이 너무 잦습니다. 1분 후 다시 시도해 주세요.');
  const result = z.object({ cleared: z.boolean() }).strict().safeParse(data);
  if (!result.success) return fail('UNEXPECTED', '공지 내림 결과를 검증하지 못했습니다.');
  revalidatePath('/platform-admin');
  return ok(result.data);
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
