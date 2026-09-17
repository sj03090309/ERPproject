-- =============================================================================
-- 0008. delivery_confirmations : 거래 상대방 확인 (일반 ERP 와의 결정적 차이)
-- =============================================================================
-- 자가 입력 기록(inventory_transactions)을 "상대방이 확인한 기록"으로 승격시킨다.
-- 금융기관이 심사 근거로 삼을 수 있는 최소 요건이며, 다음을 DB 차원에서 보장한다.
--   * 납품 기록 소유 기업은 스스로 확인할 수 없다 (self-confirmation 금지)
--   * 확인/이의제기는 pending 상태에서 한 번만 가능하다
--   * 확인 이후 원장은 수정·삭제 불가 (0007 의 가드 트리거)
-- =============================================================================

create table public.delivery_confirmations (
  id uuid primary key default gen_random_uuid(),
  inventory_transaction_id uuid not null unique
    references public.inventory_transactions (id) on delete cascade,
  confirming_company_id uuid not null references public.companies (id) on delete restrict,
  status public.confirmation_status not null default 'pending',
  confirmation_method public.confirmation_method not null default 'in_platform',
  confirmed_at timestamptz,
  dispute_reason text,
  created_at timestamptz not null default now(),

  constraint delivery_confirmations_confirmed_at_consistency
    check ((status = 'confirmed') = (confirmed_at is not null)),
  constraint delivery_confirmations_dispute_reason_consistency
    check ((status = 'disputed') = (dispute_reason is not null))
);

create index delivery_confirmations_company_status_idx
  on public.delivery_confirmations (confirming_company_id, status);
create index delivery_confirmations_status_idx
  on public.delivery_confirmations (status);

comment on table public.delivery_confirmations is
  '거래 상대방의 납품 확인 기록. 자가 입력 데이터를 심사 가능한 증빙으로 승격시킨다.';

-- 확인 흐름 가드 ---------------------------------------------------------------
create or replace function app.delivery_confirmations_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_supplier_company_id uuid;
begin
  if tg_op = 'INSERT' then
    select it.company_id into v_supplier_company_id
      from public.inventory_transactions it
     where it.id = new.inventory_transaction_id;

    if v_supplier_company_id is null then
      raise exception 'transaction_not_found' using errcode = '23503';
    end if;

    if new.confirming_company_id = v_supplier_company_id then
      raise exception 'self_confirmation_not_allowed: 납품 기록 소유 기업은 스스로 확인할 수 없습니다'
        using errcode = '42501';
    end if;

    if new.status <> 'pending' then
      raise exception 'confirmation_must_start_pending: 확인 요청은 pending 으로만 생성할 수 있습니다'
        using errcode = '23514';
    end if;

    new.confirmed_at := null;
    new.dispute_reason := null;
    return new;
  end if;

  -- UPDATE
  if new.id <> old.id
     or new.inventory_transaction_id <> old.inventory_transaction_id
     or new.confirming_company_id <> old.confirming_company_id
     or new.created_at <> old.created_at then
    raise exception 'immutable_confirmation_link: 확인 대상/주체는 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  if old.status <> 'pending' then
    raise exception 'confirmation_already_resolved: 이미 처리된 확인 요청입니다'
      using errcode = '23514';
  end if;

  if new.status = 'confirmed' then
    new.confirmed_at := now();
    new.dispute_reason := null;
  elsif new.status = 'disputed' then
    new.confirmed_at := null;
    if coalesce(btrim(new.dispute_reason), '') = '' then
      raise exception 'dispute_reason_required: 이의제기 사유가 필요합니다' using errcode = '23514';
    end if;
  else
    raise exception 'invalid_status_transition: pending 에서는 confirmed 또는 disputed 로만 변경할 수 있습니다'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger delivery_confirmations_guard_write
  before insert or update on public.delivery_confirmations
  for each row execute function app.delivery_confirmations_guard();

-- RLS -------------------------------------------------------------------------
alter table public.delivery_confirmations enable row level security;

create policy delivery_confirmations_select_related
  on public.delivery_confirmations
  for select
  to authenticated
  using (
    confirming_company_id = (select app.current_company_id())
    or app.owns_transaction(inventory_transaction_id)
  );

-- 확인 요청 생성은 납품 기록 소유자(공급기업)만 가능
create policy delivery_confirmations_insert_by_owner
  on public.delivery_confirmations
  for insert
  to authenticated
  with check (
    app.owns_transaction(inventory_transaction_id)
    and status = 'pending'
  );

-- 확인/이의제기는 지정된 상대 기업만, pending 상태에서만 가능
create policy delivery_confirmations_update_by_counterparty
  on public.delivery_confirmations
  for update
  to authenticated
  using (
    confirming_company_id = (select app.current_company_id())
    and status = 'pending'
  )
  with check (
    confirming_company_id = (select app.current_company_id())
    and status in ('confirmed', 'disputed')
  );

-- DELETE 정책 없음: 확인 기록은 증빙의 일부이므로 개별 삭제를 허용하지 않는다.
