'use server';

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { LOGIN_PREFERENCE_COOKIE, LOGIN_COOKIE_SECONDS } from '@/lib/security/login-preference';
import { cache } from 'react';
import { AuthWeakPasswordError, type AuthError } from '@supabase/supabase-js';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  verifyBusinessRegistration,
  type BusinessVerificationFailure,
  type BusinessVerificationResult,
} from '@/lib/nts';
import {
  bootstrapCompanySchema,
  credentialsSchema,
  emailOnlySchema,
  newPasswordSchema,
  parseInput,
  signUpSchema,
  type BootstrapCompanyInput,
  type CredentialsInput,
  type SignUpInput,
} from '@/lib/validation';
import type { Company } from '@/types/erp';
import { trustedSiteOrigin } from '@/lib/security/policy';
import { localTestMfaBypassEnabled } from '@/lib/security/test-mfa';
import { registerSecuritySession } from '@/lib/security/session';
import { LEGAL } from '@/lib/legal';

export interface SessionProfile {
  userId: string;
  email: string;
  name: string;
  role: 'admin' | 'staff';
  company: Pick<
    Company,
    | 'id'
    | 'name'
    | 'company_type'
    | 'tier'
    | 'business_registration_number'
    | 'business_start_date'
    | 'business_verified_at'
  > & { institution_approved: boolean };
}

export interface PlatformAdminProfile {
  userId: string;
  email: string;
  displayName: string;
}

type AuthenticatedSession = {
  authenticated: true;
  profile: SessionProfile | null;
  platformAdmin: PlatformAdminProfile | null;
  requiresMfa?: boolean;
  mfaBypassedForTest?: boolean;
  /**
   * The Auth session was valid enough to identify the user, but it could not
   * be attached to the platform-admin authorization RPC. Callers must stop
   * rather than falling through to customer-company onboarding.
   */
  requiresReauthentication?: boolean;
  suspended?: boolean;
};

type SessionState = { authenticated: false; expired?: boolean } | AuthenticatedSession;

const platformAdminProfileSchema = z.object({
  userId: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().min(1).max(80),
}).strict();

const securitySessionSchema = z.object({
  provisioned: z.boolean(),
  suspended: z.boolean(),
  sessionRevoked: z.boolean().optional(),
}).strict();

const sessionProfileSchema = z.object({
  id: z.string().uuid(),
  company_id: z.string().uuid(),
  name: z.string().min(1),
  email: z.string().email(),
  role: z.enum(['admin', 'staff']),
  companies: z.object({
    id: z.string().uuid(),
    name: z.string().min(1),
    company_type: z.enum(['supplier', 'buyer', 'financial_institution']),
    tier: z.number().int().min(1).max(5).nullable(),
    business_registration_number: z.string().regex(/^\d{10}$/),
    business_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    business_verified_at: z.string().datetime({ offset: true }).nullable(),
    institution_approved: z.boolean(),
  }).strict(),
}).strict();

/** 로그인 여부와 소속 기업까지 한 번에 확인한다. 미가입·미온보딩은 null 로 구분해 반환. */
async function readSessionProfile(): Promise<SessionState> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();

  if (error || !data.user) return { authenticated: false };

  // Check server-side session lifetime before MFA or operator routing. A
  // refreshable Supabase cookie alone must not keep an expired session alive.
  const { data: rawAccess, error: accessError } = await supabase.rpc('security_session');
  const access = securitySessionSchema.safeParse(rawAccess);
  if (accessError || !access.success) {
    return { authenticated: true, profile: null, platformAdmin: null, requiresReauthentication: true };
  }
  if (access.data.sessionRevoked) return { authenticated: false, expired: true };

  const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const testAal1 = assurance?.currentLevel === 'aal1' && localTestMfaBypassEnabled();
  if (assuranceError || (assurance?.currentLevel !== 'aal2' && !testAal1)) {
    return { authenticated: true, profile: null, platformAdmin: null, requiresMfa: true };
  }

  // The database checks the operator boundary even in local test mode. A
  // failed check must never fall through to customer-company onboarding.
  const { data: rawPlatformAdmin, error: platformAdminError } = await supabase.rpc('platform_admin_session');
  if (platformAdminError) {
    return { authenticated: true, profile: null, platformAdmin: null, requiresReauthentication: true };
  }
  if (rawPlatformAdmin !== null) {
    const platformAdmin = platformAdminProfileSchema.safeParse(rawPlatformAdmin);
    if (!platformAdmin.success) {
      return { authenticated: true, profile: null, platformAdmin: null, requiresReauthentication: true };
    }
    return {
      authenticated: true,
      profile: null,
      platformAdmin: platformAdmin.data,
      mfaBypassedForTest: testAal1,
    };
  }
  if (testAal1 && !access.data.provisioned) {
    return { authenticated: true, profile: null, platformAdmin: null, requiresMfa: true };
  }

  if (access.data.suspended) {
    return { authenticated: true, profile: null, platformAdmin: null, suspended: true };
  }
  if (access.data.sessionRevoked) {
    return { authenticated: true, profile: null, platformAdmin: null, requiresReauthentication: true };
  }
  if (!access.data.provisioned) {
    return { authenticated: true, profile: null, platformAdmin: null };
  }
  const { data: rawProfile, error: profileError } = await supabase.rpc('security_profile');
  if (profileError) {
    return { authenticated: true, profile: null, platformAdmin: null, requiresReauthentication: true };
  }

  const profile = sessionProfileSchema.safeParse(rawProfile);
  if (!profile.success) {
    return { authenticated: true, profile: null, platformAdmin: null, requiresReauthentication: true };
  }

  return {
    authenticated: true,
    platformAdmin: null,
    mfaBypassedForTest: testAal1,
    profile: {
      userId: profile.data.id,
      email: profile.data.email,
      name: profile.data.name,
      role: profile.data.role,
      company: profile.data.companies,
    },
  };
}

