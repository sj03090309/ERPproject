'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { resolveActionContext } from '@/lib/auth';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  businessRegistrationNumberSchema,
  createPartnerSchema,
  listPartnersSchema,
  parseInput,
  partnerIdSchema,
  respondPartnerVerificationSchema,
  updatePartnerSchema,
  type CreatePartnerInput,
  type ListPartnersInput,
  type PartnerIdInput,
  type RespondPartnerVerificationInput,
  type UpdatePartnerInput,
} from '@/lib/validation';
import type { Partner } from '@/types/erp';
import type { TablesUpdate } from '@/types/database';

export interface CompanyLookupResult {
  id: string;
  name: string;
  companyType: 'supplier' | 'buyer' | 'financial_institution';
  tier: number | null;
}

/**
 * 사업자등록번호 완전 일치로 플랫폼 가입 기업을 찾는다.
 * 거래처를 연결하면 거래관계 확인·납품 확인 절차를 쓸 수 있다.
 */
export async function lookupCompanyByBusinessNumber(
  businessRegistrationNumber: string,
): Promise<ActionResult<CompanyLookupResult | null>> {
  const parsed = parseInput(
    z.object({ businessRegistrationNumber: businessRegistrationNumberSchema }),
    { businessRegistrationNumber },
  );
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { data, error } = await context.data.supabase.rpc('lookup_company_by_business_number', {
    p_business_registration_number: parsed.data.businessRegistrationNumber,
  });

  if (error) return { ok: false, error: toActionError(error) };

  const match = data?.[0];
  if (!match) return ok(null);

  return ok({
    id: match.id,
    name: match.name,
    companyType: match.company_type,
    tier: match.tier ?? null,
  });
}

/** 거래처 등록. 사업자등록번호는 체크디짓까지 검증하고, 테넌트 내 중복은 DB 제약으로 막는다. */
export async function createPartner(input: CreatePartnerInput): Promise<ActionResult<Partner>> {
  const parsed = parseInput(createPartnerSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const values = parsed.data;

  if (values.partnerCompanyId === companyId) {
    return fail('VALIDATION_FAILED', '자사를 거래처로 등록할 수 없습니다.');
  }

  const { data, error } = await supabase
    .from('partners')
    .insert({
      company_id: companyId,
      partner_company_id: values.partnerCompanyId ?? null,
      name: values.name,
      business_registration_number: values.businessRegistrationNumber ?? null,
      representative_name: values.representativeName ?? null,
      industry: values.industry ?? null,
      address: values.address ?? null,
      partner_type: values.partnerType,
      contact_name: values.contactName ?? null,
      contact_phone: values.contactPhone ?? null,
      contact_email: values.contactEmail ?? null,
      payment_method: values.paymentMethod,
      payment_term_days: values.paymentTermDays,
    })
    .select()
    .single();

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data);
}

/**
 * 거래처 부분 수정. 값을 주지 않은 항목은 변경하지 않는다.
 * 거래관계 확인 상태는 이 액션으로 바꿀 수 없다(requestPartnerVerification / respondPartnerVerification).
 */
