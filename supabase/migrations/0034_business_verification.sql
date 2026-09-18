-- =============================================================================
-- 0034. 사업자등록번호 소유 검증 (국세청 진위확인 연동)
-- =============================================================================
-- 문제
--   지금까지는 가입자가 입력한 사업자등록번호를 체크디짓만 보고 그대로 믿었다.
--   매출채권 증빙 플랫폼에서 "거래 상대방이 누구인가"가 틀리면 그 아래 모든
--   확인·봉인·전달은 의미가 없다. 남의 사업자등록번호로 기업을 만들 수 있으면
--   확인 요청을 받는 쪽도, 금융기관도 속는다.
--
-- 왜 서버 액션(Next.js)에서만 검사하면 안 되는가
--   bootstrap_company_and_owner 는 authenticated 에게 EXECUTE 가 열려 있다.
--   즉 로그인한 사용자는 PostgREST 로 이 RPC 를 직접 호출해 애플리케이션 코드를
--   통째로 건너뛸 수 있다. 검증을 애플리케이션에만 두면 우회 가능한 장식이 된다.
--
-- 해결 — 서명된 검증 토큰
--   1) 서버(Next.js)가 국세청 진위확인 API 를 호출한다.
--   2) 일치(valid=01)한 경우에만, 서버만 아는 키로 HMAC-SHA256 서명을 만든다.
--      서명 대상: 사업자등록번호 · 개업일자 · 대표자명 · 호출자 user_id · 만료시각
--   3) DB 가 같은 키로 다시 계산해 비교한다. 토큰이 없거나 틀리면 기업 등록을 거부한다.
--   서명 키는 Supabase Vault 에 있고 anon/authenticated 는 vault 에 접근할 수 없으므로
--   클라이언트는 토큰을 위조할 수 없다. 즉 검증의 강제 지점이 DB 안에 있다.
--
--   토큰은 호출자 user_id 에 묶이므로 남의 토큰을 주워 쓸 수 없고,
--   만료시각이 서명에 포함되므로 만료를 늘려 재사용할 수도 없다.
--
-- 이 API 로 증명되는 것 / 되지 않는 것
--   국세청 진위확인은 "사업자등록번호 + 개업일자 + 대표자명" 조합이 국세청 등록
--   정보와 일치함을 확인한다. 그 기업의 직원임을 증명하지는 않는다.
--   완전한 소유 증명에는 사업자등록증 사본 검토나 공동인증서가 추가로 필요하다.
--   이 마이그레이션은 "아무 번호나 적어서 가입"을 막는 첫 번째 관문이다.
-- =============================================================================

-- 1) 시도 결과 구분 -----------------------------------------------------------
create type public.business_verification_outcome as enum (
  'matched',      -- 국세청 등록 정보와 일치 (valid=01)
  'mismatched',   -- 일치하지 않음 (valid=02)
  'api_error'     -- 국세청/포털 응답 실패 · 한도 초과 · 타임아웃
);

-- 2) companies 에 검증 흔적 ---------------------------------------------------
alter table public.companies
  add column business_start_date date,
  add column business_verified_at timestamptz;

comment on column public.companies.business_start_date is
  '개업일자. 국세청 진위확인의 필수 입력값이며, 검증 토큰의 서명 대상이다.';
comment on column public.companies.business_verified_at is
  '국세청 사업자등록정보 진위확인을 통과한 시각. 한 번 기록되면 변경할 수 없다.';

-- 3) 불변 가드 확장 -----------------------------------------------------------
-- 주의: 이 함수는 0002 에서 만들어 0023 에서 확장되었다. create or replace 는 전체를
-- 덮어쓰므로, 앞선 마이그레이션이 넣은 검사(salt 불변 · 공개키 등록시각 기록)를
-- 반드시 함께 들고 와야 한다. 빠뜨리면 조용히 되살아나는 종류의 회귀가 된다.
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
$$;

-- 4) 진위확인 시도 기록 -------------------------------------------------------
-- 같은 사업자등록번호에 반복 실패가 쌓이는 것은 사칭 시도의 신호다.
-- 그 번호의 실제 소유 기업이 자기 화면에서 확인할 수 있어야 한다.
create table public.business_verification_attempts (
  id bigint generated always as identity primary key,
  attempted_by uuid not null references auth.users (id) on delete cascade,
  business_registration_number text not null,
  outcome public.business_verification_outcome not null,
  -- 국세청이 돌려준 짧은 사유만 남긴다. 상호·주소 등 조회 결과 본문은 저장하지 않는다.
  detail text,
  attempted_at timestamptz not null default now(),

  constraint bva_brn_format check (business_registration_number ~ '^[0-9]{10}$'),
  constraint bva_detail_length check (detail is null or length(detail) <= 200)
);

