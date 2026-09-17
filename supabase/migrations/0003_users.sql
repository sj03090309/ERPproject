-- =============================================================================
-- 0003. users : auth.users 와 테넌트(companies) 를 연결하는 프로필
-- =============================================================================

create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete restrict,
  name text not null,
  email text not null,
  role public.user_role not null default 'staff',
  created_at timestamptz not null default now(),

  constraint users_name_not_blank check (length(btrim(name)) > 0),
  constraint users_email_format check (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  -- 다른 테이블에서 (company_id, user_id) 복합 FK 로 테넌트 교차를 막기 위한 대상 키
  constraint users_company_id_id_key unique (company_id, id)
);

create index users_company_id_idx on public.users (company_id);

comment on table public.users is
  'auth.users 1:1 프로필. company_id 가 이 사용자의 테넌트를 결정한다.';

-- 테넌트/식별자 변경 가드 -----------------------------------------------------
create or replace function app.users_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.id <> old.id then
    raise exception 'immutable_user_id' using errcode = '42501';
  end if;

  if new.company_id <> old.company_id then
    raise exception 'immutable_user_tenant: 사용자의 소속 기업은 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  -- 본인이 스스로 admin 으로 승격하는 것을 차단 (다른 admin 이 변경해야 한다)
  if new.role <> old.role and new.id = auth.uid() then
    raise exception 'self_role_escalation_not_allowed: 본인 권한은 스스로 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger users_guard_update
  before update on public.users
  for each row execute function app.users_guard();

-- RLS -------------------------------------------------------------------------
alter table public.users enable row level security;

create policy users_select_same_company
  on public.users
  for select
  to authenticated
  using (company_id = (select app.current_company_id()));

create policy users_insert_admin
  on public.users
  for insert
  to authenticated
  with check (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
  );

create policy users_update_admin
  on public.users
  for update
  to authenticated
  using (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
  )
  with check (company_id = (select app.current_company_id()));

create policy users_delete_admin
  on public.users
  for delete
  to authenticated
  using (
    company_id = (select app.current_company_id())
    and (select app.is_admin())
    and id <> auth.uid()
  );

-- 최초 온보딩 RPC -------------------------------------------------------------
-- companies 에 INSERT 정책이 없으므로, 기업 생성 + 최초 admin 연결은 이 함수만 가능하다.
-- (기존 기업에 직원을 추가하는 초대 흐름은 별도 구현 대상)
create or replace function public.bootstrap_company_and_owner(
  p_business_registration_number text,
  p_name text,
  p_representative_name text,
  p_company_type public.company_type,
  p_user_name text,
  p_tier smallint default null,
  p_industry text default null,
  p_address text default null
)
returns public.companies
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_company public.companies;
  v_email text;
  v_brn text := regexp_replace(coalesce(p_business_registration_number, ''), '[^0-9]', '', 'g');
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if exists (select 1 from public.users u where u.id = auth.uid()) then
    raise exception 'user_already_provisioned: 이미 소속 기업이 있는 사용자입니다'
      using errcode = '23505';
  end if;

  if v_brn !~ '^[0-9]{10}$' then
    raise exception 'invalid_business_registration_number' using errcode = '22023';
  end if;

  if exists (select 1 from public.companies c where c.business_registration_number = v_brn) then
    raise exception 'company_already_registered: 이미 등록된 사업자등록번호입니다'
      using errcode = '23505';
  end if;

  select au.email into v_email from auth.users au where au.id = auth.uid();

  insert into public.companies (
    business_registration_number, name, representative_name, company_type, tier, industry, address
  )
  values (
    v_brn, btrim(p_name), btrim(p_representative_name), p_company_type,
    case when p_company_type = 'financial_institution' then null else p_tier end,
    p_industry, p_address
  )
  returning * into v_company;

  insert into public.users (id, company_id, name, email, role)
  values (auth.uid(), v_company.id, btrim(p_user_name), v_email, 'admin');

  return v_company;
end;
$$;

revoke all on function public.bootstrap_company_and_owner(text, text, text, public.company_type, text, smallint, text, text) from public;
grant execute on function public.bootstrap_company_and_owner(text, text, text, public.company_type, text, smallint, text, text) to authenticated;
