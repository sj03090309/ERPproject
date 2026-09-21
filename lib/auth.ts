import { headers } from 'next/headers';
import { createSupabaseServerClient, type TypedSupabaseClient } from '@/lib/supabase/server';
import { fail, toActionError, type ActionResult } from '@/lib/errors';
import type { CompanyType, UserRole } from '@/types/erp';

export interface RequestMetadata {
  /** audit_logs.ip_address (inet) 에 넣을 값. 형식이 불확실하면 null */
  ipAddress: string | null;
  userAgent: string | null;
}

export interface ActionContext {
  supabase: TypedSupabaseClient;
  userId: string;
  companyId: string;
  companyType: CompanyType;
  role: UserRole;
  request: RequestMetadata;
}

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-fA-F:]+$/;

/** inet 캐스팅 실패로 정상 요청이 깨지지 않도록, 형식이 확실할 때만 값을 전달한다 */
function normalizeIpAddress(value: string | null): string | null {
  if (!value) return null;
  const candidate = value.split(',')[0]?.trim() ?? '';
  if (IPV4.test(candidate) || (candidate.includes(':') && IPV6.test(candidate))) {
    return candidate;
  }
  return null;
}

export async function getRequestMetadata(): Promise<RequestMetadata> {
  const headerList = await headers();
  return {
    ipAddress:
      normalizeIpAddress(headerList.get('x-forwarded-for')) ??
      normalizeIpAddress(headerList.get('x-real-ip')),
    userAgent: headerList.get('user-agent'),
  };
}

/**
 * 인증된 사용자의 테넌트 컨텍스트를 확정한다.
 * 여기서 얻은 companyId 는 편의를 위한 값이고, 실제 강제는 DB 의 RLS 가 수행한다.
 */
export async function resolveActionContext(): Promise<ActionResult<ActionContext>> {
  const supabase = await createSupabaseServerClient();

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) {
    return fail('UNAUTHENTICATED', '로그인이 필요합니다.');
  }

  const { data: rawProfile, error: profileError } = await supabase.rpc('security_profile');
  const profile = rawProfile as unknown as {
    id: string; company_id: string; role: UserRole; companies: { company_type: CompanyType };
  } | null;

  if (profileError) {
    if (profileError.code === 'PGRST116') {
      return fail('FORBIDDEN', '소속 기업이 등록되지 않은 사용자입니다. 기업 등록을 먼저 완료해 주세요.');
    }
    return { ok: false, error: toActionError(profileError) };
  }

  if (!profile) return fail('FORBIDDEN', '기업 접근권한과 추가 인증을 확인해 주세요.');

  return {
    ok: true,
    data: {
      supabase,
      userId: profile.id,
      companyId: profile.company_id,
      companyType: profile.companies.company_type,
      role: profile.role,
      request: await getRequestMetadata(),
    },
  };
}