export async function updatePartner(input: UpdatePartnerInput): Promise<ActionResult<Partner>> {
  const parsed = parseInput(updatePartnerSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const { id, ...values } = parsed.data;

  if (values.partnerCompanyId === companyId) {
    return fail('VALIDATION_FAILED', '자사를 거래처로 등록할 수 없습니다.');
  }

  const patch: TablesUpdate<'partners'> = {};
  if (values.name !== undefined) patch.name = values.name;
  if (values.partnerType !== undefined) patch.partner_type = values.partnerType;
  if (values.partnerCompanyId !== undefined) patch.partner_company_id = values.partnerCompanyId;
  if (values.businessRegistrationNumber !== undefined) {
    patch.business_registration_number = values.businessRegistrationNumber;
  }
  if (values.representativeName !== undefined) patch.representative_name = values.representativeName;
  if (values.industry !== undefined) patch.industry = values.industry;
  if (values.address !== undefined) patch.address = values.address;
  if (values.contactName !== undefined) patch.contact_name = values.contactName;
  if (values.contactPhone !== undefined) patch.contact_phone = values.contactPhone;
  if (values.contactEmail !== undefined) patch.contact_email = values.contactEmail;
  if (values.paymentMethod !== undefined) patch.payment_method = values.paymentMethod;
  if (values.paymentTermDays !== undefined) patch.payment_term_days = values.paymentTermDays;

  if (Object.keys(patch).length === 0) {
    return fail('VALIDATION_FAILED', '변경할 항목이 없습니다.');
  }

  const { data, error } = await supabase
    .from('partners')
    .update(patch)
    .eq('id', id)
    .eq('company_id', companyId)
    .select()
    .single();

  if (error) {
    if (error.code === 'PGRST116') return fail('NOT_FOUND', '거래처를 찾을 수 없습니다.');
    return { ok: false, error: toActionError(error) };
  }
  return ok(data);
}

export async function listPartners(
  input: ListPartnersInput = {},
): Promise<ActionResult<{ rows: Partner[]; total: number }>> {
  const parsed = parseInput(listPartnersSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const { partnerType, verificationStatus, search, limit, offset } = parsed.data;

  let query = supabase
    .from('partners')
    .select('*', { count: 'exact' })
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (partnerType) {
    // 'both' 로 등록된 거래처는 매입/매출 양쪽 조회에 모두 포함되어야 한다
    query = partnerType === 'both' ? query.eq('partner_type', 'both') : query.in('partner_type', [partnerType, 'both']);
  }
  if (verificationStatus) query = query.eq('verification_status', verificationStatus);
  if (search) query = query.ilike('name', `%${search}%`);

  const { data, error, count } = await query;
  if (error) return { ok: false, error: toActionError(error) };

  return ok({ rows: data ?? [], total: count ?? 0 });
}

/**
 * 나를 거래처로 등록한 기업이 보낸 거래관계 확인 요청 목록.
 * (내가 소유한 거래처가 아니라, 상대가 등록한 레코드 중 나를 가리키는 것들)
 */
export async function listVerificationRequests(): Promise<
  ActionResult<Array<Partner & { owner: { id: string; name: string } | null }>>
> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { data, error } = await supabase
    .from('partners')
    .select('*, owner:companies!partners_company_id_fkey(id, name)')
    .eq('partner_company_id', companyId)
    .eq('verification_status', 'pending')
    .order('created_at', { ascending: false });

  if (error) return { ok: false, error: toActionError(error) };
  return ok((data ?? []) as unknown as Array<Partner & { owner: { id: string; name: string } | null }>);
}

/** 상대 기업에 거래관계 확인을 요청한다 (unverified/pending → pending). */
export async function requestPartnerVerification(
  input: PartnerIdInput,
): Promise<ActionResult<Partner>> {
  const parsed = parseInput(partnerIdSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;

  const { data, error } = await supabase.rpc('request_partner_verification', {
    p_partner_id: parsed.data.partnerId,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as Partner);
}

/** 확인 요청을 받은 상대 기업이 거래관계를 확인/거부한다. */
export async function respondPartnerVerification(
  input: RespondPartnerVerificationInput,
): Promise<ActionResult<Partner>> {
  const parsed = parseInput(respondPartnerVerificationSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;

  const { data, error } = await supabase.rpc('respond_partner_verification', {
    p_partner_id: parsed.data.partnerId,
    p_decision: parsed.data.decision,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as Partner);
}

export interface UnconfirmedDeliverySummary {
  partnerId: string;
  deliveryCount: number;
  totalAmount: number;
  earliestDate: string | null;
  latestDate: string | null;
}

/**
 * 확인 요청이 없는 납품 집계.
 * 미가입 거래처였다가 연결된 경우, 이 수치가 '증빙으로 승격 가능한 채권'이다.
 */
export async function listUnconfirmedDeliveries(): Promise<
  ActionResult<UnconfirmedDeliverySummary[]>
> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { data, error } = await supabase
    .from('unconfirmed_deliveries')
    .select('*')
    .eq('company_id', companyId);

  if (error) return { ok: false, error: toActionError(error) };

  return ok(
    (data ?? [])
      .filter((row): row is typeof row & { partner_id: string } => row.partner_id !== null)
      .map((row) => ({
        partnerId: row.partner_id,
        deliveryCount: Number(row.delivery_count ?? 0),
        totalAmount: Number(row.total_amount ?? 0),
        earliestDate: row.earliest_date,
        latestDate: row.latest_date,
      })),
  );
}

/**
 * 연결된 거래처의 과거 납품에 확인 요청을 일괄 생성한다.
 * 이미 요청이 있는 건은 건너뛴다(중복 실행이 안전하다).
 */
export async function requestDeliveryConfirmations(
  input: PartnerIdInput,
): Promise<ActionResult<number>> {
  const parsed = parseInput(partnerIdSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;

  const { data, error } = await supabase.rpc('request_delivery_confirmations', {
    p_partner_id: parsed.data.partnerId,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as number);
}

/**
 * 거래처 삭제. 거래 기록이 있으면 거부한다.
 *
 * 연결된 상대 기업이 있는 거래처도 지울 수 있다 — 연결은 '이 번호가 그 기업'이라는
 * 사실일 뿐이고, 거래처 목록에서 빼는 것은 우리 쪽 정리다. 다만 원장이 참조하는
 * 거래처는 지울 수 없다. 납품 기록이 누구에게 간 것인지 알 수 없게 되기 때문이다.
 */
export async function deletePartner(input: PartnerIdInput): Promise<ActionResult<null>> {
  const parsed = parseInput(partnerIdSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { count } = await supabase
    .from('inventory_transactions')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .eq('partner_id', parsed.data.partnerId);

  if ((count ?? 0) > 0) {
    return fail(
      'VALIDATION_FAILED',
      `거래 기록 ${count}건이 있는 거래처는 삭제할 수 없습니다. 원장의 근거가 사라지기 때문입니다.`,
    );
  }

  const { error } = await supabase
    .from('partners')
    .delete()
    .eq('id', parsed.data.partnerId)
    .eq('company_id', companyId);

  if (error) return { ok: false, error: toActionError(error) };

  revalidatePath('/partners');
  return ok(null);
}

/** 거래처별 거래 기록 수. 삭제 가능 여부를 화면에서 미리 보여주기 위한 값이다. */
export async function listPartnerTransactionCounts(): Promise<ActionResult<Record<string, number>>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { data, error } = await supabase
    .from('inventory_transactions')
    .select('partner_id')
    .eq('company_id', companyId);

  if (error) return { ok: false, error: toActionError(error) };

  const counts: Record<string, number> = {};
  for (const row of data ?? []) {
    if (row.partner_id) counts[row.partner_id] = (counts[row.partner_id] ?? 0) + 1;
  }

  return ok(counts);
}
