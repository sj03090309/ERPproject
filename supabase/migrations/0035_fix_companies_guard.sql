-- =============================================================================
-- 0035. 0034 보정 (companies_guard · bootstrap 오류 메시지 순서)
-- =============================================================================
-- 0034 를 처음 적용했을 때, 가드를 0002 판을 기준으로 다시 작성하는 바람에
-- 0023 이 추가한 두 가지가 사라졌다.
--   - encryption_salt 불변 검사
--   - public_key_jwk 변경 시 public_key_registered_at 자동 기록
--     (이것이 빠지면 companies_public_key_timestamp 제약이 깨져 공개키 등록이 실패한다)
--
-- 또 bootstrap_company_and_owner 는 검증 토큰이 아예 없는 경우에도 '만료되었습니다'
-- 라고 답했다. 사용자가 해야 할 일이 다르므로(다시 시도 vs 정상 경로로 가입) 구분한다.
--
-- 0034 파일은 올바른 정의로 고쳐 두었으므로 새로 만드는 DB 는 이 파일이 없어도 맞다.
-- 이 파일은 이미 0034 를 적용한 DB 를 같은 상태로 맞추기 위한 것이며,
-- 전부 create or replace 이므로 두 번 적용해도 결과가 같다.
-- =============================================================================

create or replace function app.companies_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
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

  -- salt 를 바꾸면 기존 암호화 블롭을 열 수 없게 된다 (0023)
  if old.encryption_salt is not null
     and new.encryption_salt is distinct from old.encryption_salt then
    raise exception 'immutable_encryption_salt: 암호화 salt 는 변경할 수 없습니다. 기존 증빙을 복호화할 수 없게 됩니다'
      using errcode = '42501';
  end if;

  if new.public_key_jwk is distinct from old.public_key_jwk then
    new.public_key_registered_at := case when new.public_key_jwk is null then null else now() end;
  end if;

  -- 검증 결과는 한 번 남으면 고칠 수 없다. 지우거나 바꿀 수 있으면
  -- "검증된 기업"이라는 표시 자체가 근거를 잃는다.
  if old.business_verified_at is not null
     and new.business_verified_at is distinct from old.business_verified_at then
    raise exception 'immutable_business_verification: 사업자 진위확인 기록은 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  if old.business_start_date is not null
     and new.business_start_date is distinct from old.business_start_date then
    raise exception 'immutable_business_start_date: 개업일자는 변경할 수 없습니다'
      using errcode = '42501';
  end if;

  return new;
end;
$fn$;

create or replace function public.bootstrap_company_and_owner(
  p_business_registration_number text,
  p_name text,
  p_representative_name text,
  p_company_type public.company_type,
  p_user_name text,
  p_business_start_date date,
  p_verification_token text,
  p_verification_expires_at timestamptz,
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

  if p_business_start_date is null
     or p_business_start_date < date '1948-01-01'
     or p_business_start_date > current_date then
    raise exception 'invalid_business_start_date: 개업일자가 올바르지 않습니다'
      using errcode = '22023';
  end if;

  -- 토큰이 아예 없는 경우와 만료된 경우는 사용자가 해야 할 일이 다르므로 구분한다.
  if p_verification_token is null or p_verification_expires_at is null then
    raise exception 'business_verification_required: 국세청 사업자등록 진위확인을 통과해야 등록할 수 있습니다'
      using errcode = '42501';
  end if;

  if p_verification_expires_at <= now() then
    raise exception 'business_verification_expired: 진위확인 결과가 만료되었습니다. 다시 시도해 주세요'
      using errcode = '42501';
  end if;

  if p_verification_expires_at > now() + interval '1 hour' then
    raise exception 'business_verification_required: 진위확인 결과가 올바르지 않습니다'
      using errcode = '42501';
  end if;

  if not app.business_verification_token_matches(
       v_brn, p_business_start_date, p_representative_name,
       auth.uid(), p_verification_expires_at, p_verification_token
     ) then
    raise exception 'business_verification_required: 국세청 사업자등록 진위확인을 통과해야 등록할 수 있습니다'
      using errcode = '42501';
  end if;

  if exists (select 1 from public.companies c where c.business_registration_number = v_brn) then
    raise exception 'company_already_registered: 이미 등록된 사업자등록번호입니다'
      using errcode = '23505';
  end if;

  select au.email into v_email from auth.users au where au.id = auth.uid();

  insert into public.companies (
    business_registration_number, name, representative_name, company_type, tier,
    industry, address, business_start_date, business_verified_at
  )
  values (
    v_brn, btrim(p_name), btrim(p_representative_name), p_company_type,
    case when p_company_type = 'financial_institution' then null else p_tier end,
    p_industry, p_address, p_business_start_date, now()
  )
  returning * into v_company;

  insert into public.users (id, company_id, name, email, role)
  values (auth.uid(), v_company.id, btrim(p_user_name), v_email, 'admin');

  -- 같은 사업자등록번호를 가리키던 미연결 거래처를 연결한다(0027).
  -- 금융기관은 거래처로 연결하지 않는다 — 열람 요청 경로로만 관계를 맺는다.
  if p_company_type <> 'financial_institution' then
    update public.partners p
       set partner_company_id = v_company.id
     where p.business_registration_number = v_brn
       and p.partner_company_id is null
       and p.company_id <> v_company.id;
  end if;

  perform app.write_audit_log(
    'company.business_verified', 'companies', v_company.id::text, v_company.id,
    jsonb_build_object(
      'source', 'nts_validate',
      'business_start_date', to_char(p_business_start_date, 'YYYY-MM-DD')
    )
  );

  perform app.write_audit_log(
    'company.registered', 'companies', v_company.id::text, v_company.id,
    jsonb_build_object('company_type', p_company_type::text, 'tier', v_company.tier)
  );

  return v_company;
end;
$$;
