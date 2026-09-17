'use server';

import { resolveActionContext } from '@/lib/auth';
import { ok, toActionError, type ActionResult } from '@/lib/errors';
import type { ReceivableSummary } from '@/types/erp';

export interface DashboardSnapshot {
  receivables: ReceivableSummary | null;
  /** 내가 확인해 줘야 하는 납품 건수 (구매기업 관점) */
  incomingConfirmations: number;
  /** 내 데이터에 대한 승인 대기 열람 요청 수 */
  pendingAccessRequests: number;
  /** 안전재고 미달 품목 수 */
  belowSafetyStock: number;
  /** 등록된 증빙 해시 건수 */
  evidenceCount: number;
}

export async function getDashboardSnapshot(): Promise<ActionResult<DashboardSnapshot>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId, companyType } = context.data;

  const isFinancial = companyType === 'financial_institution';

  const [receivables, incoming, access, lowStock, evidence] = await Promise.all([
    isFinancial
      ? Promise.resolve({ data: null, error: null })
      : supabase.from('receivable_summary').select('*').eq('company_id', companyId).maybeSingle(),
    isFinancial
      ? Promise.resolve({ count: 0, error: null })
      : supabase
          .from('delivery_confirmations')
          .select('id', { count: 'exact', head: true })
          .eq('confirming_company_id', companyId)
          .eq('status', 'pending'),
    supabase
      .from('access_requests')
      .select('id', { count: 'exact', head: true })
      .eq(isFinancial ? 'requester_id' : 'target_company_id', companyId)
      .eq('status', 'PENDING'),
    isFinancial
      ? Promise.resolve({ count: 0, error: null })
      : supabase
          .from('inventory_balances')
          .select('item_id', { count: 'exact', head: true })
          .eq('company_id', companyId)
          .eq('below_safety_stock', true),
    isFinancial
      ? Promise.resolve({ count: 0, error: null })
      : supabase
          .from('data_hashes')
          .select('id', { count: 'exact', head: true })
          .eq('company_id', companyId),
  ]);

  const firstError = receivables.error ?? incoming.error ?? access.error ?? lowStock.error ?? evidence.error;
  if (firstError) return { ok: false, error: toActionError(firstError) };

  return ok({
    receivables: receivables.data ?? null,
    incomingConfirmations: incoming.count ?? 0,
    pendingAccessRequests: access.count ?? 0,
    belowSafetyStock: lowStock.count ?? 0,
    evidenceCount: evidence.count ?? 0,
  });
}
