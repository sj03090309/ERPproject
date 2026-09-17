-- =============================================================================
-- 0006. items : 품목 마스터
-- =============================================================================

create table public.items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  item_code text not null,
  name text not null,
  spec text,
  unit text not null default 'EA',
  item_type public.item_type not null,
  safety_stock numeric(18, 4) not null default 0,
  created_at timestamptz not null default now(),

  constraint items_item_code_not_blank check (length(btrim(item_code)) > 0),
  constraint items_name_not_blank check (length(btrim(name)) > 0),
  constraint items_unit_not_blank check (length(btrim(unit)) > 0),
  constraint items_safety_stock_non_negative check (safety_stock >= 0),
  constraint items_company_item_code_key unique (company_id, item_code),
  -- inventory_transactions 의 (company_id, item_id) 복합 FK 대상 키
  constraint items_company_id_id_key unique (company_id, id)
);

create index items_company_item_type_idx on public.items (company_id, item_type);

comment on table public.items is '테넌트별 품목 마스터. 수량은 numeric 으로 다룬다(부동소수점 금지).';

-- 테넌트/식별자 변경 가드 -----------------------------------------------------
create or replace function app.items_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.id <> old.id or new.company_id <> old.company_id then
    raise exception 'immutable_item_owner' using errcode = '42501';
  end if;

  if new.created_at <> old.created_at then
    raise exception 'immutable_created_at' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger items_guard_update
  before update on public.items
  for each row execute function app.items_guard();

-- RLS -------------------------------------------------------------------------
alter table public.items enable row level security;

create policy items_select_own
  on public.items
  for select
  to authenticated
  using (company_id = (select app.current_company_id()));

create policy items_insert_own
  on public.items
  for insert
  to authenticated
  with check (company_id = (select app.current_company_id()));

create policy items_update_own
  on public.items
  for update
  to authenticated
  using (company_id = (select app.current_company_id()))
  with check (company_id = (select app.current_company_id()));

create policy items_delete_own_admin
  on public.items
  for delete
  to authenticated
  using (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
  );
