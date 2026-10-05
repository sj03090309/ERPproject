-- =============================================================================
-- 0063. 관리자가 보낸 초대 목록
-- =============================================================================
-- 0045 가 user_invitations 직접 조회를 막은 뒤로 관리자 화면이 보낸 초대를 볼 수 없었다(2026-10-04 에서 넘긴 항목).
-- 취소는 이미 revoke_invitation(0044)이 있다. 목록만 같은 검사로 연다:
--   app.current_company_id() — 활성 구성원 · 추가 인증(aal2) · 회사 접근 중지 아님 · 로그인 수명 안(0062)
--   app.is_admin()           — 그 회사의 관리자
-- 초대 이메일은 관리자가 직접 입력한 값이므로 같은 회사 관리자에게만 돌려준다.
-- 표에는 대기 중인 초대와 최근 30일 안에 수락·취소된 초대만, 최대 100건을 보인다.
begin;

create or replace function public.list_company_invitations()
returns table(id uuid, email text, role public.user_role, created_at timestamptz, expires_at timestamptz, status text)
language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare c uuid := app.current_company_id();
begin
  if c is null or not app.is_admin() then
    raise exception 'admin_required' using errcode='42501';
  end if;
  return query
    select i.id, i.email, i.role, i.created_at, i.expires_at,
      case when i.accepted_at is not null then 'accepted'
           when i.revoked_at is not null then 'revoked'
           when i.expires_at <= clock_timestamp() then 'expired'
           else 'pending' end
    from public.user_invitations i
    where i.company_id = c
      and ((i.accepted_at is null and i.revoked_at is null)
        or coalesce(i.accepted_at, i.revoked_at) > clock_timestamp() - interval '30 days')
    order by i.created_at desc, i.id
    limit 100;
end $$;

revoke all on function public.list_company_invitations() from public, anon, authenticated, service_role;
grant execute on function public.list_company_invitations() to authenticated;

commit;
