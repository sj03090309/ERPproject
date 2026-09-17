-- =============================================================================
-- 0015. 최소 정보 공개 경계
-- =============================================================================
-- 금융기관에게 inventory_transactions 의 '행 접근권'을 주지 않는다.
-- RLS 는 행 단위라서 한 번 열면 unit_price 같은 민감 컬럼까지 함께 열리기 때문이다.
-- 대신 승인된 범위에 대해 화이트리스트 컬럼만 반환하는 함수를 유일한 창구로 둔다.
--
-- ★ quantity 를 제공하지 않는 이유
--   amount = quantity × unit_price 이므로, 둘을 함께 주면 나눗셈으로 단가가 드러난다.
--   금융기관 심사에 필요한 것은 "납품 사실 + 채권 금액"이므로 수량은 공개 대상이 아니다.
-- =============================================================================

-- 1) 열람 요청 상대방의 기업 정보 조회 허용 -----------------------------------
-- 협력사는 어느 금융기관이 요청했는지 알아야 승인 판단을 할 수 있고,
-- 금융기관은 대상 기업의 상호를 확인해야 한다.
drop policy companies_select_visible on public.companies;

create policy companies_select_visible
  on public.companies
  for select
  to authenticated
  using (
    id = (select app.current_company_id())
    or app.is_linked_partner_company(id)
    or app.is_delivery_counterparty_company(id)
    or app.is_access_request_counterparty(id)
  );

-- 2) 증빙 해시가 등록된 원장의 불변성 -----------------------------------------
-- 확인(confirmed) 뿐 아니라 해시 커밋먼트가 등록된 뒤에도 원장을 바꿀 수 없다.
-- 바꿀 수 있다면 해시 대조가 증거로서 의미를 잃는다.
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

  if exists (
    select 1
      from public.data_hashes dh
     where dh.source_type = 'inventory_transaction'
       and dh.source_id = v_transaction_id
  ) then
    raise exception 'hashed_evidence_is_immutable: 증빙 해시가 등록된 거래 기록은 변경할 수 없습니다 (%)', tg_op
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

-- 3) 금융기관용 최소 공개 창구 -------------------------------------------------
create or replace function public.get_approved_evidence(
  p_access_request_id uuid,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns table (
  inventory_transaction_id uuid,
  transaction_date date,
  amount numeric,
  statement_no text,
  purchase_order_no text,
  tax_invoice_no text,
  tax_invoice_linked boolean,
  debtor_name text,
  debtor_business_registration_number text,
  payment_method public.payment_method,
  payment_term_days integer,
  due_date date,
  confirmation_status public.confirmation_status,
  confirmed_at timestamptz,
  evidence_hash_count integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_request public.access_requests;
  v_ids uuid[];
  v_row_count integer;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_request
    from public.access_requests ar
   where ar.id = p_access_request_id;

  if not found then
    raise exception 'access_request_not_found: 열람 요청을 찾을 수 없습니다' using errcode = '42501';
  end if;

  if v_request.requester_id <> v_company_id then
    raise exception 'tenant_mismatch: 열람 권한이 없는 요청입니다' using errcode = '42501';
  end if;

  if v_request.status <> 'APPROVED' then
    raise exception 'access_not_approved: 승인되지 않은 열람 요청입니다' using errcode = '42501';
  end if;

  if v_request.expires_at is null or v_request.expires_at <= now() then
    raise exception 'access_expired: 열람 권한이 만료되었습니다' using errcode = '42501';
  end if;

  select array_agg(distinct element::uuid)
    into v_ids
    from jsonb_array_elements_text(v_request.scope -> 'transaction_ids') as element;

  return query
  select
    it.id,
    it.transaction_date,
    it.amount,
    it.statement_no,
    it.purchase_order_no,
    it.tax_invoice_no,
    it.tax_invoice_linked,
    coalesce(buyer.name, p.name),
    coalesce(buyer.business_registration_number, p.business_registration_number),
    p.payment_method,
    p.payment_term_days,
    (it.transaction_date + p.payment_term_days)::date,
    dc.status,
    dc.confirmed_at,
    (
      select count(*)::integer
        from public.data_hashes dh
       where dh.company_id = it.company_id
         and dh.source_type = 'inventory_transaction'
         and dh.source_id = it.id
    )
  from public.inventory_transactions it
  join public.partners p
    on p.id = it.partner_id
   and p.company_id = it.company_id
  left join public.companies buyer on buyer.id = p.partner_company_id
  left join public.delivery_confirmations dc on dc.inventory_transaction_id = it.id
  where it.id = any (v_ids)
    and it.company_id = v_request.target_company_id
    and it.transaction_type = 'outbound'
  order by it.transaction_date desc, it.id;

  get diagnostics v_row_count = row_count;

  perform app.write_audit_log(
    'data.transmitted',
    'access_requests',
    p_access_request_id::text,
    v_request.target_company_id,
    jsonb_build_object('kind', 'evidence_summary', 'row_count', v_row_count),
    p_ip_address,
    p_user_agent
  );

  return;
end;
$$;

comment on function public.get_approved_evidence(uuid, inet, text) is
  '승인·유효한 열람 범위에 대해 화이트리스트 컬럼만 반환한다. 단가·수량·품목은 공개하지 않는다.';

revoke all on function public.get_approved_evidence(uuid, inet, text) from public;
grant execute on function public.get_approved_evidence(uuid, inet, text) to authenticated;
