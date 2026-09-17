'use server';

import { resolveActionContext } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  acceptInvitationSchema,
  invitationIdSchema,
  inviteUserSchema,
  parseInput,
  type AcceptInvitationInput,
  type InvitationIdInput,
  type InviteUserInput,
} from '@/lib/validation';
import type { Database } from '@/types/database';
import type { User, UserInvitation } from '@/types/erp';

export type MyInvitation = Database['public']['Functions']['get_my_invitations']['Returns'][number];

/** 같은 기업 구성원 목록 */
export async function listCompanyMembers(): Promise<ActionResult<User[]>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: true });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data ?? []);
}

/** 자사가 보낸 초대 목록 (수락·취소된 것까지 이력으로 남는다) */
export async function listInvitations(): Promise<ActionResult<UserInvitation[]>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { data, error } = await supabase
    .from('user_invitations')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data ?? []);
}

/**
 * 직원 초대 (관리자만).
 * 초대 자체는 권한을 주지 않는다. 초대받은 사람이 그 이메일로 직접 가입해
 * 이메일이 일치할 때만 합류가 성립한다.
 */
export async function inviteUser(input: InviteUserInput): Promise<ActionResult<UserInvitation>> {
  const parsed = parseInput(inviteUserSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, role, request } = context.data;

  if (role !== 'admin') {
    return fail('FORBIDDEN', '직원 초대는 관리자만 할 수 있습니다.');
  }

  const { data, error } = await supabase.rpc('invite_user', {
    p_email: parsed.data.email,
    p_role: parsed.data.role,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) {
    // 부분 유니크 인덱스(활성 초대 1건) 위반
    if (error.code === '23505') {
      return fail('DUPLICATE', '이미 대기 중인 초대가 있는 이메일입니다.');
    }
    return { ok: false, error: toActionError(error) };
  }

  return ok(data as UserInvitation);
}

export async function revokeInvitation(
  input: InvitationIdInput,
): Promise<ActionResult<UserInvitation>> {
  const parsed = parseInput(invitationIdSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;

  const { data, error } = await supabase.rpc('revoke_invitation', {
    p_invitation_id: parsed.data.invitationId,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as UserInvitation);
}

/**
 * 내가 받은 초대 조회.
 * 아직 소속이 없는 사용자도 호출해야 하므로 resolveActionContext 를 쓰지 않는다
 * (그 함수는 소속 기업이 있어야 통과한다).
 */
export async function getMyInvitations(): Promise<ActionResult<MyInvitation[]>> {
  const supabase = await createSupabaseServerClient();

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) {
    return fail('UNAUTHENTICATED', '로그인이 필요합니다.');
  }

  const { data, error } = await supabase.rpc('get_my_invitations');
  if (error) return { ok: false, error: toActionError(error) };

  return ok(data ?? []);
}

/** 초대 수락 → 해당 기업의 구성원이 된다 */
export async function acceptInvitation(
  input: AcceptInvitationInput,
): Promise<ActionResult<User>> {
  const parsed = parseInput(acceptInvitationSchema, input);
  if (!parsed.ok) return parsed;

  const supabase = await createSupabaseServerClient();

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) {
    return fail('UNAUTHENTICATED', '로그인이 필요합니다.');
  }

  const { data, error } = await supabase.rpc('accept_invitation', {
    p_invitation_id: parsed.data.invitationId,
    p_user_name: parsed.data.userName,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as User);
}
