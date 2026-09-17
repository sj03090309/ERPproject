-- =============================================================================
-- 0020. 거래처 연결용 기업 조회
-- =============================================================================
-- companies 의 SELECT 정책은 "이미 관계가 있는 기업"만 허용한다. 그런데 거래처를
-- 처음 연결할 때는 아직 관계가 없으므로 조회 경로가 필요하다.
--
-- 허용 범위를 최소로 잡았다.
--   * 사업자등록번호 '완전 일치'만 조회된다 (부분 검색·목록 조회 불가)
--   * 반환 컬럼은 상호·유형·차수뿐 (대표자·주소·연락처 비공개)
--   * 자기 자신은 제외
-- 사업자등록번호는 공개 정보이고 체크디짓이 있어 무작위 대입의 의미가 낮다.
-- 다만 "이 번호가 플랫폼에 가입했는지"는 드러나므로, 운영 시 호출 빈도 제한을 권장한다.
-- =============================================================================

create or replace function public.lookup_company_by_business_number(
  p_business_registration_number text
)
returns table (
  id uuid,
  name text,
  company_type public.company_type,
  tier smallint
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_brn text := regexp_replace(coalesce(p_business_registration_number, ''), '[^0-9]', '', 'g');
begin
  if app.current_company_id() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if v_brn !~ '^[0-9]{10}$' then
    raise exception 'invalid_business_registration_number: 사업자등록번호 10자리를 입력해 주세요'
      using errcode = '22023';
  end if;

  return query
  select c.id, c.name, c.company_type, c.tier
    from public.companies c
   where c.business_registration_number = v_brn
     and c.id <> app.current_company_id();
end;
$$;

comment on function public.lookup_company_by_business_number(text) is
  '사업자등록번호 완전 일치 조회. 거래처를 플랫폼 가입 기업과 연결할 때만 사용한다.';

revoke all on function public.lookup_company_by_business_number(text) from public;
grant execute on function public.lookup_company_by_business_number(text) to authenticated;