create index bva_attempted_by_idx
  on public.business_verification_attempts (attempted_by, attempted_at desc);
create index bva_brn_idx
  on public.business_verification_attempts (business_registration_number, attempted_at desc);

comment on table public.business_verification_attempts is
  'Append-only 진위확인 시도 기록. 기록은 record_business_verification_attempt 로만 남는다.';

create or replace function app.prevent_verification_attempt_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'verification_attempts_is_append_only: % 연산은 허용되지 않습니다', tg_op
    using errcode = '42501';
end;
$$;

create trigger bva_no_update
  before update on public.business_verification_attempts
  for each statement execute function app.prevent_verification_attempt_mutation();

create trigger bva_no_delete
  before delete on public.business_verification_attempts
  for each statement execute function app.prevent_verification_attempt_mutation();

create trigger bva_no_truncate
  before truncate on public.business_verification_attempts
  for each statement execute function app.prevent_verification_attempt_mutation();

alter table public.business_verification_attempts enable row level security;

-- 내 시도 + 내 기업 번호를 대상으로 한 시도. INSERT 정책은 두지 않는다
-- (기록은 SECURITY DEFINER 함수만 남긴다).
create policy bva_select_related
  on public.business_verification_attempts
  for select
  to authenticated
  using (
    attempted_by = auth.uid()
    or exists (
      select 1
        from public.companies c
       where c.id = (select app.current_company_id())
         and c.business_registration_number
             = business_verification_attempts.business_registration_number
    )
  );

revoke all on public.business_verification_attempts from anon;
revoke insert, update, delete, truncate on public.business_verification_attempts
  from authenticated, service_role;
grant select on public.business_verification_attempts to authenticated;

-- 5) 서명 키 (Supabase Vault) -------------------------------------------------
-- 키 값 자체는 마이그레이션에 담지 않는다. 배포 시 다음으로 등록한다.
--   select vault.create_secret('<64자 이상 난수>', 'business_verification_hmac_key',
--                              '사업자 진위확인 토큰 서명 키');
-- Next.js 서버의 BUSINESS_VERIFICATION_SECRET 과 같은 값이어야 한다.
-- 키가 없으면 기업 등록이 전부 실패한다(fail-closed). 이것이 의도한 동작이다.
create or replace function app.business_verification_secret()
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_secret text;
begin
  select s.decrypted_secret into v_secret
    from vault.decrypted_secrets s
   where s.name = 'business_verification_hmac_key'
   limit 1;

  if v_secret is null or length(v_secret) < 32 then
    raise exception 'verification_secret_missing: 진위확인 서명 키가 설정되지 않았습니다'
      using errcode = '42501';
  end if;

  return v_secret;
end;
$$;

-- 6) 토큰 계산 ----------------------------------------------------------------
-- 정규화 규칙(숫자만 남긴 사업자등록번호 · YYYYMMDD · 앞뒤 공백 제거 · epoch 초)을
-- 한 곳에만 둔다. Next.js 쪽 lib/nts.ts 가 같은 문자열을 만든다.
create or replace function app.business_verification_token(
  p_business_registration_number text,
  p_business_start_date date,
  p_representative_name text,
  p_user_id uuid,
  p_expires_at timestamptz
)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_canonical text;
begin
  v_canonical := concat_ws(
    '|',
    'nts.v1',
    regexp_replace(coalesce(p_business_registration_number, ''), '[^0-9]', '', 'g'),
    to_char(p_business_start_date, 'YYYYMMDD'),
    btrim(coalesce(p_representative_name, '')),
    p_user_id::text,
    trunc(extract(epoch from p_expires_at))::bigint::text
  );

  return encode(
    extensions.hmac(v_canonical, app.business_verification_secret(), 'sha256'),
    'hex'
  );
end;
$$;

