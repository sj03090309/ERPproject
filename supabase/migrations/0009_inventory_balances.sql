-- =============================================================================
-- 0009. inventory_balances : 원장 기반 실시간 재고 (VIEW)
-- =============================================================================
-- Materialized View 를 쓰지 않는 이유
--   * MV 는 security_invoker 를 지원하지 않아 소유자 권한으로 읽히며, 이는
--     테넌트 간 데이터 누출 경로가 된다. (치명적 결함으로 간주)
--   * 원장(inventory_transactions)을 단일 진실 공급원으로 유지해야 한다.
-- 규모가 커지면 (company_id, item_id) 증분 집계 테이블 + 트리거로 전환하되,
-- 그 경우에도 RLS 가 걸린 테이블이어야 한다.
-- =============================================================================

create view public.inventory_balances
with (security_invoker = true) as
with ledger as (
  select
    it.company_id,
    it.item_id,
    sum(
      case it.transaction_type
        when 'inbound' then it.quantity
        when 'outbound' then -it.quantity
        else it.quantity
      end
    ) as quantity_on_hand,
    sum(case when it.transaction_type = 'inbound' then it.quantity else 0 end) as total_inbound_quantity,
    sum(case when it.transaction_type = 'outbound' then it.quantity else 0 end) as total_outbound_quantity,
    sum(case when it.transaction_type = 'outbound' then it.amount else 0 end) as total_outbound_amount,
    max(it.transaction_date) as last_transaction_date
  from public.inventory_transactions it
  group by it.company_id, it.item_id
)
select
  i.company_id,
  i.id as item_id,
  i.item_code,
  i.name as item_name,
  i.spec,
  i.unit,
  i.item_type,
  i.safety_stock,
  coalesce(l.quantity_on_hand, 0) as quantity_on_hand,
  coalesce(l.total_inbound_quantity, 0) as total_inbound_quantity,
  coalesce(l.total_outbound_quantity, 0) as total_outbound_quantity,
  coalesce(l.total_outbound_amount, 0) as total_outbound_amount,
  l.last_transaction_date,
  coalesce(l.quantity_on_hand, 0) < i.safety_stock as below_safety_stock
from public.items i
left join ledger l
  on l.company_id = i.company_id
 and l.item_id = i.id;

comment on view public.inventory_balances is
  '원장 집계 기반 실시간 재고. security_invoker=true 로 하위 테이블의 RLS 를 그대로 적용받는다.';

revoke all on public.inventory_balances from anon;
grant select on public.inventory_balances to authenticated;

-- 현재고 조회 헬퍼 -------------------------------------------------------------
-- SECURITY INVOKER: 호출자의 RLS 가 적용되므로 다른 테넌트 수량은 집계되지 않는다.
create or replace function app.stock_on_hand(p_company_id uuid, p_item_id uuid)
returns numeric
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_quantity numeric;
begin
  select coalesce(sum(
           case it.transaction_type
             when 'inbound' then it.quantity
             when 'outbound' then -it.quantity
             else it.quantity
           end
         ), 0)
    into v_quantity
    from public.inventory_transactions it
   where it.company_id = p_company_id
     and it.item_id = p_item_id;

  return v_quantity;
end;
$$;

grant execute on function app.stock_on_hand(uuid, uuid) to authenticated;
