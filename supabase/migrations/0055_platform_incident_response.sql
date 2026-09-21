-- Purpose-limited incident response for platform administrators.
-- Operators can stop or restore access for one exactly identified customer,
-- but cannot browse customer business records, originals, prices, or ledgers.

begin;

create table app.company_security_hold_events (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete restrict,
  action text not null check (action in ('placed','released')),
  reason_code text not null check (reason_code in (
    'suspected_account_takeover',
    'suspected_data_exposure',
    'malicious_activity',
    'customer_request',
    'threat_contained',
    'identity_verified',
    'false_positive'
  )),
  incident_reference text not null check (
    incident_reference = upper(btrim(incident_reference))
    and incident_reference ~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
  ),
  actor_id uuid not null references auth.users(id) on delete restrict,
  occurred_at timestamptz not null default clock_timestamp()
);

create index company_security_hold_events_company
  on app.company_security_hold_events(company_id,id desc);

alter table app.company_security_hold_events enable row level security;
revoke all on app.company_security_hold_events
  from public,anon,authenticated,service_role;
revoke all on sequence app.company_security_hold_events_id_seq
  from public,anon,authenticated,service_role;

create trigger immutable before update or delete or truncate
  on app.company_security_hold_events for each statement
  execute function app.reject_mutation();

comment on table app.company_security_hold_events is
  'Append-only company access hold history. Only MFA platform-admin RPCs may append.';

create function app.company_security_hold_active(p_company_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((
    select event.action='placed'
    from app.company_security_hold_events event
    where event.company_id=p_company_id
    order by event.id desc
    limit 1
  ),false)
$$;
revoke all on function app.company_security_hold_active(uuid)
  from public,anon,authenticated,service_role;

-- One tenant boundary protects every existing RLS policy and trusted RPC.
create or replace function app.current_company_id() returns uuid
language sql stable security definer set search_path='' as $$
  select member.company_id
  from public.users member
  where member.id=auth.uid()
    and member.is_active
    and coalesce(auth.jwt()->>'aal','')='aal2'
    and not app.company_security_hold_active(member.company_id)
$$;

-- Suspended users retain only the sign-out route. A company hold takes effect
-- on the next request without mutating every member row.
create or replace function public.security_session() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'suspended',coalesce((
      select not member.is_active or app.company_security_hold_active(member.company_id)
      from public.users member
      where member.id=auth.uid()
    ),false)
  )
$$;
revoke all on function public.security_session()
  from public,anon,service_role;
grant execute on function public.security_session() to authenticated;

create or replace function public.platform_admin_incident_target(
  p_business_registration_number text,
  p_incident_reference text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  target public.companies;
  latest_hold app.company_security_hold_events;
  members jsonb;
  result jsonb;
  normalized_reference text:=upper(btrim(coalesce(p_incident_reference,'')));
begin
  if coalesce(p_business_registration_number,'') !~ '^[0-9]{10}$'
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$' then
    raise exception 'invalid_incident_target' using errcode='22023';
  end if;

  select * into target
  from public.companies
  where business_registration_number=p_business_registration_number
    and company_type in ('supplier','buyer');

  if not found then
    perform app.security_log(
      'platform.incident_target_missed',actor,null,
      jsonb_build_object(
        'lookupHash',encode(sha256(convert_to(p_business_registration_number,'UTF8')),'hex'),
        'incidentReference',normalized_reference
      )
    );
    return null;
  end if;

  select * into latest_hold
  from app.company_security_hold_events
  where company_id=target.id
  order by id desc
  limit 1;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'userId',member.id,
      'name',member.name,
      'email',member.email,
      'role',member.role,
      'active',member.is_active,
      'createdAt',member.created_at
    ) order by member.created_at,member.id
  ),'[]'::jsonb) into members
  from public.users member
  where member.company_id=target.id;

  result:=jsonb_build_object(
    'company',jsonb_build_object(
      'id',target.id,
      'name',target.name,
      'businessRegistrationNumber',target.business_registration_number,
      'companyType',target.company_type,
      'tier',target.tier
    ),
    'access',jsonb_build_object(
      'held',coalesce(latest_hold.action='placed',false),
      'changedAt',latest_hold.occurred_at,
      'reasonCode',latest_hold.reason_code,
      'incidentReference',latest_hold.incident_reference
    ),
    'security',jsonb_build_object(
      'deniedCount24h',(
        select count(*)::integer from app.security_events
        where target_company_id=target.id
          and occurred_at>=clock_timestamp()-interval '24 hours'
          and action='request.denied'
      ),
      'rateLimitedCount24h',(
        select count(*)::integer from app.security_events
        where target_company_id=target.id
          and occurred_at>=clock_timestamp()-interval '24 hours'
          and action='request.rate_limited'
      ),
      'lastEventAt',(
        select max(occurred_at) from app.security_events
        where target_company_id=target.id
      )
    ),
    'members',members
  );

  perform app.security_log(
    'platform.incident_target_read',target.id,target.id,
    jsonb_build_object(
      'purpose','incident_response',
      'incidentReference',normalized_reference
    )
  );
  return result;