create or replace function app.business_verification_token_matches(
  p_business_registration_number text,
  p_business_start_date date,
  p_representative_name text,
  p_user_id uuid,
  p_expires_at timestamptz,
  p_token text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_expected text;
  v_nonce text;
begin
  if p_token is null or p_business_start_date is null or p_expires_at is null then
    return false;
  end if;

  v_expected := app.business_verification_token(
    p_business_registration_number, p_business_start_date,
    p_representative_name, p_user_id, p_expires_at
  );

  -- 이중 HMAC 비교. 매 호출 난수 키로 양쪽을 다시 해싱해 길이가 같은 다이제스트끼리
  -- 비교하므로, 일치하는 접두사 길이가 응답 시간으로 새지 않는다.
  v_nonce := encode(extensions.gen_random_bytes(32), 'hex');

  return extensions.hmac(lower(btrim(p_token)), v_nonce, 'sha256')
       = extensions.hmac(v_expected, v_nonce, 'sha256');
end;
$$;

-- 7) 시도 기록 RPC ------------------------------------------------------------
create or replace function public.record_business_verification_attempt(
  p_business_registration_number text,
  p_outcome public.business_verification_outcome,
  p_detail text default null,
  p_business_start_date date default null,
  p_representative_name text default null,
  p_verification_token text default null,
  p_verification_expires_at timestamptz default null
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_brn text := regexp_replace(coalesce(p_business_registration_number, ''), '[^0-9]', '', 'g');
  v_recent integer;
  v_id bigint;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- 온보딩 중(소속 기업이 아직 없는 상태)에만 기록할 수 있다. 기록 경로의
  -- 노출 면적을 가입 창구로 한정한다.
  if exists (select 1 from public.users u where u.id = auth.uid()) then
    raise exception 'user_already_provisioned: 이미 소속 기업이 있는 사용자입니다'
      using errcode = '23505';
  end if;

  if v_brn !~ '^[0-9]{10}$' then
    raise exception 'invalid_business_registration_number' using errcode = '22023';
  end if;

  select count(*) into v_recent
    from public.business_verification_attempts a
   where a.attempted_by = auth.uid()
     and a.attempted_at > now() - interval '1 hour';

  -- 국세청 API 는 일일 호출 한도가 있다. 한 계정이 이를 소진시키지 못하게 막는다.
  if v_recent >= 10 then
    raise exception 'verification_rate_limited: 진위확인 시도가 너무 많습니다'
      using errcode = '53400';
  end if;

  -- 'matched' 는 실제로 국세청 확인을 통과했을 때만 남길 수 있다.
  -- 그렇지 않으면 사칭 시도를 성공 기록으로 덮어쓸 수 있다.
  if p_outcome = 'matched'
     and not app.business_verification_token_matches(
       v_brn, p_business_start_date, p_representative_name,
       auth.uid(), p_verification_expires_at, p_verification_token
     ) then
    raise exception 'business_verification_required: 국세청 확인 결과가 없습니다'
      using errcode = '42501';
  end if;

  insert into public.business_verification_attempts (
    attempted_by, business_registration_number, outcome, detail
  )
  values (
    auth.uid(), v_brn, p_outcome,
    nullif(left(btrim(coalesce(p_detail, '')), 200), '')
  )
  returning id into v_id;

  return v_id;
end;
$$;

-- 8) 기업 등록 RPC 교체 -------------------------------------------------------
-- 기존 8인자 시그니처는 반드시 제거한다. 남겨 두면 검증 없이 호출되는
-- 오버로드가 그대로 살아 있어 이 마이그레이션 전체가 무의미해진다.
drop function if exists public.bootstrap_company_and_owner(
  text, text, text, public.company_type, text, smallint, text, text
);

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

-- 9) 권한 ---------------------------------------------------------------------
revoke all on function app.business_verification_secret()
  from public, anon, authenticated, service_role;
revoke all on function app.business_verification_token(text, date, text, uuid, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function app.business_verification_token_matches(text, date, text, uuid, timestamptz, text)
  from public, anon, authenticated, service_role;

revoke all on function public.record_business_verification_attempt(
  text, public.business_verification_outcome, text, date, text, text, timestamptz
) from public, anon;
grant execute on function public.record_business_verification_attempt(
  text, public.business_verification_outcome, text, date, text, text, timestamptz
) to authenticated;

revoke all on function public.bootstrap_company_and_owner(
  text, text, text, public.company_type, text, date, text, timestamptz, smallint, text, text
) from public, anon;
grant execute on function public.bootstrap_company_and_owner(
  text, text, text, public.company_type, text, date, text, timestamptz, smallint, text, text
) to authenticated;
