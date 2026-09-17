-- =============================================================================
-- 0019. receivable_summary : 매출채권 증빙 강도 요약 (VIEW)
-- =============================================================================
-- 이 플랫폼의 핵심 지표는 "납품 금액"이 아니라 "상대방이 확인한 납품 금액"이다.
-- 금융기관이 심사 근거로 삼을 수 있는 채권과 그렇지 않은 채권을 갈라서 보여준다.
--
-- security_invoker = true : 하위 테이블의 RLS 를 그대로 적용받는다.
-- =============================================================================

create view public.receivable_summary
with (security_invoker = true) as
select
  it.company_id,
  count(*) as delivery_count,
  coalesce(sum(it.amount), 0) as total_amount,

  -- 상대방이 확인한 납품 = 심사 가능한 증빙
  count(*) filter (where dc.status = 'confirmed') as confirmed_count,
  coalesce(sum(it.amount) filter (where dc.status = 'confirmed'), 0) as confirmed_amount,

  count(*) filter (where dc.status = 'pending') as pending_count,
  coalesce(sum(it.amount) filter (where dc.status = 'pending'), 0) as pending_amount,

  count(*) filter (where dc.status = 'disputed') as disputed_count,
  coalesce(sum(it.amount) filter (where dc.status = 'disputed'), 0) as disputed_amount,

  -- 확인 요청 자체가 없는 납품 (미가입 거래처 등) = 자가 입력 상태
  count(*) filter (where dc.id is null) as unconfirmable_count,
  coalesce(sum(it.amount) filter (where dc.id is null), 0) as unconfirmable_amount,

  max(it.transaction_date) as last_delivery_date
from public.inventory_transactions it
left join public.delivery_confirmations dc on dc.inventory_transaction_id = it.id
where it.transaction_type = 'outbound'
group by it.company_id;

comment on view public.receivable_summary is
  '출고(납품) 기준 매출채권 요약. 확인 여부로 증빙 강도를 구분한다.';

revoke all on public.receivable_summary from anon;
grant select on public.receivable_summary to authenticated;