end $$;

revoke all on function public.platform_admin_incident_target(text,text)
  from public,anon,service_role;
grant execute on function public.platform_admin_incident_target(text,text)
  to authenticated;

create function public.platform_admin_set_company_hold(
  p_company_id uuid,
  p_hold_active boolean,
  p_reason_code text,
  p_incident_reference text,
  p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  target public.companies;
  current_hold boolean;
  normalized_reference text:=upper(btrim(coalesce(p_incident_reference,'')));
  action_name text;
begin
  if p_company_id is null or p_hold_active is null or p_confirmed is not true
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or (
       p_hold_active and p_reason_code not in (
         'suspected_account_takeover','suspected_data_exposure',
         'malicious_activity','customer_request'
       )
     ) or (
       not p_hold_active and p_reason_code not in (
         'threat_contained','identity_verified','false_positive','customer_request'
       )
     ) then
    raise exception 'invalid_incident_change' using errcode='22023';
  end if;

  select * into target from public.companies
  where id=p_company_id and company_type in ('supplier','buyer')
  for update;
  if not found then
    raise exception 'incident_target_not_found' using errcode='22023';
  end if;

  current_hold:=app.company_security_hold_active(target.id);
  if current_hold=p_hold_active then
    raise exception 'incident_state_unchanged' using errcode='22023';
  end if;

  insert into app.company_security_hold_events(
    company_id,action,reason_code,incident_reference,actor_id
  ) values(
    target.id,
    case when p_hold_active then 'placed' else 'released' end,
    p_reason_code,normalized_reference,actor
  );

  action_name:=case when p_hold_active
    then 'platform.company_access_suspended'
    else 'platform.company_access_restored'
  end;
  perform app.security_log(
    action_name,target.id,target.id,
    jsonb_build_object(
      'reasonCode',p_reason_code,
      'incidentReference',normalized_reference
    )
  );

  return jsonb_build_object(
    'companyId',target.id,
    'held',p_hold_active,
    'changedAt',clock_timestamp()
  );
end $$;

revoke all on function public.platform_admin_set_company_hold(uuid,boolean,text,text,boolean)
  from public,anon,service_role;
grant execute on function public.platform_admin_set_company_hold(uuid,boolean,text,text,boolean)
  to authenticated;

create function public.platform_admin_set_customer_user_active(
  p_user_id uuid,
  p_active boolean,
  p_reason_code text,
  p_incident_reference text,
  p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  member public.users;
  normalized_reference text:=upper(btrim(coalesce(p_incident_reference,'')));
  action_name text;
begin
  if p_user_id is null or p_active is null or p_confirmed is not true
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or (
       not p_active and p_reason_code not in (
         'suspected_account_takeover','suspected_data_exposure',
         'malicious_activity','customer_request'
       )
     ) or (
       p_active and p_reason_code not in (
         'threat_contained','identity_verified','false_positive','customer_request'
       )
     ) then
    raise exception 'invalid_incident_change' using errcode='22023';
  end if;

  select member_row.* into member
  from public.users member_row
  join public.companies company on company.id=member_row.company_id
  where member_row.id=p_user_id
    and company.company_type in ('supplier','buyer')
  for update of member_row;
  if not found then
    raise exception 'incident_user_not_found' using errcode='22023';
  end if;
  if member.is_active=p_active then
    raise exception 'incident_state_unchanged' using errcode='22023';
  end if;

  update public.users set is_active=p_active where id=member.id;
  action_name:=case when p_active
    then 'platform.customer_user_restored'
    else 'platform.customer_user_suspended'
  end;
  perform app.security_log(
    action_name,member.id,member.company_id,
    jsonb_build_object(
      'reasonCode',p_reason_code,
      'incidentReference',normalized_reference
    )
  );

  return jsonb_build_object(
    'userId',member.id,
    'companyId',member.company_id,
    'active',p_active,
    'changedAt',clock_timestamp()
  );
end $$;

revoke all on function public.platform_admin_set_customer_user_active(uuid,boolean,text,text,boolean)
  from public,anon,service_role;
grant execute on function public.platform_admin_set_customer_user_active(uuid,boolean,text,text,boolean)
  to authenticated;

create or replace function public.platform_admin_console() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  overview jsonb;
  administrators jsonb;
begin
  select jsonb_build_object(
    'platformAdminCount',(select count(*)::integer from app.platform_admins where is_active),
    'activeCompanyHoldCount',(
      select count(*)::integer
      from public.companies company
      where company.company_type in ('supplier','buyer')
        and app.company_security_hold_active(company.id)
    ),
    'securityEventCount24h',(
      select count(*)::integer from app.security_events
      where occurred_at>=clock_timestamp()-interval '24 hours'
    ),
    'deniedSecurityEventCount24h',(
      select count(*)::integer from app.security_events
      where occurred_at>=clock_timestamp()-interval '24 hours' and action='request.denied'
    ),
    'rateLimitedSecurityEventCount24h',(
      select count(*)::integer from app.security_events
      where occurred_at>=clock_timestamp()-interval '24 hours' and action='request.rate_limited'
    ),
    'lastSecurityEventAt',(select max(occurred_at) from app.security_events),
    'securityChainCheckedCount',(
      select count(*)::integer from (
        select id from app.security_events order by id desc limit 500
      ) recent
    ),
    'securityChainRecentHealthy',not exists(
      select 1
      from (
        select
          event.id,event.previous_hash,event.canonical_body,event.event_hash,
          coalesce((
            select previous.event_hash from app.security_events previous
            where previous.id<event.id order by previous.id desc limit 1
          ),repeat('0',64)) as expected_previous_hash
        from (
          select * from app.security_events order by id desc limit 500
        ) event
      ) checked
      where checked.previous_hash<>checked.expected_previous_hash
         or checked.event_hash<>encode(
           sha256(convert_to(checked.previous_hash||checked.canonical_body,'UTF8')),
           'hex'
         )
    )
  ) into overview;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'userId',administrator.user_id,
      'displayName',administrator.display_name,
      'email',account.email,
      'active',administrator.is_active,
      'createdAt',administrator.created_at,
      'emailConfirmed',account.email_confirmed_at is not null
    ) order by administrator.created_at
  ),'[]'::jsonb) into administrators
  from app.platform_admins administrator
  join auth.users account on account.id=administrator.user_id;

  perform app.security_log('platform.security_console_read',actor,null);
  return jsonb_build_object('overview',overview,'administrators',administrators);
end $$;

revoke all on function public.platform_admin_console()
  from public,anon,service_role;
grant execute on function public.platform_admin_console() to authenticated;

comment on function public.platform_admin_incident_target(text,text) is
  'Exact-company, audited incident view. Returns identity and account access state only; no business records.';
comment on function public.platform_admin_set_company_hold(uuid,boolean,text,text,boolean) is
  'MFA platform-admin emergency access hold or release with required incident reference.';
comment on function public.platform_admin_set_customer_user_active(uuid,boolean,text,text,boolean) is
  'MFA platform-admin customer-account suspend or restore with required incident reference.';
comment on function public.platform_admin_console() is
  'MFA security console with aggregate health and active company hold count. No customer directory.';

commit;