const getSessionProfileForRequest = cache(readSessionProfile);

export async function getSessionProfile(): Promise<SessionState> {
  return getSessionProfileForRequest();
}

/**
 * Supabase Auth 오류 → 사용자 메시지.
 * HTTP status 가 아니라 error.code 로 분기한다. 같은 422 안에
 * '이미 등록된 이메일'과 '비밀번호 강도 미달'이 함께 들어오기 때문이다.
 */
function describeAuthError(error: AuthError): ActionResult<never> {
  switch (error.code) {
    case 'invalid_credentials':
      return fail('UNAUTHENTICATED', '이메일이나 비밀번호가 맞지 않아요.');
    case 'email_not_confirmed':
      return fail('UNAUTHENTICATED', '이메일 인증이 아직 안 됐어요. 받은 메일에서 인증 버튼을 눌러 주세요.');
    case 'user_already_exists':
    case 'email_exists':
      return fail('DUPLICATE', '이미 가입한 이메일이에요.');
    case 'weak_password':
      return fail('VALIDATION_FAILED', describeWeakPassword(error));
    // Supabase 는 실재하지 않는 도메인(.test, example.com 등)을 거부한다.
    // 원문이 영어이므로 그대로 노출하지 않는다.
    case 'email_address_invalid':
      return fail('VALIDATION_FAILED', '쓸 수 없는 이메일 주소예요. 회사 메일 주소를 입력해 주세요.');
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return fail('UNEXPECTED', '요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.');
    default:
      return fail('UNEXPECTED', '로그인 요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  }
}

/** 프로젝트의 비밀번호 정책(길이·문자 종류·유출 여부)에 따라 미달 사유가 달라진다 */
function describeWeakPassword(error: AuthError): string {
  const reasons = error instanceof AuthWeakPasswordError ? error.reasons : [];
  const detail = [
    reasons.includes('length') ? '더 길게 만들어 주세요' : null,
    reasons.includes('characters') ? '대문자·소문자·숫자·기호를 모두 넣어 주세요' : null,
    reasons.includes('pwned') ? '다른 곳에서 유출된 적 있는 비밀번호예요' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return detail ? `비밀번호를 바꿔 주세요: ${detail}` : '더 안전한 비밀번호로 바꿔 주세요.';
}

export async function signIn(input: CredentialsInput, remember = false): Promise<ActionResult<null>> {
  const parsed = parseInput(credentialsSchema, input);
  if (!parsed.ok) return parsed;

  const persistent = remember === true;
  const supabase = await createSupabaseServerClient(persistent);
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) return describeAuthError(error);

  if (!await registerSecuritySession(supabase)) {
    await supabase.auth.signOut({ scope: 'local' });
    return fail('UNEXPECTED', '로그인을 마치지 못했어요. 다시 시도해 주세요.');
  }

  (await cookies()).set(LOGIN_PREFERENCE_COOKIE, persistent ? '1' : '0', { path: '/', sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: persistent ? LOGIN_COOKIE_SECONDS : undefined });
  return ok(null);
}

export interface SignUpResult {
  needsEmailConfirmation: boolean;
}

export async function signUp(input: SignUpInput): Promise<ActionResult<SignUpResult>> {
  const parsed = parseInput(signUpSchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    // 어느 판의 약관에 언제 동의했는지 계정에 남긴다. 권한 판정에는 쓰지 않는다(사용자가 바꿀 수 있는 값이다).
    options: { data: { terms_version: LEGAL.termsVersion, privacy_version: LEGAL.privacyVersion, terms_accepted_at: new Date().toISOString() } },
  });

  if (error) return describeAuthError(error);

  if (data.session && !await registerSecuritySession(supabase)) {
    await supabase.auth.signOut({ scope: 'local' });
    return fail('UNEXPECTED', '계정을 만들었지만 로그인을 마치지 못했어요. 다시 로그인해 주세요.');
  }

  // 프로젝트 설정에 따라 이메일 확인이 필요할 수 있다(세션이 발급되지 않는다)
  return ok({ needsEmailConfirmation: data.session === null });
}

export async function signOut(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: 'local' });
  (await cookies()).delete(LOGIN_PREFERENCE_COOKIE);
  redirect('/login');
}

