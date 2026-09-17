'use server';

import { resolveActionContext } from '@/lib/auth';
import { ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  createItemSchema,
  listItemsSchema,
  parseInput,
  type CreateItemInput,
  type ListItemsInput,
} from '@/lib/validation';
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
