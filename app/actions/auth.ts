'use server';

import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  bootstrapCompanySchema,
  credentialsSchema,
  parseInput,
  type BootstrapCompanyInput,
  type CredentialsInput,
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

export async function signIn(input: CredentialsInput): Promise<ActionResult<null>> {
  const parsed = parseInput(credentialsSchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    if (error.status === 400) {
      return fail('UNAUTHENTICATED', '이메일 또는 비밀번호가 올바르지 않습니다.');
    }
    return fail('UNEXPECTED', error.message);
  }

  return ok(null);
}

export interface SignUpResult {
  needsEmailConfirmation: boolean;
}

export async function signUp(input: CredentialsInput): Promise<ActionResult<SignUpResult>> {
  const parsed = parseInput(credentialsSchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    if (error.status === 422) {
      return fail('DUPLICATE', '이미 등록된 이메일입니다.');
    }
    return fail('UNEXPECTED', error.message);
  }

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
