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
  /** 유효한 승인 건수 (금융기관: 지금 열람할 수 있는 범위) */
  activeApprovals: number;
  /** 봉인 전달 현황 */
  transfers: {
    total: number;
    verified: number;
    mismatched: number;
    unopened: number;
  };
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

  // 봉인 전달 현황 (발신·수신 양쪽 모두 RLS 로 자기 건만 보인다)
  const [approvals, transferRows] = await Promise.all([
    supabase
      .from('access_requests')
      .select('id', { count: 'exact', head: true })
      .eq(isFinancial ? 'requester_id' : 'target_company_id', companyId)
      .eq('status', 'APPROVED')
      .gt('expires_at', new Date().toISOString()),
    supabase
      .from('evidence_transfers')
      .select('verified_at, verification_matched')
      .or(`sender_company_id.eq.${companyId},recipient_company_id.eq.${companyId}`)
      .limit(500),
  ]);

  if (approvals.error) return { ok: false, error: toActionError(approvals.error) };
  if (transferRows.error) return { ok: false, error: toActionError(transferRows.error) };

  const transfers = (transferRows.data ?? []).reduce(
    (acc, row) => {
      acc.total += 1;
      if (row.verified_at === null) acc.unopened += 1;
      else if (row.verification_matched) acc.verified += 1;
      else acc.mismatched += 1;
      return acc;
    },
    { total: 0, verified: 0, mismatched: 0, unopened: 0 },
  );

  return ok({
    receivables: receivables.data ?? null,
    incomingConfirmations: incoming.count ?? 0,
    pendingAccessRequests: access.count ?? 0,
    belowSafetyStock: lowStock.count ?? 0,
    evidenceCount: evidence.count ?? 0,
    activeApprovals: approvals.count ?? 0,
    transfers,
  });
}
