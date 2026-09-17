-- =============================================================================
-- 0002. companies : 플랫폼 참여 주체 (협력사 / 구매기업 / 금융기관)
-- =============================================================================

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  business_registration_number text not null unique,
  name text not null,
  representative_name text not null,
  company_type public.company_type not null,
  tier smallint,
  industry text,
  address text,
  created_at timestamptz not null default now(),

  constraint companies_brn_format
    check (business_registration_number ~ '^[0-9]{10}$'),
  constraint companies_name_not_blank
    check (length(btrim(name)) > 0),
  constraint companies_representative_not_blank
    check (length(btrim(representative_name)) > 0),
  constraint companies_tier_range
    check (tier is null or tier between 1 and 5),
  -- 금융기관은 공급망 차수를 갖지 않는다
  constraint companies_tier_scope
    check (company_type <> 'financial_institution' or tier is null)
);

create index companies_company_type_idx on public.companies (company_type);

comment on table public.companies is
  '플랫폼 참여 주체. company_type 으로 협력사/구매기업/금융기관의 권한 경계를 구분한다.';
comment on column public.companies.tier is
  '공급망 차수(1·2·3차). 금융기관은 null.';

-- 변경 불가 필드 가드 --------------------------------------------------------
-- company_type 을 사후에 'financial_institution' 으로 바꾸면 열람 요청 권한을
-- 스스로 획득하는 권한 상승이 되므로 원천 차단한다.
create or replace function app.companies_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.id <> old.id then
    raise exception 'immutable_company_id' using errcode = '42501';
  end if;

  if new.business_registration_number <> old.business_registration_number then
    raise exception 'immutable_business_registration_number: 사업자등록번호는 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  if new.company_type <> old.company_type then
    raise exception 'immutable_company_type: 기업 유형 변경은 권한 상승에 해당하여 허용되지 않습니다'
      using errcode = '42501';
  end if;

  if new.created_at <> old.created_at then
    raise exception 'immutable_created_at' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger companies_guard_update
  before update on public.companies
  for each row execute function app.companies_guard();

-- RLS -------------------------------------------------------------------------
alter table public.companies enable row level security;

-- 열람 범위: 내 기업 + 거래처로 연결된 기업 + 나에게 납품 확인을 요청한 기업.
-- (금융기관의 열람은 Part 2 에서 access_requests 승인 조건으로 별도 추가한다.)
create policy companies_select_visible
  on public.companies
  for select
  to authenticated
  using (
    id = (select app.current_company_id())
    or app.is_linked_partner_company(id)
    or app.is_delivery_counterparty_company(id)
  );

-- INSERT 정책은 두지 않는다. 기업 생성은 0003 의 bootstrap RPC(SECURITY DEFINER)만 가능.
create policy companies_update_own_admin
  on public.companies
  for update
  to authenticated
  using (
    id = (select app.current_company_id())
    and (select app.is_admin())
  )
  with check (id = (select app.current_company_id()));

-- DELETE 정책 없음: 거래 증빙의 기준 주체이므로 삭제를 허용하지 않는다.
