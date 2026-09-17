-- =============================================================================
-- 0023. 기업 키 자료 : PBKDF2 salt · 수신용 공개키
-- =============================================================================
-- 여기 저장하는 것은 모두 '비밀이 아닌' 값이다.
--   encryption_salt : 원본 암호화 키를 암구문에서 유도할 때 쓰는 salt.
--                     salt 는 공개되어도 키를 복원할 수 없다. 반면 분실하면
--                     기존 암호화 블롭을 영구히 복호화할 수 없으므로 서버가 보관한다.
--   public_key_jwk  : 봉인 전달(sealed transfer)을 받기 위한 RSA-OAEP 공개키.
--                     대응하는 비밀키는 기업이 직접 보관하며 플랫폼에 올라오지 않는다.
--
-- salt 는 설정 후 변경 불가(기존 블롭이 고아가 된다).
-- 공개키는 교체 가능(이미 봉인된 문서는 기업이 보관한 이전 비밀키로 열어야 한다).
-- =============================================================================

alter table public.companies
  add column encryption_salt text,
  add column public_key_jwk jsonb,
  add column public_key_registered_at timestamptz;

alter table public.companies
  add constraint companies_encryption_salt_format
    check (
      encryption_salt is null
      or (encryption_salt ~ '^[A-Za-z0-9+/]+={0,2}$' and length(encryption_salt) between 16 and 128)
    ),
  -- RSA-OAEP 공개키 JWK 의 최소 형태만 확인한다
  add constraint companies_public_key_shape
    check (
      public_key_jwk is null
      or (
        public_key_jwk ->> 'kty' = 'RSA'
        and public_key_jwk ? 'n'
        and public_key_jwk ? 'e'
      )
    ),
  add constraint companies_public_key_timestamp
    check ((public_key_jwk is null) = (public_key_registered_at is null));

comment on column public.companies.encryption_salt is
  '원본 암호화 키 유도용 PBKDF2 salt (base64). 비밀이 아니며, 설정 후 변경할 수 없다.';
comment on column public.companies.public_key_jwk is
  '봉인 전달 수신용 RSA-OAEP 공개키(JWK). 비밀키는 기업이 보관하며 플랫폼에 없다.';

-- 가드 확장: salt 는 한 번만 설정할 수 있다 -----------------------------------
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

  -- salt 를 바꾸면 기존 암호화 블롭을 열 수 없게 된다
  if old.encryption_salt is not null
     and new.encryption_salt is distinct from old.encryption_salt then
    raise exception 'immutable_encryption_salt: 암호화 salt 는 변경할 수 없습니다. 기존 증빙을 복호화할 수 없게 됩니다'
      using errcode = '42501';
  end if;

  if new.public_key_jwk is distinct from old.public_key_jwk then
    new.public_key_registered_at := case when new.public_key_jwk is null then null else now() end;
  end if;

  return new;
end;
$$;

-- salt 초기화 ----------------------------------------------------------------
create or replace function public.set_encryption_salt(
  p_salt text,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns text
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_existing text;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if not app.is_admin() then
    raise exception 'admin_required: 암호화 키 정책은 관리자만 설정할 수 있습니다' using errcode = '42501';
  end if;

  select c.encryption_salt into v_existing
    from public.companies c
   where c.id = v_company_id;

  -- 이미 설정되어 있으면 그 값을 그대로 돌려준다 (경합 시에도 안전)
  if v_existing is not null then
    return v_existing;
  end if;

  if p_salt is null
     or p_salt !~ '^[A-Za-z0-9+/]+={0,2}$'
     or length(p_salt) not between 16 and 128 then
    raise exception 'invalid_salt: salt 형식이 올바르지 않습니다' using errcode = '22023';
  end if;

  update public.companies c
     set encryption_salt = p_salt
   where c.id = v_company_id
     and c.encryption_salt is null
  returning c.encryption_salt into v_existing;

  if v_existing is null then
    select c.encryption_salt into v_existing from public.companies c where c.id = v_company_id;
    return v_existing;
  end if;

  perform app.write_audit_log(
    'key.registered',
    'companies',
    v_company_id::text,
    null,
    jsonb_build_object('kind', 'encryption_salt'),
    p_ip_address,
    p_user_agent
  );

  return v_existing;
end;
$$;

-- 수신용 공개키 등록 ----------------------------------------------------------
create or replace function public.register_public_key(
  p_public_key_jwk jsonb,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns public.companies
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_company_id uuid := app.current_company_id();
  v_company public.companies;
begin
  if v_company_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if not app.is_admin() then
    raise exception 'admin_required: 공개키는 관리자만 등록할 수 있습니다' using errcode = '42501';
  end if;

  if p_public_key_jwk is null
     or p_public_key_jwk ->> 'kty' <> 'RSA'
     or not (p_public_key_jwk ? 'n')
     or not (p_public_key_jwk ? 'e') then
    raise exception 'invalid_public_key: RSA 공개키(JWK)가 아닙니다' using errcode = '22023';
  end if;

  -- 비밀키 성분이 섞여 들어오는 것을 차단한다 (실수로 전체 키쌍을 보내는 경우)
  if p_public_key_jwk ? 'd' or p_public_key_jwk ? 'p' or p_public_key_jwk ? 'q'
     or p_public_key_jwk ? 'dp' or p_public_key_jwk ? 'dq' or p_public_key_jwk ? 'qi' then
    raise exception 'private_key_rejected: 비밀키 성분이 포함된 JWK 는 저장할 수 없습니다'
      using errcode = '42501';
  end if;

  update public.companies c
     set public_key_jwk = p_public_key_jwk
   where c.id = v_company_id
  returning * into v_company;

  perform app.write_audit_log(
    'key.registered',
    'companies',
    v_company_id::text,
    null,
    jsonb_build_object('kind', 'public_key', 'alg', p_public_key_jwk ->> 'alg'),
    p_ip_address,
    p_user_agent
  );

  return v_company;
end;
$$;

revoke all on function public.set_encryption_salt(text, inet, text) from public, anon;
revoke all on function public.register_public_key(jsonb, inet, text) from public, anon;
grant execute on function public.set_encryption_salt(text, inet, text) to authenticated;
grant execute on function public.register_public_key(jsonb, inet, text) to authenticated;
