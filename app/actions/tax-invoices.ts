'use server';

import { revalidatePath } from 'next/cache';
import { resolveActionContext } from '@/lib/auth';
import { ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  listTaxInvoicesSchema,
  parseInput,
  registerTaxInvoiceSchema,
  taxInvoiceIdSchema,
  type ListTaxInvoicesInput,
  type RegisterTaxInvoiceInput,
  type TaxInvoiceIdInput,
} from '@/lib/validation';
import type { TaxInvoice } from '@/types/erp';

export interface RegisterTaxInvoiceResult {
  invoice: TaxInvoice;
  /** 매출계산서에 연결된 납품 건수. 월합계 계산서면 2건 이상이 된다. */
  matchedDeliveryCount: number;
  /** 매입계산서가 상대 매출계산서와 대조되어 납품 확인이 성립했는가 */
  crossVerified: boolean;
}

/**
 * 세금계산서 등록 + 자동 대조.
 *
 * 대조는 전부 DB 안에서 일어난다(register_tax_invoice). 상대 테넌트의 계산서를
 * 들여다봐야 하는데, 그 조회 결과를 애플리케이션으로 내보내면 남의 거래를 엿보는
 * 경로가 되기 때문이다. 이 액션이 돌려받는 것은 자사 계산서 행 하나뿐이다.
 */
export async function registerTaxInvoice(
  input: RegisterTaxInvoiceInput,
): Promise<ActionResult<RegisterTaxInvoiceResult>> {
  const parsed = parseInput(registerTaxInvoiceSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase } = context.data;
  const values = parsed.data;

  const { data, error } = await supabase.rpc('register_tax_invoice', {
    p_role: values.role,
    p_nts_approval_number: values.ntsApprovalNumber,
    p_issue_date: values.issueDate,
    p_supplier_business_number: values.supplierBusinessNumber,
    p_buyer_business_number: values.buyerBusinessNumber,
    p_supply_amount: values.supplyAmount,
    p_tax_amount: values.taxAmount,
  });

  if (error) return { ok: false, error: toActionError(error) };

  const invoice = (Array.isArray(data) ? data[0] : data) as TaxInvoice;

  revalidatePath('/tax-invoices');
  revalidatePath('/dashboard');
  revalidatePath('/inventory');
  revalidatePath('/deliveries');

  // 연결된 납품 건수는 별도 테이블에 있다 (월합계 계산서는 여러 건을 덮는다).
  const { count } = await supabase
    .from('tax_invoice_matches')
    .select('id', { count: 'exact', head: true })
    .eq('tax_invoice_id', invoice.id);

  return ok({
    invoice,
    matchedDeliveryCount: count ?? 0,
    // 매입계산서는 자사 원장에 연결되지 않는다. matched_at 만 서면 대조가 성립한 것이다.
    crossVerified: invoice.role === 'buyer' && invoice.matched_at !== null,
  });
}

export interface TaxInvoiceListResult {
  rows: TaxInvoice[];
  total: number;
  /** 계산서별 연결된 납품 건수 (월합계면 2건 이상) */
  matchCounts: Record<string, number>;
}

export async function listTaxInvoices(
  input: ListTaxInvoicesInput = {},
): Promise<ActionResult<TaxInvoiceListResult>> {
  const parsed = parseInput(listTaxInvoicesSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const { role, limit, offset } = parsed.data;

  let query = supabase
    .from('tax_invoices')
    .select('*', { count: 'exact' })
    .eq('company_id', companyId)
    .order('issue_date', { ascending: false })
    .range(offset, offset + limit - 1);

  if (role) query = query.eq('role', role);

  const { data, error, count } = await query;
  if (error) return { ok: false, error: toActionError(error) };

  const rows = data ?? [];
  const matchCounts: Record<string, number> = {};

  if (rows.length > 0) {
    const { data: matches } = await supabase
      .from('tax_invoice_matches')
      .select('tax_invoice_id')
      .in(
        'tax_invoice_id',
        rows.map((row) => row.id),
      );

    for (const match of matches ?? []) {
      matchCounts[match.tax_invoice_id] = (matchCounts[match.tax_invoice_id] ?? 0) + 1;
    }
  }

  return ok({ rows, total: count ?? 0, matchCounts });
}

/** 아직 대조되지 않은 계산서만 지울 수 있다 (RLS 정책 + 가드가 함께 강제한다) */
export async function deleteTaxInvoice(input: TaxInvoiceIdInput): Promise<ActionResult<null>> {
  const parsed = parseInput(taxInvoiceIdSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { error } = await supabase
    .from('tax_invoices')
    .delete()
    .eq('id', parsed.data.id)
    .eq('company_id', companyId);

  if (error) return { ok: false, error: toActionError(error) };

  revalidatePath('/tax-invoices');
  return ok(null);
}
