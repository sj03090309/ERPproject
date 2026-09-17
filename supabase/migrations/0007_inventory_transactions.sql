-- =============================================================================
-- 0007. inventory_transactions : 입출고 원장 (이 시스템의 심장)
-- =============================================================================
-- outbound 레코드 = "이 기업이 이 날짜에 이만큼 실제 납품했다"는 1차 기록이며
-- 매출채권 증빙의 원천 데이터다. 따라서 단순 재고 차감용 로그가 아니라
--   - 거래명세서/발주서/세금계산서 번호를 함께 보관하고(교차 대조용),
--   - 상대방이 확인한 뒤에는 수정·삭제를 차단한다(위변조 방지).
--
-- 테넌트 교차 방지: item / partner / created_by 를 단일 FK 대신
-- (company_id, <id>) 복합 FK 로 걸어 DB 차원에서 다른 테넌트의 행 참조를 봉쇄한다.
-- =============================================================================

create table public.inventory_transactions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  item_id uuid not null,
  partner_id uuid,
  transaction_type public.transaction_type not null,
  quantity numeric(18, 4) not null,
  unit_price numeric(18, 4) not null default 0,
  amount numeric(24, 4) generated always as (round(quantity * unit_price, 4)) stored,
  transaction_date date not null,
  lot_number text,
  warehouse text,
  statement_no text,
  purchase_order_no text,
  tax_invoice_linked boolean not null default false,
  tax_invoice_no text,
  created_by uuid not null,
  created_at timestamptz not null default now(),

  constraint inventory_transactions_item_fk
    foreign key (company_id, item_id)
    references public.items (company_id, id) on delete restrict,
  constraint inventory_transactions_partner_fk
    foreign key (company_id, partner_id)
    references public.partners (company_id, id) on delete restrict,
  constraint inventory_transactions_created_by_fk
    foreign key (company_id, created_by)
    references public.users (company_id, id) on delete restrict,

  -- 입고/출고는 양수, 재고조정은 0 이 아닌 값(부호로 증감 표현)
  constraint inventory_transactions_quantity_sign
    check (
      case transaction_type
        when 'adjustment' then quantity <> 0
        else quantity > 0
      end
    ),
  constraint inventory_transactions_unit_price_non_negative check (unit_price >= 0),
  -- 재고조정을 제외하면 거래 상대방이 반드시 있어야 한다
  constraint inventory_transactions_partner_required
    check (transaction_type = 'adjustment' or partner_id is not null),
  constraint inventory_transactions_tax_invoice_consistency
    check (tax_invoice_linked = (tax_invoice_no is not null))
);

create index inventory_transactions_company_date_idx
  on public.inventory_transactions (company_id, transaction_date desc);
create index inventory_transactions_company_partner_idx
  on public.inventory_transactions (company_id, partner_id);
create index inventory_transactions_company_item_date_idx
  on public.inventory_transactions (company_id, item_id, transaction_date desc);
create index inventory_transactions_statement_no_idx
  on public.inventory_transactions (company_id, statement_no)
  where statement_no is not null;
create index inventory_transactions_tax_invoice_no_idx
  on public.inventory_transactions (company_id, tax_invoice_no)
  where tax_invoice_no is not null;

comment on table public.inventory_transactions is
  '입출고 원장. outbound 레코드가 매출채권 증빙의 원천 데이터이며 단일 진실 공급원이다.';
comment on column public.inventory_transactions.amount is
  'quantity * unit_price 생성 컬럼. 애플리케이션에서 임의로 설정할 수 없다.';

-- 원장 불변성 가드 -------------------------------------------------------------
-- 상대방이 확인(confirmed)한 납품 기록은 수정·삭제할 수 없다.
create or replace function app.inventory_transactions_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_transaction_id uuid := case tg_op when 'DELETE' then old.id else new.id end;
begin
  if exists (
    select 1
      from public.delivery_confirmations dc
     where dc.inventory_transaction_id = v_transaction_id
       and dc.status = 'confirmed'
  ) then
    raise exception 'confirmed_delivery_is_immutable: 상대방이 확인한 납품 기록은 변경할 수 없습니다 (%)', tg_op
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if new.id <> old.id
     or new.company_id <> old.company_id
     or new.transaction_type <> old.transaction_type
     or new.created_by <> old.created_by
     or new.created_at <> old.created_at then
    raise exception 'immutable_ledger_fields: 원장의 식별·귀속 필드는 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger inventory_transactions_guard_update
  before update on public.inventory_transactions
  for each row execute function app.inventory_transactions_guard();

create trigger inventory_transactions_guard_delete
  before delete on public.inventory_transactions
  for each row execute function app.inventory_transactions_guard();

-- RLS -------------------------------------------------------------------------
alter table public.inventory_transactions enable row level security;

-- 소유 테넌트 + 납품 확인을 요청받은 거래 상대방만 열람
-- (금융기관 열람은 Part 2 에서 access_requests 승인 조건으로 추가한다)
create policy inventory_transactions_select_related
  on public.inventory_transactions
  for select
  to authenticated
  using (
    company_id = (select app.current_company_id())
    or app.is_transaction_counterparty(id)
  );

create policy inventory_transactions_insert_own
  on public.inventory_transactions
  for insert
  to authenticated
  with check (
    company_id = (select app.current_company_id())
    and created_by = auth.uid()
  );

create policy inventory_transactions_update_own_admin
  on public.inventory_transactions
  for update
  to authenticated
  using (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
  )
  with check (company_id = (select app.current_company_id()));

create policy inventory_transactions_delete_own_admin
  on public.inventory_transactions
  for delete
  to authenticated
  using (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
  );
