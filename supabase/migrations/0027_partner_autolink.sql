-- =============================================================================
-- 0027. 거래처 자동 연결 + 과거 납품 확인 요청
-- =============================================================================
-- 문제
--   미가입 거래처에 납품한 기록은 상대방 확인을 받을 수 없어 '자가 입력' 상태로 남는다.
--   그 거래처가 나중에 플랫폼에 가입해도, 이미 만들어진 partners 레코드는
--   partner_company_id 가 null 이라 연결되지 않는다. 결과적으로 과거 채권이
--   영구히 증빙 불가 상태가 된다.
--
-- 해결
--   1) 기업 등록 시, 같은 사업자등록번호를 가리키는 미연결 거래처를 자동으로 연결한다.
--      사업자등록번호는 법적 식별자이므로 이름 대조 없이 연결해도 안전하다.
--   2) 연결된 거래처에 대해, 확인 요청이 없는 과거 출고 기록에
--      확인 요청을 일괄 생성할 수 있게 한다.
--
-- 자동 연결은 verification_status 를 건드리지 않는다. 거래관계 확인은 여전히
-- 상대 기업이 직접 해야 한다.
-- =============================================================================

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

  -- 같은 사업자등록번호를 가리키던 미연결 거래처를 연결한다.
  -- (금융기관은 거래처로 연결하지 않는다 — 열람 요청 경로로만 관계를 맺는다)
  if p_company_type <> 'financial_institution' then
    update public.partners p
       set partner_company_id = v_company.id
     where p.business_registration_number = v_brn
       and p.partner_company_id is null
       and p.company_id <> v_company.id;
  end if;

  return v_company;
end;
$$;

revoke all on function public.bootstrap_company_and_owner(text, text, text, public.company_type, text, smallint, text, text) from public, anon;
grant execute on function public.bootstrap_company_and_owner(text, text, text, public.company_type, text, smallint, text, text) to authenticated;

-- 과거 납품에 대한 확인 요청 일괄 생성 -----------------------------------------
create or replace function public.request_delivery_confirmations(
  p_partner_id uuid,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_partner public.partners;
  v_created integer;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_partner
    from public.partners p
   where p.id = p_partner_id
     and p.company_id = v_company_id;

  if not found then
    raise exception 'partner_not_found: 거래처를 찾을 수 없습니다' using errcode = '42501';
  end if;

  if v_partner.partner_company_id is null then
    raise exception 'partner_not_on_platform: 플랫폼에 가입되지 않은 거래처입니다'
      using errcode = '23514';
  end if;

  with pending_targets as (
    select it.id
      from public.inventory_transactions it
     where it.company_id = v_company_id
       and it.partner_id = p_partner_id
       and it.transaction_type = 'outbound'
       and not exists (
         select 1 from public.delivery_confirmations dc
          where dc.inventory_transaction_id = it.id
       )
     order by it.transaction_date desc
     limit 500
  ), inserted as (
    insert into public.delivery_confirmations (
      inventory_transaction_id, confirming_company_id, status, confirmation_method
    )
    select t.id, v_partner.partner_company_id, 'pending', 'in_platform'
      from pending_targets t
    returning 1
  )
  select count(*)::integer into v_created from inserted;

  if v_created > 0 then
    perform app.write_audit_log(
      'delivery.confirmation_requested',
      'partners',
      p_partner_id::text,
      v_partner.partner_company_id,
      jsonb_build_object('kind', 'backfill', 'created_count', v_created),
      p_ip_address,
      p_user_agent
    );
  end if;

  return v_created;
end;
$$;

revoke all on function public.request_delivery_confirmations(uuid, inet, text) from public, anon;
grant execute on function public.request_delivery_confirmations(uuid, inet, text) to authenticated;