/** 시간당 진위확인 시도 상한. DB 의 record_business_verification_attempt 와 같은 값. */
const VERIFICATION_ATTEMPTS_PER_HOUR = 10;

/** 조회 실패 사유별 안내. 사용자가 다시 시도해야 하는지, 기다려야 하는지가 달라진다. */
const VERIFICATION_FAILURE_MESSAGE: Record<BusinessVerificationFailure, string> = {
  not_configured: '국세청 조회 설정이 아직 안 됐어요. 운영자에게 알려 주세요.',
  unauthorized: '국세청 조회에 실패했어요. 운영자에게 알려 주세요.',
  quota_exceeded: '오늘 국세청 조회 횟수를 다 썼어요. 잠시 뒤 다시 시도해 주세요.',
  timeout: '국세청이 응답하지 않아요. 잠시 뒤 다시 시도해 주세요.',
  unavailable: '지금은 국세청 조회를 할 수 없어요. 잠시 뒤 다시 시도해 주세요.',
};

/**
 * 기업 등록 + 최초 admin 연결.
 *
 * companies 에는 INSERT 정책이 없으므로 이 RPC 만이 기업을 만들 수 있고,
 * 그 RPC 는 국세청 진위확인을 통과했다는 서명 토큰을 요구한다. 토큰은 서버 전용
 * 키로만 만들 수 있으므로, 이 서버 액션을 건너뛰고 RPC 를 직접 호출해도 통과할 수 없다.
 */
