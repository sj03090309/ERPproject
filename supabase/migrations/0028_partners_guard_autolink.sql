-- =============================================================================
-- 0028. partners_guard : 자동 연결 전이 허용
-- =============================================================================
-- 0027 의 자동 연결은 "거래처를 소유한 테넌트도, 연결될 상대 기업도 아닌" 상태에서
-- 실행된다(신규 가입자가 아직 아무 관계도 없다). 그래서 기존 가드의 테넌트 검사에
-- 걸려 tenant_mismatch 로 막혔다.
--
-- 행위자를 기준으로 예외를 두는 대신, **전이 자체가 검증 가능한 경우**만 허용한다.
--   * partner_company_id 가 null → not null 로 바뀌고
--   * 연결 대상 기업의 사업자등록번호가 거래처 레코드의 사업자등록번호와 같고
--   * 그 외 모든 컬럼이 그대로일 때
-- 사업자등록번호는 법적 식별자이므로, 일치 자체가 연결의 근거가 된다.
--
-- 컬럼 비교는 to_jsonb 차집합으로 한다. 컬럼이 추가되어도 검사가 새지 않는다.
--
-- 한계: 이 플랫폼은 사업자등록번호의 '소유'를 국세청과 대조하지 않는다.
--       타인의 번호로 가입하면 그 번호를 가리키는 거래처 레코드에 연결될 수 있다.
--       (수동 연결 경로도 같은 전제에 있다) 운영에서는 사업자등록증 확인 또는
--       국세청 진위확인 API 연동이 필요하다. README 의 '남은 작업' 참고.
-- =============================================================================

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

  -- 사업자등록번호 일치에 근거한 자동 연결 (행위자 무관)
  if old.partner_company_id is null
     and new.partner_company_id is not null
     and old.business_registration_number is not null
     and (to_jsonb(new) - 'partner_company_id') = (to_jsonb(old) - 'partner_company_id')
     and exists (
       select 1
         from public.companies c
        where c.id = new.partner_company_id
          and c.business_registration_number = old.business_registration_number
          and c.company_type <> 'financial_institution'
     )
  then
    return new;
  end if;

  if v_actor_company = old.company_id then
    if new.verification_status = 'verified' and old.verification_status <> 'verified' then
      raise exception 'verification_requires_counterparty: 거래관계 확인은 상대 기업만 수행할 수 있습니다'
        using errcode = '42501';
    end if;

  elsif v_actor_company = old.partner_company_id then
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
