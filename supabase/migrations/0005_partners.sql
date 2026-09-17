-- =============================================================================
-- 0005. partners : 자사 기준 거래처(협업사) 목록
-- =============================================================================
-- verification_status 가 이 시스템과 일반 ERP 를 가르는 첫 지점이다.
--   unverified : 자사가 입력만 한 상태 (금융기관 심사 근거로 약함)
--   pending    : 상대 기업에 거래관계 확인을 요청한 상태
--   verified   : 상대 기업이 거래관계를 확인한 상태
-- 'verified' 로의 승격은 상대 기업만 할 수 있다(트리거로 강제).
-- =============================================================================

create table public.partners (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  partner_company_id uuid references public.companies (id) on delete set null,
  name text not null,
  business_registration_number text,
  representative_name text,
  industry text,
  address text,
  partner_type public.partner_type not null,
  contact_name text,
  contact_phone text,
  contact_email text,
  payment_method public.payment_method not null default 'cash',
  payment_term_days integer not null default 60,
  verification_status public.verification_status not null default 'unverified',
  verified_at timestamptz,
  created_at timestamptz not null default now(),

  constraint partners_name_not_blank check (length(btrim(name)) > 0),
  constraint partners_brn_format
    check (business_registration_number is null or business_registration_number ~ '^[0-9]{10}$'),
  constraint partners_contact_email_format
    check (contact_email is null or contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  constraint partners_payment_term_range check (payment_term_days between 0 and 365),
  constraint partners_not_self
    check (partner_company_id is null or partner_company_id <> company_id),
  -- 플랫폼에 연결되지 않은 상대는 확인 절차를 시작할 수 없다
  constraint partners_verification_requires_link
    check (verification_status = 'unverified' or partner_company_id is not null),
  constraint partners_verified_at_consistency
    check ((verification_status = 'verified') = (verified_at is not null)),
  -- 테넌트 내 사업자등록번호 중복 방지 (NULL 은 복수 허용)
  constraint partners_company_brn_key unique (company_id, business_registration_number),
  -- inventory_transactions 의 (company_id, partner_id) 복합 FK 대상 키
  constraint partners_company_id_id_key unique (company_id, id)
);

create index partners_company_type_idx on public.partners (company_id, partner_type);
create index partners_partner_company_idx on public.partners (partner_company_id);
create index partners_company_verification_idx on public.partners (company_id, verification_status);

comment on table public.partners is
  '자사 기준 거래처 목록. partner_company_id 가 있으면 플랫폼 가입 기업과 연결된다.';
comment on column public.partners.verification_status is
  '상대 기업의 거래관계 확인 상태. verified 승격은 상대 기업만 수행할 수 있다.';

-- 쓰기 범위 가드 ---------------------------------------------------------------
create or replace function app.partners_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_company uuid := app.current_company_id();
begin
  if tg_op = 'INSERT' then
    -- 신규 거래처는 항상 미확인 상태로 시작한다
    if new.verification_status <> 'unverified' then
      raise exception 'partner_must_start_unverified: 거래처는 unverified 로만 생성할 수 있습니다'
        using errcode = '23514';
    end if;
    new.verified_at := null;
    return new;
  end if;

  if new.id <> old.id or new.company_id <> old.company_id then
    raise exception 'immutable_partner_owner' using errcode = '42501';
  end if;

  if new.created_at <> old.created_at then
    raise exception 'immutable_created_at' using errcode = '42501';
  end if;

  if v_actor_company = old.company_id then
    -- 소유 테넌트: 자가 확인(self-verification) 금지
    if new.verification_status = 'verified' and old.verification_status <> 'verified' then
      raise exception 'verification_requires_counterparty: 거래관계 확인은 상대 기업만 수행할 수 있습니다'
        using errcode = '42501';
    end if;

  elsif v_actor_company = old.partner_company_id then
    -- 연결된 상대 기업: 검증 상태 외의 컬럼은 변경할 수 없다
    if new.partner_company_id is distinct from old.partner_company_id
       or new.name is distinct from old.name
       or new.business_registration_number is distinct from old.business_registration_number
       or new.representative_name is distinct from old.representative_name
       or new.industry is distinct from old.industry
       or new.address is distinct from old.address
       or new.partner_type is distinct from old.partner_type
       or new.contact_name is distinct from old.contact_name
       or new.contact_phone is distinct from old.contact_phone
       or new.contact_email is distinct from old.contact_email
       or new.payment_method is distinct from old.payment_method
       or new.payment_term_days is distinct from old.payment_term_days then
      raise exception 'counterparty_may_only_update_verification: 상대 기업은 확인 상태만 변경할 수 있습니다'
        using errcode = '42501';
    end if;

    -- 상대 기업은 pending 상태에서만 응답할 수 있다
    if old.verification_status <> 'pending' then
      raise exception 'verification_not_requested: 확인 요청이 없는 거래처입니다'
        using errcode = '23514';
    end if;

  else
    raise exception 'tenant_mismatch' using errcode = '42501';
  end if;

  if new.verification_status = 'verified' and old.verification_status <> 'verified' then
    new.verified_at := now();
  elsif new.verification_status <> 'verified' then
    new.verified_at := null;
  else
    new.verified_at := old.verified_at;
  end if;

  return new;
end;
$$;

create trigger partners_guard_write
  before insert or update on public.partners
  for each row execute function app.partners_guard();

-- RLS -------------------------------------------------------------------------
alter table public.partners enable row level security;

-- 소유 테넌트 + 연결된 상대 기업(자기 자신에 대한 거래처 레코드)만 열람
create policy partners_select_related
  on public.partners
  for select
  to authenticated
  using (
    company_id = (select app.current_company_id())
    or partner_company_id = (select app.current_company_id())
  );

create policy partners_insert_own
  on public.partners
  for insert
  to authenticated
  with check (company_id = (select app.current_company_id()));

create policy partners_update_owner
  on public.partners
  for update
  to authenticated
  using (company_id = (select app.current_company_id()))
  with check (company_id = (select app.current_company_id()));

-- 상대 기업의 확인 응답용. 변경 가능 범위는 partners_guard 트리거가 좁힌다.
create policy partners_update_counterparty
  on public.partners
  for update
  to authenticated
  using (partner_company_id = (select app.current_company_id()))
  with check (partner_company_id = (select app.current_company_id()));

create policy partners_delete_owner_admin
  on public.partners
  for delete
  to authenticated
  using (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
  );
