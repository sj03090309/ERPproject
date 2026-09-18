-- =============================================================================
-- 0039. 세금계산서 대조 — 국세청 승인번호를 양쪽에서 맞춰 납품 확인을 성립시킨다
-- =============================================================================
-- 문제
--   납품 확인은 구매기업이 화면에 들어와 버튼을 눌러야 성립한다. 현실에서는 그 한 번이
--   잘 일어나지 않는다. 그래서 멀쩡한 채권이 '확인 대기'로 남고 심사에 쓰지 못한다.
--
-- 착안
--   두 회사는 이미 같은 일을 하고 있다 — 전자세금계산서다.
--   공급자는 매출세금계산서를, 구매기업은 매입세금계산서를 각자 회계 처리한다.
--   그 둘은 국세청이 부여한 같은 승인번호를 가진다.
--
--   양쪽이 독립적으로 올린 값(승인번호·작성일자·공급가액·세액·양쪽 사업자등록번호)이
--   전부 일치하면, 그것은 구매기업이 "이 거래가 있었다"고 인정한 것과 같다.
--   버튼을 누르지 않아도 회계 처리만으로 증빙이 성립한다.
--
-- 왜 위조할 수 없는가
--   1) 공급자는 매입(buyer) 레코드를 만들 수 없다. 가드가 buyer 레코드의
--      공급받는자 사업자등록번호 = 자기 기업 번호를 요구한다.
--   2) 그러면 공급자가 구매기업 번호로 가짜 계정을 만들면? 0034 의 국세청 진위확인이 막는다.
--      이 기능의 무결성은 사업자등록번호 소유 검증 위에 서 있다.
--   3) 확인이 성립하면 채권을 인정하는 쪽은 구매기업 자신이다. 허위 확인의 동기가 없다.
--
-- 이 마이그레이션이 하지 않는 것
--   국세청 원본과의 대조는 하지 않는다. 국세청은 전자세금계산서 조회를 공공데이터포털로
--   개방하지 않으며, 민간 중개 서비스(팝빌·CODEF 등) 연동이 필요하다.
--   대신 여기서는 (a) 승인번호의 내부 정합성과 (b) 양쪽 제출값의 일치를 근거로 삼는다.
--   증빙 강도는 '상대방 확인' 과 같은 등급으로 두되, 확인 근거(confirmation_method)를
--   구분해 기록하므로 금융기관이 어느 경로로 확인되었는지 알 수 있다.
-- =============================================================================

-- 테넌트 교차 참조를 막기 위한 대상 키 (다른 테이블들과 같은 방식)
alter table public.inventory_transactions
  add constraint inventory_transactions_company_id_id_key unique (company_id, id);

create type public.tax_invoice_role as enum (
  'supplier',  -- 매출세금계산서 (내가 발행)
  'buyer'      -- 매입세금계산서 (내가 수취)
);

create table public.tax_invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  role public.tax_invoice_role not null,

  -- 국세청 승인번호: 24자리 = 작성연월일(8) + 시스템사업자 표준인증번호(8) + 발급일련번호(8)
  -- (전자세금계산서 표준 인증 고시)
  nts_approval_number text not null,
  issue_date date not null,
  supplier_business_number text not null,
  buyer_business_number text not null,
  supply_amount numeric(18, 4) not null,
  tax_amount numeric(18, 4) not null default 0,
  total_amount numeric(18, 4) generated always as (supply_amount + tax_amount) stored,

  -- 공급자 레코드만 자사 원장과 연결된다. 구매기업 레코드는 상대 테넌트의 원장을
  -- 가리킬 수 없으므로(테넌트 교차 금지) matched_at 만 기록한다.
  inventory_transaction_id uuid,
  matched_at timestamptz,

  registered_by uuid,
  created_at timestamptz not null default now(),

  constraint tax_invoices_approval_format
    check (nts_approval_number ~ '^[0-9]{24}$'),
  -- 승인번호 앞 8자리는 작성연월일이다. 둘이 다르면 옮겨 적다 틀린 것이다.
  constraint tax_invoices_approval_date_consistent
    check (left(nts_approval_number, 8) = to_char(issue_date, 'YYYYMMDD')),
  constraint tax_invoices_brn_format
    check (
      supplier_business_number ~ '^[0-9]{10}$'
      and buyer_business_number ~ '^[0-9]{10}$'
    ),
  constraint tax_invoices_not_self
    check (supplier_business_number <> buyer_business_number),
  constraint tax_invoices_amounts
    check (supply_amount > 0 and tax_amount >= 0),
  constraint tax_invoices_match_consistency
    check ((inventory_transaction_id is null) or (matched_at is not null)),
  -- 매입 레코드는 자사 원장을 가리키지 않는다
  constraint tax_invoices_buyer_has_no_ledger_link
    check (role <> 'buyer' or inventory_transaction_id is null),
  -- 같은 테넌트가 같은 계산서를 두 번 올릴 수 없다.
  -- (공급자와 구매기업은 같은 번호를 각자 올려야 하므로 전역 유일이 아니다)
  constraint tax_invoices_unique_per_tenant
    unique (company_id, nts_approval_number),
  constraint tax_invoices_transaction_fk
    foreign key (company_id, inventory_transaction_id)
    references public.inventory_transactions (company_id, id) on delete restrict
);

