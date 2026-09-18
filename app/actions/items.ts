'use server';

import { revalidatePath } from 'next/cache';
import { resolveActionContext } from '@/lib/auth';
import { fail, ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  createItemSchema,
  itemIdSchema,
  listItemsSchema,
  parseInput,
  updateItemSchema,
  type CreateItemInput,
  type ItemIdInput,
  type ListItemsInput,
  type UpdateItemInput,
} from '@/lib/validation';
import type { TablesUpdate } from '@/types/database';
import type { Item } from '@/types/erp';

/** 품목 등록. 테넌트 내 item_code 중복은 DB 제약(items_company_item_code_key)으로 막는다. */
export async function createItem(input: CreateItemInput): Promise<ActionResult<Item>> {
  const parsed = parseInput(createItemSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const values = parsed.data;

  const { data, error } = await supabase
    .from('items')
    .insert({
      company_id: companyId,
      item_code: values.itemCode,
      name: values.name,
      spec: values.spec ?? null,
      unit: values.unit,
      item_type: values.itemType,
      safety_stock: values.safetyStock,
    })
    .select()
    .single();

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data);
}

export async function listItems(
  input: ListItemsInput = {},
): Promise<ActionResult<{ rows: Item[]; total: number }>> {
  const parsed = parseInput(listItemsSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const { itemType, search, limit, offset } = parsed.data;

  let query = supabase
    .from('items')
    .select('*', { count: 'exact' })
    .eq('company_id', companyId)
    .order('item_code', { ascending: true })
    .range(offset, offset + limit - 1);

  if (itemType) query = query.eq('item_type', itemType);
  if (search) query = query.or(`item_code.ilike.%${search}%,name.ilike.%${search}%`);

  const { data, error, count } = await query;
  if (error) return { ok: false, error: toActionError(error) };

  return ok({ rows: data ?? [], total: count ?? 0 });
}

/**
 * 품목 부분 수정.
 * 품목코드는 바꾸지 않는다 — 원장이 품목을 참조하는 기준이라, 코드가 바뀌면
 * 과거 기록의 의미가 달라진다. 이름·규격·단위·구분·안전재고만 고칠 수 있다.
 */
export async function updateItem(input: UpdateItemInput): Promise<ActionResult<Item>> {
  const parsed = parseInput(updateItemSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;
  const { id, ...values } = parsed.data;

  const patch: TablesUpdate<'items'> = {};
  if (values.name !== undefined) patch.name = values.name;
  if (values.spec !== undefined) patch.spec = values.spec;
  if (values.unit !== undefined) patch.unit = values.unit;
  if (values.itemType !== undefined) patch.item_type = values.itemType;
  if (values.safetyStock !== undefined) patch.safety_stock = values.safetyStock;

  if (Object.keys(patch).length === 0) {
    return fail('VALIDATION_FAILED', '변경할 내용이 없습니다.');
  }

  const { data, error } = await supabase
    .from('items')
    .update(patch)
    .eq('id', id)
    .eq('company_id', companyId)
    .select()
    .maybeSingle();

  if (error) return { ok: false, error: toActionError(error) };
  if (!data) return fail('NOT_FOUND', '품목을 찾을 수 없습니다.');

  revalidatePath('/items');
  return ok(data);
}

/**
 * 품목 삭제. 입출고 기록이 있으면 거부한다.
 *
 * FK 로도 막히지만(23503), 그 오류 메시지는 "참조 대상을 찾을 수 없습니다"로 읽혀
 * 원인을 짐작할 수 없다. 여기서 먼저 확인해 이유를 분명히 알려 준다.
 */
export async function deleteItem(input: ItemIdInput): Promise<ActionResult<null>> {
  const parsed = parseInput(itemIdSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { count } = await supabase
    .from('inventory_transactions')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', companyId)
    .eq('item_id', parsed.data.id);

  if ((count ?? 0) > 0) {
    return fail(
      'VALIDATION_FAILED',
      `입출고 기록 ${count}건이 있는 품목은 삭제할 수 없습니다. 원장의 근거가 사라지기 때문입니다.`,
    );
  }

  const { error } = await supabase
    .from('items')
    .delete()
    .eq('id', parsed.data.id)
    .eq('company_id', companyId);

  if (error) return { ok: false, error: toActionError(error) };

  revalidatePath('/items');
  return ok(null);
}

/**
 * 품목별 입출고 기록 수.
 * 삭제 가능 여부를 화면에서 미리 보여주기 위한 값이다 — 누를 수 없는 버튼이
 * 왜 눌리지 않는지는 누르기 전에 알 수 있어야 한다.
 */
export async function listItemTransactionCounts(): Promise<ActionResult<Record<string, number>>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId } = context.data;

  const { data, error } = await supabase
    .from('inventory_transactions')
    .select('item_id')
    .eq('company_id', companyId);

  if (error) return { ok: false, error: toActionError(error) };

  const counts: Record<string, number> = {};
  for (const row of data ?? []) {
    counts[row.item_id] = (counts[row.item_id] ?? 0) + 1;
  }

  return ok(counts);
}
