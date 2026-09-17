'use server';

import { redirect } from 'next/navigation';
import { AuthWeakPasswordError, type AuthError } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  bootstrapCompanySchema,
  credentialsSchema,
  parseInput,
  signUpSchema,
  type BootstrapCompanyInput,
  type CredentialsInput,
  type SignUpInput,
} from '@/lib/validation';
import type { Company } from '@/types/erp';

export interface SessionProfile {
  userId: string;
  email: string;
  name: string;
  role: 'admin' | 'staff';
  company: Pick<Company, 'id' | 'name' | 'company_type' | 'tier' | 'business_registration_number'>;
}

/** 로그인 여부와 소속 기업까지 한 번에 확인한다. 미가입·미온보딩은 null 로 구분해 반환. */
export async function getSessionProfile(): Promise<
  { authenticated: false } | { authenticated: true; profile: SessionProfile | null }
> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();

  if (error || !data.user) return { authenticated: false };

  const { data: profile } = await supabase
    .from('users')
    .select(
      'id, name, email, role, companies!inner(id, name, company_type, tier, business_registration_number)',
    )
    .eq('id', data.user.id)
    .maybeSingle();

  if (!profile) return { authenticated: true, profile: null };

  return {
    authenticated: true,
    profile: {
      userId: profile.id,
      email: profile.email,
      name: profile.name,
      role: profile.role,
      company: profile.companies,
    },
  };
}

/**
 * Supabase Auth 오류 → 사용자 메시지.
 * HTTP status 가 아니라 error.code 로 분기한다. 같은 422 안에
 * '이미 등록된 이메일'과 '비밀번호 강도 미달'이 함께 들어오기 때문이다.
 */
function describeAuthError(error: AuthError): ActionResult<never> {
  switch (error.code) {
    case 'invalid_credentials':
      return fail('UNAUTHENTICATED', '이메일 또는 비밀번호가 올바르지 않습니다.');
    case 'email_not_confirmed':
      return fail('UNAUTHENTICATED', '이메일 인증이 완료되지 않았습니다. 받은 메일에서 인증을 완료해 주세요.');
    case 'user_already_exists':
    case 'email_exists':
      return fail('DUPLICATE', '이미 등록된 이메일입니다.');
    case 'weak_password':
      return fail('VALIDATION_FAILED', describeWeakPassword(error));
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return fail('UNEXPECTED', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.');
    default:
      return fail('UNEXPECTED', error.message);
  }
}

/** 프로젝트의 비밀번호 정책(길이·문자 종류·유출 여부)에 따라 미달 사유가 달라진다 */
function describeWeakPassword(error: AuthError): string {
  const reasons = error instanceof AuthWeakPasswordError ? error.reasons : [];
  const detail = [
    reasons.includes('length') ? '길이가 부족합니다' : null,
    reasons.includes('characters') ? '대소문자·숫자·기호를 모두 포함해야 합니다' : null,
    reasons.includes('pwned') ? '유출된 적이 있는 비밀번호입니다' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return detail ? `비밀번호 요건 미달: ${detail}` : '비밀번호가 보안 요건을 만족하지 않습니다.';
}

export async function signIn(input: CredentialsInput): Promise<ActionResult<null>> {
  const parsed = parseInput(credentialsSchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) return describeAuthError(error);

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
  });

  if (error) return describeAuthError(error);

  // 프로젝트 설정에 따라 이메일 확인이 필요할 수 있다(세션이 발급되지 않는다)
  return ok({ needsEmailConfirmation: data.session === null });
}

export async function signOut(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect('/login');
}

/**
 * 기업 등록 + 최초 admin 연결.
 * companies 에는 INSERT 정책이 없으므로 이 RPC 만이 기업을 만들 수 있다.
 */
export async function bootstrapCompany(
  input: BootstrapCompanyInput,
): Promise<ActionResult<Company>> {
  const parsed = parseInput(bootstrapCompanySchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();
  const values = parsed.data;

  const { data, error } = await supabase.rpc('bootstrap_company_and_owner', {
    p_business_registration_number: values.businessRegistrationNumber,
    p_name: values.name,
    p_representative_name: values.representativeName,
    p_company_type: values.companyType,
    p_user_name: values.userName,
    p_tier: values.companyType === 'financial_institution' ? undefined : (values.tier ?? undefined),
    p_industry: values.industry ?? undefined,
    p_address: values.address ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as Company);
}
