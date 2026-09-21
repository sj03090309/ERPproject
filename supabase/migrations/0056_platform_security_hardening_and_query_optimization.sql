-- Bound privileged incident-response traffic and remove repeated scans from
-- the platform security console. Rate failures are returned as values so the
-- counter and its first audit event are committed instead of rolled back.

begin;

create index security_events_target_occurred
  on app.security_events(target_company_id,occurred_at desc);

create function app.platform_admin_rate_allowed(
  p_actor uuid,
  p_bucket text,
  p_limit integer,
  p_target uuid
) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  request_count integer;
  current_window timestamptz:=date_trunc('minute',clock_timestamp());
begin
  if p_actor is null
     or p_actor is distinct from auth.uid()
     or p_bucket not in (
       'platform_console',
       'platform_incident_lookup',
       'platform_incident_change',
       'platform_admin_change'
     )
     or p_limit not between 1 and 120 then
    raise exception 'invalid_platform_rate_limit' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_bucket,70556));
  insert into app.rate_windows(actor_id,bucket,window_start,count)
  values(p_actor,p_bucket,current_window,1)
  on conflict(actor_id,bucket,window_start) do update
    set count=app.rate_windows.count+1
  returning count into request_count;

  if request_count>p_limit then
    if request_count=p_limit+1 then
      perform app.security_log(
        'platform.request_rate_limited',null,p_target,
        jsonb_build_object('bucket',p_bucket,'limitPerMinute',p_limit)
      );
    end if;
    return false;
  end if;

  delete from app.rate_windows
  where actor_id=p_actor and window_start<current_window-interval '1 day';
  return true;
end $$;

revoke all on function app.platform_admin_rate_allowed(uuid,text,integer,uuid)
  from public,anon,authenticated,service_role;

-- Distinguish a new Auth user from an existing suspended member. The web DAL
-- can then fail closed on profile-RPC errors without breaking onboarding.
create or replace function public.security_session() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'provisioned',member.id is not null,
    'suspended',case
      when member.id is null then false
      else not member.is_active or app.company_security_hold_active(member.company_id)
    end
  )
  from (select 1) singleton
  left join public.users member on member.id=auth.uid()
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
  member_count integer:=0;
  denied_count integer:=0;
  rate_limited_count integer:=0;
  last_event_at timestamptz;
  result jsonb;
  normalized_reference text:=upper(btrim(coalesce(p_incident_reference,'')));
  cutoff timestamptz:=clock_timestamp()-interval '24 hours';
begin
  if coalesce(p_business_registration_number,'') !~ '^[0-9]{10}$'
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$' then
    raise exception 'invalid_incident_target' using errcode='22023';
  end if;

  if not app.platform_admin_rate_allowed(
    actor,'platform_incident_lookup',30,null
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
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

  -- The incident console needs account control, not an unbounded directory
  -- export. Return the oldest 200 deterministic rows and disclose truncation.
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'userId',member.id,
        'name',member.name,
        'email',member.email,
        'role',member.role,
        'active',member.is_active,
        'createdAt',member.created_at
      ) order by member.created_at,member.id
    ),'[]'::jsonb),
    coalesce(max(member.total_count),0)::integer
  into members,member_count
  from (
    select member_row.*,count(*) over() as total_count
    from public.users member_row
    where member_row.company_id=target.id
    order by member_row.created_at,member_row.id
    limit 200
  ) member;

  select
    count(*) filter(
      where occurred_at>=cutoff and action='request.denied'
    )::integer,
    count(*) filter(
      where occurred_at>=cutoff and action='request.rate_limited'
    )::integer,
    max(occurred_at)
  into denied_count,rate_limited_count,last_event_at
  from app.security_events
  where target_company_id=target.id;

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
      'deniedCount24h',denied_count,
      'rateLimitedCount24h',rate_limited_count,
      'lastEventAt',last_event_at
    ),
    'members',members,
    'memberCount',member_count,
    'membersTruncated',member_count>200
  );

  perform app.security_log(
    'platform.incident_target_read',target.id,target.id,
    jsonb_build_object(
      'purpose','incident_response',
      'incidentReference',normalized_reference,
      'memberRowsReturned',jsonb_array_length(members),
      'memberRowsAvailable',member_count
    )
  );
  return result;
end $$;

revoke all on function public.platform_admin_incident_target(text,text)
  from public,anon,service_role;
grant execute on function public.platform_admin_incident_target(text,text)
  to authenticated;

