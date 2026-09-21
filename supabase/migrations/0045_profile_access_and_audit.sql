-- Profile reads are also authenticated, minimized and audited.
create function public.security_profile() returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid:=app.require_active_session(); result jsonb;
begin
  select jsonb_build_object('id',u.id,'company_id',u.company_id,'name',u.name,'email',u.email,'role',u.role,
    'companies',jsonb_build_object('id',co.id,'name',co.name,'company_type',co.company_type,'tier',co.tier,
      'business_registration_number',co.business_registration_number,'business_start_date',co.business_start_date,
      'business_verified_at',co.business_verified_at)) into result
    from public.users u join public.companies co on co.id=u.company_id where u.id=auth.uid() and u.is_active;
  perform app.security_log('profile.read',auth.uid(),c);
  return result;
end $$;
revoke all on function public.security_profile() from public,anon,service_role;
grant execute on function public.security_profile() to authenticated;
revoke select on public.users,public.companies,public.audit_logs,public.user_invitations
  from public,anon,authenticated,service_role;

-- Invitation email recipient data remains inside the DB. Only active admins count.
create or replace function app.company_admin_emails(p_company_id uuid) returns setof text
language sql stable security definer set search_path='' as $$
  select email from public.users
    where company_id=p_company_id and role='admin' and is_active
$$;

-- Read-only export interface for a dedicated external audit collector. Never give
-- the application these credentials. Provision the login and grant separately.
create role napum_audit_reader nologin;
grant usage on schema app to napum_audit_reader;
grant select on app.security_events to napum_audit_reader;
create policy independent_audit_export on app.security_events for select to napum_audit_reader using(true);
-- No insert/update/delete, no bypassrls, no access to ERP/private original tables.

-- Preserve new onboarding and invitation events in the externally exportable
-- chain. The old log's free-text/email metadata is deliberately not duplicated.
create function app.forward_legacy_audit() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform app.security_log('account.'||new.action::text,null,new.target_company_id,
    jsonb_build_object('legacy_audit_id',new.id));
  return new;
end $$;
revoke all on function app.forward_legacy_audit() from public,anon,authenticated,service_role;
create trigger forward_security_audit after insert on public.audit_logs
  for each row execute function app.forward_legacy_audit();