export async function bootstrapCompany(
  input: BootstrapCompanyInput,
): Promise<ActionResult<Company>> {
  const parsed = parseInput(bootstrapCompanySchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();
  const values = parsed.data;

  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return fail('UNAUTHENTICATED', '로그인해 주세요.');

  const userId = auth.user.id;

  // 국세청 호출 전에 먼저 막는다. DB 도 같은 상한을 강제하지만, 그쪽은 조회가
  // 끝난 뒤에야 걸리므로 일일 호출 한도가 그만큼 먼저 소진된다.
  const throttled = await hasExceededVerificationQuota(supabase, userId);
  if (throttled) {
    return fail(
      'RATE_LIMITED',
      `사업자 확인을 너무 많이 시도했어요. 1시간에 ${VERIFICATION_ATTEMPTS_PER_HOUR}번까지 할 수 있어요.`,
    );
  }

  const verification = await verifyBusinessRegistration(
    {
      businessRegistrationNumber: values.businessRegistrationNumber,
      businessStartDate: values.businessStartDate,
      representativeName: values.representativeName,
    },
    userId,
  );

  // 성공·실패 모두 남긴다. 같은 번호에 실패가 쌓이는 것은 사칭 시도의 신호이고,
  // 그 번호의 실제 소유 기업이 자기 화면에서 볼 수 있어야 한다.
  await recordVerificationAttempt(supabase, values, verification);

  if (verification.outcome === 'api_error') {
    return fail('UNEXPECTED', VERIFICATION_FAILURE_MESSAGE[verification.failure]);
  }

  if (verification.outcome === 'mismatched') {
    return fail(
      'VALIDATION_FAILED',
      `국세청에 등록된 정보와 달라요 (${verification.detail}). ` +
        '사업자등록증을 보고 사업자등록번호 · 개업일자 · 대표자명을 다시 확인해 주세요.',
      {
        fieldErrors: {
          businessRegistrationNumber: ['국세청 정보와 달라요'],
          businessStartDate: ['사업자등록증의 개업일자를 적어 주세요'],
          representativeName: ['사업자등록증의 대표자명을 적어 주세요'],
        },
      },
    );
  }

  const { data, error } = await supabase.rpc('bootstrap_company_and_owner', {
    p_business_registration_number: values.businessRegistrationNumber,
    p_name: values.name,
    p_representative_name: values.representativeName,
    p_company_type: values.companyType,
    p_user_name: values.userName,
    p_business_start_date: values.businessStartDate,
    p_verification_token: verification.token,
    p_verification_expires_at: verification.expiresAt,
    p_tier: values.tier ?? undefined,
    p_industry: values.industry ?? undefined,
    p_address: values.address ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as Company);
}

type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** RLS 로 본인 시도만 보인다. 판정 자체는 DB 함수가 다시 한 번 강제한다. */
async function hasExceededVerificationQuota(
  supabase: SupabaseServerClient,
  userId: string,
): Promise<boolean> {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const { count, error } = await supabase
    .from('business_verification_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('attempted_by', userId)
    .gt('attempted_at', since);

  // 집계에 실패하면 막지 않는다. 최종 상한은 DB 함수가 강제한다.
  if (error) return false;
  return (count ?? 0) >= VERIFICATION_ATTEMPTS_PER_HOUR;
}

/**
 * 시도 기록. 기록에 실패해도 가입을 막지는 않는다 — 감사 자료를 남기지 못한 것이지
 * 검증에 실패한 것이 아니고, 기업 등록의 판정은 DB 가 토큰으로 따로 내린다.
 */
async function recordVerificationAttempt(
  supabase: SupabaseServerClient,
  values: { businessRegistrationNumber: string; businessStartDate: string; representativeName: string },
  verification: BusinessVerificationResult,
): Promise<void> {
  await supabase.rpc('record_business_verification_attempt', {
    p_business_registration_number: values.businessRegistrationNumber,
    p_outcome: verification.outcome,
    p_detail: verification.detail,
    p_business_start_date: values.businessStartDate,
    p_representative_name: values.representativeName,
    // 'matched' 기록은 서명 토큰이 있어야만 남는다(성공 기록 위조 방지).
    p_verification_token: verification.outcome === 'matched' ? verification.token : undefined,
    p_verification_expires_at:
      verification.outcome === 'matched' ? verification.expiresAt : undefined,
  });
}

/**
 * 비밀번호 재설정 메일 발송.
 *
 * 이 메일만은 Supabase Auth 가 보낸다. 알림 메일(0037)은 우리가 DB 에서 직접 보내지만,
 * 재설정 링크에는 Auth 가 발급하는 일회용 토큰이 들어가야 하므로 그쪽 경로를 써야 한다.
 *
 * 이메일 존재 여부를 알려 주지 않는다. 등록되지 않은 주소를 넣어도 같은 응답을 돌려준다 —
 * 그러지 않으면 이 화면이 가입 여부 확인 도구가 된다.
 */
export async function requestPasswordReset(input: { email: string }): Promise<ActionResult<null>> {
  const parsed = parseInput(emailOnlySchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();
  const origin = await resolveSiteOrigin();

  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    // SSR 환경에서는 token_hash 를 서버에서 교환한다. /auth/confirm 이 그 역할을 한다.
    redirectTo: `${origin}/auth/confirm?next=/reset-password`,
  });

  // 발송 한도만 사용자에게 알린다. 그 밖의 오류는 존재 여부를 유추할 수 있게 하므로 숨긴다.
  if (error && (error.code === 'over_email_send_rate_limit' || error.code === 'over_request_rate_limit')) {
    return fail('RATE_LIMITED', '요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.');
  }

  return ok(null);
}

/** 재설정 링크로 들어와 세션이 생긴 상태에서 새 비밀번호를 지정한다 */
export async function updatePassword(input: { password: string }): Promise<ActionResult<{ othersSignedOut: boolean }>> {
  const parsed = parseInput(newPasswordSchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();

  if (!auth.user) {
    return fail('UNAUTHENTICATED', '재설정 링크가 만료됐어요. 메일을 다시 받아 주세요.');
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return describeAuthError(error);

  // 비밀번호를 바꿨으면 이 세션을 뺀 다른 기기의 로그인을 끝낸다. Auth 가 다른 세션 행을 지우면
  // DB 판정(app.session_access_allowed 가 auth.sessions 행을 요구)도 다음 요청부터 바로 거부한다.
  const { error: signOutError } = await supabase.auth.signOut({ scope: 'others' });
  return ok({ othersSignedOut: !signOutError });
}

/**
 * 메일에 넣을 링크의 출처.
 * 운영에서는 설정된 HTTPS origin만 사용한다. 개발 환경의 기본값은
 * localhost이며 요청 Host 헤더를 신뢰하지 않는다.
 */
async function resolveSiteOrigin(): Promise<string> {
  return trustedSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL, process.env.NODE_ENV !== 'production');
}