-- registered_by 에는 FK 를 걸지 않는다. 복합 FK 의 참조 동작은 company_id 까지 건드려
-- 계정 삭제를 막는다(0036 과 같은 문제). 이 값은 '그때 누가 등록했는지'를 적는
-- 역사 기록이고, 등록 경로가 RPC 하나뿐이라 auth.uid() 외의 값이 들어올 수 없다.

create index tax_invoices_company_idx on public.tax_invoices (company_id, issue_date desc);
create index tax_invoices_approval_idx on public.tax_invoices (nts_approval_number);
create index tax_invoices_unmatched_idx
  on public.tax_invoices (company_id, role) where matched_at is null;

comment on table public.tax_invoices is
  '전자세금계산서. 양쪽이 올린 같은 승인번호가 일치하면 납품 확인이 성립한다.';

-- 가드 -------------------------------------------------------------------------
create or replace function app.tax_invoices_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_own_brn text;
begin
  if tg_op = 'INSERT' then
    select c.business_registration_number into v_own_brn
      from public.companies c where c.id = new.company_id;

    -- 역할과 사업자등록번호가 어긋나면 남의 자리에서 발행·수취한 것이 된다.
    -- 이 검사가 "공급자가 구매기업 행세를 하며 스스로 확인하는" 경로를 막는다.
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
    -- 확인의 근거가 된 계산서는 지울 수 없다
    if old.matched_at is not null then
      raise exception 'tax_invoice_is_evidence: 대조가 끝난 세금계산서는 삭제할 수 없습니다'
        using errcode = '42501';
    end if;
    return old;
  end if;

  -- UPDATE : 대조 결과 외에는 아무것도 바꿀 수 없다.
  -- total_amount 는 생성 컬럼이라 BEFORE 트리거 시점에는 아직 계산되지 않는다
  -- (new 쪽이 null 로 보인다). 비교에서 빼지 않으면 정상 갱신까지 막힌다.
  if (to_jsonb(new) - 'inventory_transaction_id' - 'matched_at' - 'total_amount')
     <> (to_jsonb(old) - 'inventory_transaction_id' - 'matched_at' - 'total_amount') then
    raise exception 'immutable_tax_invoice: 세금계산서 내용은 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  if old.matched_at is not null then
    raise exception 'tax_invoice_already_matched: 이미 대조된 세금계산서입니다'
      using errcode = '23514';
  end if;

  return new;
end;
$fn$;

create trigger tax_invoices_guard_write
  before insert or update or delete on public.tax_invoices
  for each row execute function app.tax_invoices_guard();

-- RLS ---------------------------------------------------------------------------
alter table public.tax_invoices enable row level security;

create policy tax_invoices_select_own
  on public.tax_invoices for select to authenticated
  using (company_id = (select app.current_company_id()));

-- INSERT/UPDATE 정책은 두지 않는다. 등록은 register_tax_invoice RPC 만 할 수 있다
-- (상대 테넌트의 계산서를 대조해야 하므로 SECURITY DEFINER 가 필요하다).
create policy tax_invoices_delete_own_unmatched
  on public.tax_invoices for delete to authenticated
  using (
    company_id = (select app.current_company_id())
    and matched_at is null
  );

revoke all on public.tax_invoices from anon;
grant select, delete on public.tax_invoices to authenticated;

