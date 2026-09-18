-- =============================================================================
-- 0040. 월합계 세금계산서 — 한 장이 여러 납품을 덮는 경우
-- =============================================================================
-- 문제
--   0039 는 세금계산서 한 장이 납품 한 건에 대응한다고 보고 만들었다
--   (tax_invoices.inventory_transaction_id). 그런데 실무에서 가장 흔한 형태는
--   한 달치 납품을 한 장으로 묶는 월합계 세금계산서다. 작성일자는 그 달의 말일이고
--   공급가액은 그 달 납품의 합계다. 1:1 매칭만 하면 이 경우가 전부 '대조 안 됨'으로 남는다.
--
-- 해결
--   연결을 별도 테이블로 뺀다. 한 계산서가 여러 납품을 가리킬 수 있게 된다.
--   1:1 은 이 구조의 특수한 경우가 된다.
--
-- 매칭 규칙 (둘 중 하나만 성립하면 연결한다)
--   1) 단건 정확 일치 : 작성일자 ±15일 안에 금액이 같은 미매칭 출고가 '정확히 하나'
--   2) 월합계         : 작성일자가 속한 달의 미매칭 출고 '전체 합'이 공급가액과 같음
--
--   부분집합 합(어느 몇 건을 고르면 합이 맞는가)은 풀지 않는다. 조합 폭발이 나고,
--   무엇보다 '기계가 임의로 고른 묶음'은 증빙이 될 수 없다. 사람이 확인해야 한다.
--   그래서 후보가 애매하면 연결하지 않고 '대조 안 됨'으로 남긴다.
-- =============================================================================

-- 복합 FK 대상 키
alter table public.tax_invoices
  add constraint tax_invoices_company_id_id_key unique (company_id, id);

create table public.tax_invoice_matches (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  tax_invoice_id uuid not null,
  inventory_transaction_id uuid not null,
  matched_at timestamptz not null default now(),

  -- 한 납품이 두 장의 계산서에 잡히면 이중 증빙이 된다
  constraint tax_invoice_matches_transaction_unique unique (inventory_transaction_id),
  constraint tax_invoice_matches_invoice_fk
    foreign key (company_id, tax_invoice_id)
    references public.tax_invoices (company_id, id) on delete cascade,
  constraint tax_invoice_matches_transaction_fk
    foreign key (company_id, inventory_transaction_id)
    references public.inventory_transactions (company_id, id) on delete restrict
);

create index tax_invoice_matches_invoice_idx
  on public.tax_invoice_matches (tax_invoice_id);

comment on table public.tax_invoice_matches is
  '세금계산서 ↔ 납품 연결. 월합계 계산서는 한 장이 여러 납품을 가리킨다.';

-- 0039 에서 만든 1:1 연결을 옮긴다
insert into public.tax_invoice_matches (company_id, tax_invoice_id, inventory_transaction_id, matched_at)
select t.company_id, t.id, t.inventory_transaction_id, coalesce(t.matched_at, now())
  from public.tax_invoices t
 where t.inventory_transaction_id is not null;

-- 가드 : 연결은 대조 절차만 만들 수 있고, 한 번 생기면 바꿀 수 없다 -------------
create or replace function app.tax_invoice_matches_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.tax_invoice_role;
begin
  if tg_op = 'INSERT' then
    select t.role into v_role
      from public.tax_invoices t
     where t.id = new.tax_invoice_id and t.company_id = new.company_id;

    if v_role is null then
      raise exception 'tax_invoice_not_found' using errcode = '23503';
    end if;

    -- 매입계산서는 자사 원장을 가리키지 않는다. 상대 기업의 납품이기 때문이다.
    if v_role = 'buyer' then
      raise exception 'tax_invoice_role_mismatch: 매입세금계산서는 자사 납품에 연결할 수 없습니다'
        using errcode = '42501';
    end if;

    return new;
  end if;

  raise exception 'immutable_tax_invoice_match: 세금계산서 연결은 변경·삭제할 수 없습니다'
    using errcode = '42501';
