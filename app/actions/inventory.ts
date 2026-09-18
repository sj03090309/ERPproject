'use server';

import { resolveActionContext } from '@/lib/auth';
import { ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  getInventoryBalanceSchema,
  parseInput,
  recordInboundSchema,
  recordOutboundSchema,
  type GetInventoryBalanceInput,
  type RecordInboundInput,
  type RecordOutboundInput,
} from '@/lib/validation';
import type {
  InventoryBalance,
  InventoryTransaction,
  InventoryTransactionWithRelations,
} from '@/types/erp';

/** 입고 기록. 원장 기록과 감사 로그를 DB 함수 안에서 한 트랜잭션으로 처리한다. */
export async function recordInboundTransaction(
  input: RecordInboundInput,
): Promise<ActionResult<InventoryTransaction>> {
  const parsed = parseInput(recordInboundSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;
  const values = parsed.data;

  const { data, error } = await supabase.rpc('record_inbound_transaction', {
    p_item_id: values.itemId,
    p_partner_id: values.partnerId,
    p_quantity: values.quantity,
    p_unit_price: values.unitPrice,
    p_transaction_date: values.transactionDate,
    p_lot_number: values.lotNumber ?? undefined,
    p_warehouse: values.warehouse ?? undefined,
    p_statement_no: values.statementNo ?? undefined,
    p_purchase_order_no: values.purchaseOrderNo ?? undefined,
    p_tax_invoice_no: values.taxInvoiceNo ?? undefined,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as InventoryTransaction);
}

/**
 * 출고(납품) 기록 — 매출채권 증빙의 원천 기록.
 * 재고가 부족하면 거부되고, 상대가 플랫폼 가입 기업이면
 * delivery_confirmations(pending) 이 같은 트랜잭션에서 함께 생성된다.
 */
export async function recordOutboundTransaction(
  input: RecordOutboundInput,
): Promise<ActionResult<InventoryTransaction>> {
  const parsed = parseInput(recordOutboundSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;
  const values = parsed.data;

  const { data, error } = await supabase.rpc('record_outbound_transaction', {
    p_item_id: values.itemId,
    p_partner_id: values.partnerId,
    p_quantity: values.quantity,
    p_unit_price: values.unitPrice,
    p_transaction_date: values.transactionDate,
    p_lot_number: values.lotNumber ?? undefined,
    p_warehouse: values.warehouse ?? undefined,
    p_statement_no: values.statementNo ?? undefined,
    p_purchase_order_no: values.purchaseOrderNo ?? undefined,
    p_tax_invoice_no: values.taxInvoiceNo ?? undefined,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as InventoryTransaction);
}

export interface OutboundDelivery {
  id: string;
  transactionDate: string;
  amount: number | null;
  statementNo: string | null;
  taxInvoiceNo: string | null;
  partnerName: string | null;
  confirmationStatus: 'pending' | 'confirmed' | 'disputed' | null;
  evidenceCount: number;
}

/**
 * 출고(납품) 목록 — 증빙 등록·열람 요청의 대상이 되는 기록들.
 * data_hashes 는 source_id 가 다형성 참조라 FK 임베드를 쓸 수 없어 별도로 집계한다.
 */
export async function listOutboundDeliveries(
  limit = 100,
): Promise<ActionResult<OutboundDelivery[]>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const [transactions, hashes] = await Promise.all([
    supabase
      .from('inventory_transactions')
      .select(
        `id, transaction_date, amount, statement_no, tax_invoice_no,
         partner:partners!inventory_transactions_partner_fk(name),
         delivery_confirmation:delivery_confirmations(status)`,
      )
      .eq('company_id', companyId)
      .eq('transaction_type', 'outbound')
      .order('transaction_date', { ascending: false })
      .limit(limit),
    supabase
      .from('data_hashes')
      .select('source_id')
      .eq('company_id', companyId)
      .eq('source_type', 'inventory_transaction'),
  ]);

  if (transactions.error) return { ok: false, error: toActionError(transactions.error) };
  if (hashes.error) return { ok: false, error: toActionError(hashes.error) };

  const evidenceCounts = new Map<string, number>();
  for (const row of hashes.data ?? []) {
    evidenceCounts.set(row.source_id, (evidenceCounts.get(row.source_id) ?? 0) + 1);
  }

  return ok(
    (transactions.data ?? []).map((row) => ({
      id: row.id,
      transactionDate: row.transaction_date,
      amount: row.amount,
      statementNo: row.statement_no,
      taxInvoiceNo: row.tax_invoice_no,
      partnerName: row.partner?.name ?? null,
      confirmationStatus: row.delivery_confirmation?.status ?? null,
      evidenceCount: evidenceCounts.get(row.id) ?? 0,
    })),
  );
}

export interface InventoryBalanceResult {
  balances: InventoryBalance[];
  history: InventoryTransactionWithRelations[];
}

/** 품목별 현재고 조회. itemId 를 주면 해당 품목의 원장 이력도 함께 조회할 수 있다. */
export async function getInventoryBalance(
  input: GetInventoryBalanceInput = {},
): Promise<ActionResult<InventoryBalanceResult>> {
  const parsed = parseInput(getInventoryBalanceSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const { itemId, itemType, search, includeHistory, historyLimit } = parsed.data;

  let balanceQuery = supabase
    .from('inventory_balances')
    .select('*')
    .eq('company_id', companyId)
    .order('item_code', { ascending: true });

  if (itemId) balanceQuery = balanceQuery.eq('item_id', itemId);
  if (itemType) balanceQuery = balanceQuery.eq('item_type', itemType);
  // search 는 zod 에서 PostgREST 필터 문자를 걸러 낸 값이다 (lib/validation.ts 의 searchText)
  if (search) balanceQuery = balanceQuery.or(`item_code.ilike.%${search}%,item_name.ilike.%${search}%`);

  const { data: balances, error: balanceError } = await balanceQuery;
  if (balanceError) return { ok: false, error: toActionError(balanceError) };

  if (!includeHistory) {
    return ok({ balances: balances ?? [], history: [] });
  }

  let historyQuery = supabase
    .from('inventory_transactions')
    .select(
      `*,
       item:items!inventory_transactions_item_fk(id, item_code, name, unit),
       partner:partners!inventory_transactions_partner_fk(id, name, verification_status),
       delivery_confirmation:delivery_confirmations(id, status, confirmation_method, confirmed_at, dispute_reason)`,
    )
    .eq('company_id', companyId)
    .order('transaction_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(historyLimit);

  if (itemId) historyQuery = historyQuery.eq('item_id', itemId);

  const { data: history, error: historyError } = await historyQuery;
  if (historyError) return { ok: false, error: toActionError(historyError) };

  return ok({
    balances: balances ?? [],
    history: (history ?? []) as unknown as InventoryTransactionWithRelations[],
  });
}
