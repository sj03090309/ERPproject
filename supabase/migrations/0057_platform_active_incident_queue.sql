-- A bounded, audited queue lets operators resume active incident response
-- without browsing customer ledgers or an unrestricted company directory.

begin;

create function public.platform_admin_active_incidents() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  incidents jsonb;
begin
  if not app.platform_admin_rate_allowed(actor,'platform_console',60,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'companyName',incident.company_name,
      'businessRegistrationNumber',incident.business_registration_number,
      'reasonCode',incident.reason_code,
      'incidentReference',incident.incident_reference,
      'changedAt',incident.occurred_at
    ) order by incident.occurred_at desc,incident.company_id
  ),'[]'::jsonb) into incidents
  from (
    select company.id as company_id,company.name as company_name,
      company.business_registration_number,
      latest.reason_code,latest.incident_reference,latest.occurred_at
    from public.companies company
    join lateral (
      select event.action,event.reason_code,event.incident_reference,event.occurred_at
      from app.company_security_hold_events event
      where event.company_id=company.id
      order by event.id desc limit 1
    ) latest on latest.action='placed'
    where company.company_type in ('supplier','buyer')
    order by latest.occurred_at desc,company.id
    limit 20
  ) incident;

  perform app.security_log(
    'platform.active_incidents_read',actor,null,
    jsonb_build_object('purpose','incident_response','limit',20)
  );
  return jsonb_build_object('incidents',incidents);
end $$;

revoke all on function public.platform_admin_active_incidents()
  from public,anon,service_role;
grant execute on function public.platform_admin_active_incidents() to authenticated;

comment on function public.platform_admin_active_incidents() is
  'MFA-only bounded active company hold queue; no customer financial or document data.';

commit;