end;
$$;

create trigger tax_invoice_matches_guard_write
  before insert or update or delete on public.tax_invoice_matches
  for each row execute function app.tax_invoice_matches_guard();

alter table public.tax_invoice_matches enable row level security;

create policy tax_invoice_matches_select_own
  on public.tax_invoice_matches for select to authenticated
  using (company_id = (select app.current_company_id()));

-- 쓰기 정책 없음. 연결은 register_tax_invoice 만 만든다.
revoke all on public.tax_invoice_matches from anon, authenticated, service_role;
grant select on public.tax_invoice_matches to authenticated;

-- 채권 요약 : 연결 테이블을 거쳐 센다 ------------------------------------------
-- 한 계산서가 여러 납품을 덮으므로 tax_invoices 를 직접 조인하면 행이 부풀어
-- 금액이 중복 집계된다. 연결 테이블은 납품당 1행이므로 그런 일이 없다.
create or replace view public.receivable_summary
with (security_invoker = true) as
select
  it.company_id,
  count(*) as delivery_count,
  coalesce(sum(it.amount), 0) as total_amount,

  count(*) filter (where dc.status = 'confirmed') as confirmed_count,
  coalesce(sum(it.amount) filter (where dc.status = 'confirmed'), 0) as confirmed_amount,

  count(*) filter (where dc.status = 'pending') as pending_count,
  coalesce(sum(it.amount) filter (where dc.status = 'pending'), 0) as pending_amount,

  count(*) filter (where dc.status = 'disputed') as disputed_count,
  coalesce(sum(it.amount) filter (where dc.status = 'disputed'), 0) as disputed_amount,

  count(*) filter (where dc.id is null) as unconfirmable_count,
  coalesce(sum(it.amount) filter (where dc.id is null), 0) as unconfirmable_amount,

  max(it.transaction_date) as last_delivery_date,

  count(*) filter (
    where dc.status = 'confirmed' and dc.confirmation_method = 'tax_invoice_match'
  ) as tax_invoice_confirmed_count,
  coalesce(sum(it.amount) filter (
    where dc.status = 'confirmed' and dc.confirmation_method = 'tax_invoice_match'
  ), 0) as tax_invoice_confirmed_amount,

  count(*) filter (where tim.id is not null and dc.status is distinct from 'confirmed')
    as tax_invoiced_only_count,
  coalesce(sum(it.amount) filter (
    where tim.id is not null and dc.status is distinct from 'confirmed'
  ), 0) as tax_invoiced_only_amount
from public.inventory_transactions it
left join public.delivery_confirmations dc on dc.inventory_transaction_id = it.id
left join public.tax_invoice_matches tim on tim.inventory_transaction_id = it.id
where it.transaction_type = 'outbound'
group by it.company_id;

comment on view public.receivable_summary is
  '출고(납품) 기준 매출채권 요약. 확인 여부와 확인 근거로 증빙 강도를 구분한다.';

revoke all on public.receivable_summary from anon;
grant select on public.receivable_summary to authenticated;

