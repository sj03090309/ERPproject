'use server';

import { resolveActionContext } from '@/lib/auth';
import { ok, toActionError, type ActionResult } from '@/lib/errors';
import { listAuditLogsSchema, parseInput, type ListAuditLogsInput } from '@/lib/validation';
import type { AuditLog } from '@/types/erp';

/**
 * 감사 로그 조회.
 * RLS 가 "내가 행위자인 기록 + 내 데이터가 대상인 기록"으로 범위를 좁힌다.
 * 즉 금융기관이 내 데이터를 열람한 기록은 데이터 소유자에게도 보인다.
 */
export async function listAuditLogs(
  input: ListAuditLogsInput = {},
): Promise<ActionResult<{ rows: AuditLog[]; total: number }>> {
  const parsed = parseInput(listAuditLogsSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase } = context.data;
  const { action, limit, offset } = parsed.data;

  let query = supabase
    .from('audit_logs')
    .select('*', { count: 'exact' })
    .order('timestamp', { ascending: false })
    .range(offset, offset + limit - 1);

  if (action) query = query.eq('action', action);

  const { data, error, count } = await query;
  if (error) return { ok: false, error: toActionError(error) };

  return ok({ rows: data ?? [], total: count ?? 0 });
}
