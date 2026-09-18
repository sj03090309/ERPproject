'use server';

import { resolveActionContext } from '@/lib/auth';
import { ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  confirmDeliverySchema,
  listDeliveryConfirmationsSchema,
  parseInput,
  type ConfirmDeliveryInput,
  type ListDeliveryConfirmationsInput,
} from '@/lib/validation';
import type { DeliveryConfirmation, PendingDeliveryConfirmation } from '@/types/erp';

/**
 * 거래 상대방의 납품 확인 / 이의제기.
 * 상태 변경과 감사 로그 기록은 DB 함수 안에서 한 트랜잭션으로 처리되며,
 * 확인 권한은 RLS(confirming_company_id)와 트리거(self-confirmation 금지)가 강제한다.
 */
export async function confirmDelivery(
  input: ConfirmDeliveryInput,
): Promise<ActionResult<DeliveryConfirmation>> {
  const parsed = parseInput(confirmDeliverySchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;
  const values = parsed.data;

  const { data, error } = await supabase.rpc('confirm_delivery', {
    p_confirmation_id: values.confirmationId,
    p_decision: values.decision,
    p_dispute_reason: values.disputeReason ?? undefined,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as DeliveryConfirmation);
}

/** 확인 요청을 받은 쪽에서 처리할 목록을 조회한다 (confirmDelivery 의 진입점). */
export async function listDeliveryConfirmations(
  input: ListDeliveryConfirmationsInput = {},
): Promise<ActionResult<{ rows: PendingDeliveryConfirmation[]; total: number }>> {
  const parsed = parseInput(listDeliveryConfirmationsSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const { status, limit, offset } = parsed.data;

  const { data, error, count } = await supabase
    .from('delivery_confirmations')
    .select(
      `*,
       inventory_transaction:inventory_transactions(
         id, company_id, quantity, unit_price, amount, transaction_date,
         statement_no, purchase_order_no, tax_invoice_no
       )`,
      { count: 'exact' },
    )
    .eq('confirming_company_id', companyId)
    .in('status', Array.isArray(status) ? status : [status])
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) return { ok: false, error: toActionError(error) };

  return ok({
    rows: (data ?? []) as unknown as PendingDeliveryConfirmation[],
    total: count ?? 0,
  });
}
