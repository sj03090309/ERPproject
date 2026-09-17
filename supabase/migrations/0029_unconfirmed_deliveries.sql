-- =============================================================================
-- 0029. unconfirmed_deliveries : 확인 요청이 없는 납품 집계 (VIEW)
-- =============================================================================
-- 거래처 화면에서 "이 거래처에 확인 요청 없이 남아 있는 납품이 몇 건인지"를 보여주기 위한 뷰.
-- 미가입 거래처였다가 나중에 연결된 경우, 이 수치가 곧 '증빙으로 승격 가능한 채권'이다.
-- =============================================================================

create view public.unconfirmed_deliveries
with (security_invoker = true) as
select
  it.company_id,
  it.partner_id,
  count(*) as delivery_count,
  coalesce(sum(it.amount), 0) as total_amount,
  min(it.transaction_date) as earliest_date,
  max(it.transaction_date) as latest_date
from public.inventory_transactions it
left join public.delivery_confirmations dc on dc.inventory_transaction_id = it.id
where it.transaction_type = 'outbound'
  and dc.id is null
group by it.company_id, it.partner_id;

comment on view public.unconfirmed_deliveries is
  '확인 요청이 없는 출고(납품) 집계. 거래처가 연결되면 확인 요청을 일괄 생성할 수 있다.';

revoke all on public.unconfirmed_deliveries from anon;
grant select on public.unconfirmed_deliveries to authenticated;