-- 등록 + 대조 RPC ---------------------------------------------------------------
-- 원장 매칭 허용 오차. 세금계산서 작성일자와 실제 납품일은 보통 며칠 어긋난다.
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
as $fn$
declare
  v_company_id uuid := app.current_company_id();
  v_invoice public.tax_invoices;
  v_approval text := regexp_replace(coalesce(p_nts_approval_number, ''), '[^0-9]', '', 'g');
  v_supplier_brn text := regexp_replace(coalesce(p_supplier_business_number, ''), '[^0-9]', '', 'g');
  v_buyer_brn text := regexp_replace(coalesce(p_buyer_business_number, ''), '[^0-9]', '', 'g');
  v_match_count integer;
  v_tx_id uuid;
  v_counterpart public.tax_invoices;
  v_confirmation public.delivery_confirmations;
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
  -- 매출세금계산서: 자사 원장에서 대응하는 출고를 찾는다
  -- ---------------------------------------------------------------------------
  if p_role = 'supplier' then
    -- min(uuid) 는 없다. 후보가 하나일 때만 쓰므로 배열에서 첫 항목을 꺼낸다.
    select count(*), (array_agg(it.id))[1] into v_match_count, v_tx_id
      from public.inventory_transactions it
      join public.partners p on p.id = it.partner_id
     where it.company_id = v_company_id
       and it.transaction_type = 'outbound'
       and p.business_registration_number = v_buyer_brn
       and it.transaction_date between p_issue_date - 15 and p_issue_date + 15
       and it.amount = p_supply_amount
       and not exists (
         select 1 from public.tax_invoices t
          where t.inventory_transaction_id = it.id
       );

    -- 후보가 정확히 하나일 때만 연결한다. 둘 이상이면 사람이 골라야 한다.
    if v_match_count = 1 then
      update public.tax_invoices
         set inventory_transaction_id = v_tx_id, matched_at = now()
       where id = v_invoice.id
      returning * into v_invoice;

      perform app.write_audit_log(
        'tax_invoice.matched', 'inventory_transactions', v_tx_id::text, v_company_id,
        jsonb_build_object('tax_invoice_id', v_invoice.id), p_ip_address, p_user_agent
      );
    end if;

    return v_invoice;
  end if;

  -- ---------------------------------------------------------------------------
  -- 매입세금계산서: 상대가 올린 매출계산서와 대조한다
  -- 승인번호·작성일자·공급가액·세액·양쪽 사업자등록번호가 전부 같아야 한다.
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
     and t.inventory_transaction_id is not null
   limit 1;

  if not found then
    return v_invoice;
  end if;

  -- 그 납품에 대해 내가 확인 주체인 대기 건을 확정한다.
  -- confirming_company_id 조건이 있으므로 남의 확인을 대신 눌러 줄 수 없다.
  update public.delivery_confirmations dc
     set status = 'confirmed', confirmation_method = 'tax_invoice_match'
   where dc.inventory_transaction_id = v_counterpart.inventory_transaction_id
     and dc.confirming_company_id = v_company_id
     and dc.status = 'pending'
  returning * into v_confirmation;

  if not found then
    return v_invoice;
  end if;

  update public.tax_invoices
     set matched_at = now()
   where id = v_invoice.id
  returning * into v_invoice;

  perform app.write_audit_log(
    'tax_invoice.cross_verified', 'delivery_confirmations', v_confirmation.id::text,
    v_counterpart.company_id,
    jsonb_build_object(
      'nts_approval_number', v_approval,
      'inventory_transaction_id', v_counterpart.inventory_transaction_id
    ),
    p_ip_address, p_user_agent
  );

  perform app.write_audit_log(
    'delivery.confirmed', 'delivery_confirmations', v_confirmation.id::text,
    v_counterpart.company_id,
    jsonb_build_object('method', 'tax_invoice_match'),
    p_ip_address, p_user_agent
  );

  return v_invoice;
end;
$fn$;

revoke all on function public.register_tax_invoice(
  public.tax_invoice_role, text, date, text, text, numeric, numeric, inet, text
) from public, anon;
grant execute on function public.register_tax_invoice(
  public.tax_invoice_role, text, date, text, text, numeric, numeric, inet, text
) to authenticated;

-- 채권 요약에 세금계산서 근거 반영 ----------------------------------------------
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

  -- create or replace view 는 컬럼 순서를 바꿀 수 없으므로 새 컬럼은 뒤에 붙인다.

  -- 확인 근거별 내역. 금융기관이 어느 경로로 확인되었는지 구분할 수 있어야 한다.
  count(*) filter (
    where dc.status = 'confirmed' and dc.confirmation_method = 'tax_invoice_match'
  ) as tax_invoice_confirmed_count,
  coalesce(sum(it.amount) filter (
    where dc.status = 'confirmed' and dc.confirmation_method = 'tax_invoice_match'
  ), 0) as tax_invoice_confirmed_amount,

  -- 아직 확인되지 않았지만 매출세금계산서가 붙어 있는 납품.
  -- 상대방 확인만큼 강하지는 않지만, 자가 입력보다는 근거가 있다.
  count(*) filter (where ti.id is not null and dc.status is distinct from 'confirmed')
    as tax_invoiced_only_count,
  coalesce(sum(it.amount) filter (
    where ti.id is not null and dc.status is distinct from 'confirmed'
  ), 0) as tax_invoiced_only_amount
from public.inventory_transactions it
left join public.delivery_confirmations dc on dc.inventory_transaction_id = it.id
left join public.tax_invoices ti on ti.inventory_transaction_id = it.id
where it.transaction_type = 'outbound'
group by it.company_id;

comment on view public.receivable_summary is
  '출고(납품) 기준 매출채권 요약. 확인 여부와 확인 근거로 증빙 강도를 구분한다.';

revoke all on public.receivable_summary from anon;
grant select on public.receivable_summary to authenticated;