-- 등록 + 대조 RPC 교체 ----------------------------------------------------------
create or replace function public.register_tax_invoice(
  p_role public.tax_invoice_role,
  p_nts_approval_number text,
  p_issue_date date,
  p_supplier_business_number text,
  p_buyer_business_number text,
  p_supply_amount numeric,
  p_tax_amount numeric default 0,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.tax_invoices
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_invoice public.tax_invoices;
  v_approval text := regexp_replace(coalesce(p_nts_approval_number, ''), '[^0-9]', '', 'g');
  v_supplier_brn text := regexp_replace(coalesce(p_supplier_business_number, ''), '[^0-9]', '', 'g');
  v_buyer_brn text := regexp_replace(coalesce(p_buyer_business_number, ''), '[^0-9]', '', 'g');
  v_tx_ids uuid[];
  v_sum numeric;
  v_counterpart public.tax_invoices;
  v_confirmed integer;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if v_approval !~ '^[0-9]{24}$' then
    raise exception 'invalid_approval_number: 국세청 승인번호는 숫자 24자리여야 합니다'
      using errcode = '22023';
  end if;

  if left(v_approval, 8) <> to_char(p_issue_date, 'YYYYMMDD') then
    raise exception 'approval_number_date_mismatch: 승인번호 앞 8자리가 작성일자와 다릅니다'
      using errcode = '22023';
  end if;

  insert into public.tax_invoices (
    company_id, role, nts_approval_number, issue_date,
    supplier_business_number, buyer_business_number,
    supply_amount, tax_amount, registered_by
  )
  values (
    v_company_id, p_role, v_approval, p_issue_date,
    v_supplier_brn, v_buyer_brn,
    p_supply_amount, coalesce(p_tax_amount, 0), auth.uid()
  )
  returning * into v_invoice;

  perform app.write_audit_log(
    'tax_invoice.registered', 'tax_invoices', v_invoice.id::text, v_company_id,
    jsonb_build_object('role', p_role::text, 'issue_date', to_char(p_issue_date, 'YYYY-MM-DD')),
    p_ip_address, p_user_agent
  );

  -- ---------------------------------------------------------------------------
  -- 매출세금계산서 : 자사 원장에서 대응하는 출고를 찾는다
  -- ---------------------------------------------------------------------------
  if p_role = 'supplier' then
    -- (1) 단건 정확 일치 — 후보가 정확히 하나일 때만
    select array_agg(it.id) into v_tx_ids
      from public.inventory_transactions it
      join public.partners p on p.id = it.partner_id
     where it.company_id = v_company_id
       and it.transaction_type = 'outbound'
       and p.business_registration_number = v_buyer_brn
       and it.transaction_date between p_issue_date - 15 and p_issue_date + 15
       and it.amount = p_supply_amount
       and not exists (
         select 1 from public.tax_invoice_matches m
          where m.inventory_transaction_id = it.id
       );

    -- (2) 월합계 — 작성일자가 속한 달의 미매칭 출고 전체 합이 공급가액과 같은가
    if v_tx_ids is null or array_length(v_tx_ids, 1) <> 1 then
      select array_agg(it.id), coalesce(sum(it.amount), 0) into v_tx_ids, v_sum
        from public.inventory_transactions it
        join public.partners p on p.id = it.partner_id
       where it.company_id = v_company_id
         and it.transaction_type = 'outbound'
         and p.business_registration_number = v_buyer_brn
         and it.transaction_date >= date_trunc('month', p_issue_date)::date
         and it.transaction_date < (date_trunc('month', p_issue_date) + interval '1 month')::date
         and not exists (
           select 1 from public.tax_invoice_matches m
            where m.inventory_transaction_id = it.id
         );

      if v_tx_ids is null or v_sum <> p_supply_amount then
        v_tx_ids := null;
      end if;
    end if;

    if v_tx_ids is not null then
      insert into public.tax_invoice_matches (company_id, tax_invoice_id, inventory_transaction_id)
      select v_company_id, v_invoice.id, tx
        from unnest(v_tx_ids) as tx;

      update public.tax_invoices
         set matched_at = now()
       where id = v_invoice.id
      returning * into v_invoice;

      perform app.write_audit_log(
        'tax_invoice.matched', 'tax_invoices', v_invoice.id::text, v_company_id,
        jsonb_build_object(
          'delivery_count', array_length(v_tx_ids, 1),
          'kind', case when array_length(v_tx_ids, 1) = 1 then 'single' else 'monthly_aggregate' end
        ),
        p_ip_address, p_user_agent
      );
    end if;

    return v_invoice;
  end if;

  -- ---------------------------------------------------------------------------
  -- 매입세금계산서 : 상대가 올린 매출계산서와 대조한다
  -- ---------------------------------------------------------------------------
  select * into v_counterpart
    from public.tax_invoices t
   where t.nts_approval_number = v_approval
     and t.role = 'supplier'
     and t.supplier_business_number = v_supplier_brn
     and t.buyer_business_number = v_buyer_brn
     and t.issue_date = p_issue_date
     and t.supply_amount = p_supply_amount
     and t.tax_amount = coalesce(p_tax_amount, 0)
     and t.matched_at is not null
   limit 1;

  if not found then
    return v_invoice;
  end if;

  -- 그 계산서가 덮는 납품 전체에 대해, 내가 확인 주체인 대기 건을 확정한다.
  -- confirming_company_id 조건이 있으므로 남의 확인을 대신 누를 수는 없다.
  with targets as (
    select m.inventory_transaction_id
      from public.tax_invoice_matches m
     where m.tax_invoice_id = v_counterpart.id
  ), resolved as (
    update public.delivery_confirmations dc
       set status = 'confirmed', confirmation_method = 'tax_invoice_match'
     where dc.inventory_transaction_id in (select inventory_transaction_id from targets)
       and dc.confirming_company_id = v_company_id
       and dc.status = 'pending'
    returning dc.id
  )
  select count(*)::integer into v_confirmed from resolved;

  if v_confirmed = 0 then
    return v_invoice;
  end if;

  update public.tax_invoices
     set matched_at = now()
   where id = v_invoice.id
  returning * into v_invoice;

  perform app.write_audit_log(
    'tax_invoice.cross_verified', 'tax_invoices', v_invoice.id::text,
    v_counterpart.company_id,
    jsonb_build_object(
      'nts_approval_number', v_approval,
      'confirmed_count', v_confirmed
    ),
    p_ip_address, p_user_agent
  );

  perform app.write_audit_log(
    'delivery.confirmed', 'delivery_confirmations', v_invoice.id::text,
    v_counterpart.company_id,
    jsonb_build_object('method', 'tax_invoice_match', 'count', v_confirmed),
    p_ip_address, p_user_agent
  );

  return v_invoice;
end;
$$;

-- 이제 연결은 tax_invoice_matches 가 유일한 근거다. 두 곳에 같은 사실을 두지 않는다.
alter table public.tax_invoices
  drop constraint tax_invoices_match_consistency,
  drop constraint tax_invoices_buyer_has_no_ledger_link,
  drop constraint tax_invoices_transaction_fk,
  drop column inventory_transaction_id;

create or replace function app.tax_invoices_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_own_brn text;
begin
  if tg_op = 'INSERT' then
    select c.business_registration_number into v_own_brn
      from public.companies c where c.id = new.company_id;

    if new.role = 'supplier' and new.supplier_business_number <> v_own_brn then
      raise exception 'tax_invoice_role_mismatch: 매출세금계산서의 공급자는 자사여야 합니다'
        using errcode = '42501';
    end if;

    if new.role = 'buyer' and new.buyer_business_number <> v_own_brn then
      raise exception 'tax_invoice_role_mismatch: 매입세금계산서의 공급받는자는 자사여야 합니다'
        using errcode = '42501';
    end if;

    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.matched_at is not null then
      raise exception 'tax_invoice_is_evidence: 대조가 끝난 세금계산서는 삭제할 수 없습니다'
        using errcode = '42501';
    end if;
    return old;
  end if;

  -- total_amount 는 생성 컬럼이라 BEFORE 트리거 시점에는 아직 계산되지 않는다.
  if (to_jsonb(new) - 'matched_at' - 'total_amount')
     <> (to_jsonb(old) - 'matched_at' - 'total_amount') then
    raise exception 'immutable_tax_invoice: 세금계산서 내용은 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  if old.matched_at is not null then
    raise exception 'tax_invoice_already_matched: 이미 대조된 세금계산서입니다'
      using errcode = '23514';
  end if;

  return new;
end;
$$;