create or replace function public.platform_admin_set_company_hold(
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
  changed_at timestamptz:=clock_timestamp();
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

  if not app.platform_admin_rate_allowed(
    actor,'platform_incident_change',12,p_company_id
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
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
    company_id,action,reason_code,incident_reference,actor_id,occurred_at
  ) values(
    target.id,
    case when p_hold_active then 'placed' else 'released' end,
    p_reason_code,normalized_reference,actor,changed_at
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
    'changedAt',changed_at,
    'reasonCode',p_reason_code,
    'incidentReference',normalized_reference
  );
end $$;

revoke all on function public.platform_admin_set_company_hold(uuid,boolean,text,text,boolean)
  from public,anon,service_role;
grant execute on function public.platform_admin_set_company_hold(uuid,boolean,text,text,boolean)
  to authenticated;

create or replace function public.platform_admin_set_customer_user_active(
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
  changed_at timestamptz:=clock_timestamp();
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

  if not app.platform_admin_rate_allowed(
    actor,'platform_incident_change',12,null
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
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
    'changedAt',changed_at,
    'reasonCode',p_reason_code,
    'incidentReference',normalized_reference
  );
end $$;

revoke all on function public.platform_admin_set_customer_user_active(uuid,boolean,text,text,boolean)
  from public,anon,service_role;
grant execute on function public.platform_admin_set_customer_user_active(uuid,boolean,text,text,boolean)
  to authenticated;

create or replace function public.platform_admin_set_active(
  p_user_id uuid,
  p_active boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  target app.platform_admins;
begin
  if p_user_id is null or p_active is null then
    raise exception 'invalid_platform_admin_change' using errcode='22023';
  end if;

  if not app.platform_admin_rate_allowed(
    actor,'platform_admin_change',6,null
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  select * into target from app.platform_admins where user_id=p_user_id for update;
  if not found then
    raise exception 'platform_admin_not_found' using errcode='22023';
  end if;
  if p_user_id=actor and not p_active then
    raise exception 'platform_admin_self_disable' using errcode='42501';
  end if;
  if not p_active and target.is_active and
     (select count(*) from app.platform_admins where is_active)<=1 then
    raise exception 'last_platform_admin_required' using errcode='42501';
  end if;
  if p_active and not exists(
    select 1 from auth.users account
    where account.id=p_user_id and account.email_confirmed_at is not null
      and account.email is not null and not coalesce(account.is_anonymous,false)
  ) then
    raise exception 'verified_auth_user_required' using errcode='42501';
  end if;

  update app.platform_admins set is_active=p_active where user_id=p_user_id;
  perform app.security_log(
    'platform.admin_access_changed',p_user_id,null,
    jsonb_build_object('active',p_active)
  );
  return jsonb_build_object('userId',p_user_id,'active',p_active);
end $$;

revoke all on function public.platform_admin_set_active(uuid,boolean)
  from public,anon,service_role;
grant execute on function public.platform_admin_set_active(uuid,boolean)
  to authenticated;

create or replace function public.platform_admin_console() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=app.require_platform_admin();
  overview jsonb;
  administrators jsonb;
  active_hold_count integer:=0;
  event_count_24h integer:=0;
  denied_count_24h integer:=0;
  rate_limited_count_24h integer:=0;
  last_event_at timestamptz;
  chain_checked_count integer:=0;
  chain_healthy boolean:=true;
  cutoff timestamptz:=clock_timestamp()-interval '24 hours';
begin
  if not app.platform_admin_rate_allowed(
    actor,'platform_console',60,null
  ) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  select count(*)::integer into active_hold_count
  from (
    select distinct on(event.company_id) event.action
    from app.company_security_hold_events event
    order by event.company_id,event.id desc
  ) latest
  where latest.action='placed';

  select
    count(*) filter(where occurred_at>=cutoff)::integer,
    count(*) filter(
      where occurred_at>=cutoff and action='request.denied'
    )::integer,
    count(*) filter(
      where occurred_at>=cutoff and action='request.rate_limited'
    )::integer,
    max(occurred_at)
  into event_count_24h,denied_count_24h,rate_limited_count_24h,last_event_at
  from app.security_events;

  with recent as (
    select * from app.security_events order by id desc limit 501
  ), sequenced as (
    select
      event.id,event.previous_hash,event.canonical_body,event.event_hash,
      lag(event.event_hash) over(order by event.id) as expected_previous_hash,
      row_number() over(order by event.id desc) as recency
    from recent event
  ), checked as (
    select
      previous_hash,canonical_body,event_hash,
      coalesce(expected_previous_hash,repeat('0',64)) as expected_previous_hash
    from sequenced
    where recency<=500
  )
  select
    count(*)::integer,
    coalesce(bool_and(
      previous_hash=expected_previous_hash
      and event_hash=encode(
        sha256(convert_to(previous_hash||canonical_body,'UTF8')),
        'hex'
      )
    ),true)
  into chain_checked_count,chain_healthy
  from checked;

  overview:=jsonb_build_object(
    'platformAdminCount',(select count(*)::integer from app.platform_admins where is_active),
    'activeCompanyHoldCount',active_hold_count,
    'securityEventCount24h',event_count_24h,
    'deniedSecurityEventCount24h',denied_count_24h,
    'rateLimitedSecurityEventCount24h',rate_limited_count_24h,
    'lastSecurityEventAt',last_event_at,
    'securityChainCheckedCount',chain_checked_count,
    'securityChainRecentHealthy',chain_healthy
  );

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
  return jsonb_build_object(
    'hardeningVersion',56,
    'overview',overview,
    'administrators',administrators
  );
end $$;

revoke all on function public.platform_admin_console()
  from public,anon,service_role;
grant execute on function public.platform_admin_console() to authenticated;

comment on function app.platform_admin_rate_allowed(uuid,text,integer,uuid) is
  'Internal per-actor minute window for privileged console, lookup and mutation traffic.';
comment on function public.security_session() is
  'Minimal member-existence and suspension status used before loading a profile DTO.';
comment on function public.platform_admin_incident_target(text,text) is
  'Rate-limited exact-company incident view. Returns at most 200 account-control rows and no business records.';
comment on function public.platform_admin_console() is
  'Rate-limited MFA security console with aggregate health and bounded recent hash-chain verification.';

commit;
