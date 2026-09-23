-- Apply only to the ERPproject test Supabase. The production project must not
-- run this script. The issuer check also keeps AAL1 denied for other projects.
create or replace function app.current_company_id() returns uuid
language sql stable security definer set search_path='' as $$
  select member.company_id from public.users member
  where member.id=auth.uid() and member.is_active
    and (
      coalesce(auth.jwt()->>'aal','')='aal2'
      or (
        coalesce(auth.jwt()->>'aal','')='aal1'
        and auth.jwt()->>'iss'='https://mjawogjncaxksgjrxput.supabase.co/auth/v1'
      )
    )
    and not app.company_security_hold_active(member.company_id)
    and app.session_access_allowed()
$$;

create or replace function app.require_active_session() returns uuid
language plpgsql stable security definer set search_path='' as $$
declare c uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode='42501'; end if;
  if coalesce(auth.jwt()->>'aal','')<>'aal2'
     and not (
       coalesce(auth.jwt()->>'aal','')='aal1'
       and auth.jwt()->>'iss'='https://mjawogjncaxksgjrxput.supabase.co/auth/v1'
     ) then
    raise exception 'mfa_required' using errcode='42501';
  end if;
  c:=app.current_company_id();
  if c is null then raise exception 'inactive_or_unprovisioned' using errcode='42501'; end if;
  return c;
end $$;
