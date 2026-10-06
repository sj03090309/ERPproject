-- Incident response round 2 and live operator dashboard.
--
-- 1. Platform-wide emergency stop (lockdown). Customer company access is
--    resolved through app.company_security_hold_active() in both the production
--    and the test-only MFA variants of current_company_id(), so the lockdown is
--    enforced there. Per-company holds keep their own state (company_hold_placed)
--    so an operator can still hold one company while the platform is stopped.
-- 2. Incident lookup by an exact employee e-mail or by an opaque company key
--    from the anomaly list, delegating to the existing audited target lookup.
-- 3. platform_admin_live(): the 0065 counts plus a 60-minute denial series,
--    top denial sources (company key only) and lockdown state. Read logging is
--    throttled to once per 10 minutes per operator so polling does not flood
--    the audit chain; the first view of every window is still recorded.
begin;

create table app.platform_lockdown_events (
  id bigint generated always as identity primary key,
  action text not null check (action in ('placed','released')),
  reason_code text not null check (reason_code in (
    'suspected_account_takeover','suspected_data_exposure','malicious_activity','customer_request',
    'threat_contained','identity_verified','false_positive'
  )),
  incident_reference text not null check (
    incident_reference = upper(btrim(incident_reference))
    and incident_reference ~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
  ),
  sessions_revoked boolean not null default false,
  notice_id bigint references app.platform_notices(id) on delete restrict,
  actor_id uuid not null references auth.users(id) on delete restrict,
  occurred_at timestamptz not null default clock_timestamp()
);
alter table app.platform_lockdown_events enable row level security;
revoke all on app.platform_lockdown_events from public, anon, authenticated, service_role;
revoke all on sequence app.platform_lockdown_events_id_seq from public, anon, authenticated, service_role;
create trigger immutable before update or delete or truncate
  on app.platform_lockdown_events for each statement
  execute function app.reject_mutation();
comment on table app.platform_lockdown_events is
  'Append-only platform-wide emergency stop history. Only the MFA platform-admin RPC may append.';

create function app.platform_lockdown_active() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((
    select event.action='placed' from app.platform_lockdown_events event order by event.id desc limit 1
  ), false)
$$;

create function app.company_hold_placed(p_company_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((
    select event.action='placed'
    from app.company_security_hold_events event
    where event.company_id=p_company_id
    order by event.id desc
    limit 1
  ),false)
$$;

create or replace function app.company_security_hold_active(p_company_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select app.platform_lockdown_active() or app.company_hold_placed(p_company_id)
$$;
revoke all on function app.platform_lockdown_active(), app.company_hold_placed(uuid), app.company_security_hold_active(uuid)
  from public, anon, authenticated, service_role;

-- 0060 body; the state check now reads the company's own hold, not the lockdown.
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
  if p_company_id is null or p_hold_active is null or p_confirmed is not true or p_reason_code is null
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

  current_hold:=app.company_hold_placed(target.id);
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

create function public.platform_admin_set_lockdown(
  p_active boolean,
  p_reason_code text,
  p_incident_reference text,
  p_notice text,
  p_revoke_sessions boolean,
  p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  normalized_reference text := upper(btrim(coalesce(p_incident_reference,'')));
  message text := btrim(regexp_replace(coalesce(p_notice,''), '\s+', ' ', 'g'));
  revoke_sessions boolean := p_active is true and p_revoke_sessions is true;
  published app.platform_notices;
  changed_at timestamptz := clock_timestamp();
  cut_off integer := 0;
begin
  if p_active is null or p_confirmed is not true or p_reason_code is null
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or (p_active and (
       p_reason_code not in ('suspected_account_takeover','suspected_data_exposure','malicious_activity','customer_request')
       or char_length(message) not between 5 and 200 or message ~ '[[:cntrl:]]'
     ))
     or (not p_active and p_reason_code not in ('threat_contained','identity_verified','false_positive','customer_request')) then
    raise exception 'invalid_lockdown_change' using errcode = '22023';
  end if;
  if not app.platform_admin_rate_allowed(actor,'platform_incident_change',12,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  perform pg_advisory_xact_lock(7066001);
  if app.platform_lockdown_active() = p_active then
    raise exception 'incident_state_unchanged' using errcode = '22023';
  end if;

  if p_active then
    -- Customers see why they are stopped: the stop always carries a notice.
    perform pg_advisory_xact_lock(7065002);
    update app.platform_notices set cleared_at=changed_at, cleared_by=actor where cleared_at is null;
    insert into app.platform_notices(message,tone,created_by) values(message,'warning',actor)
    returning * into published;
    if revoke_sessions then
      insert into app.session_access_cutoffs(user_id,blocked_at) select id,changed_at from public.users;
      get diagnostics cut_off = row_count;
    end if;
  else
    -- Close the stop's own notice if nobody replaced it in the meantime.
    perform pg_advisory_xact_lock(7065002);
    update app.platform_notices notice set cleared_at=changed_at, cleared_by=actor
    where notice.cleared_at is null and notice.id = (
      select event.notice_id from app.platform_lockdown_events event
      where event.action='placed' order by event.id desc limit 1
    );
  end if;

  insert into app.platform_lockdown_events(action,reason_code,incident_reference,sessions_revoked,notice_id,actor_id,occurred_at)
  values(case when p_active then 'placed' else 'released' end,p_reason_code,normalized_reference,revoke_sessions,published.id,actor,changed_at);

  perform app.security_log(
    case when p_active then 'platform.lockdown_placed' else 'platform.lockdown_released' end,null,null,
    jsonb_build_object('reasonCode',p_reason_code,'incidentReference',normalized_reference,
      'sessionsRevoked',revoke_sessions,'accountsCutOff',cut_off)
  );
  if p_active then
    perform app.security_log('platform.notice_published',null,null,jsonb_build_object(
      'noticeId',published.id,'tone','warning','endsAt',null,'message',published.message));
  end if;
  return jsonb_build_object('active',p_active,'changedAt',changed_at,'reasonCode',p_reason_code,
    'incidentReference',normalized_reference,'sessionsRevoked',revoke_sessions);
end $$;
revoke all on function public.platform_admin_set_lockdown(boolean,text,text,text,boolean,boolean) from public, anon, service_role;
grant execute on function public.platform_admin_set_lockdown(boolean,text,text,text,boolean,boolean) to authenticated;

-- Exact e-mail (support call: "this employee's account was taken over") or the
-- opaque company key from the anomaly list. Identity is only returned by the
-- existing audited, rate-limited target lookup, with the same incident number.
create function public.platform_admin_incident_lookup(
  p_kind text,
  p_value text,
  p_incident_reference text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  normalized_reference text := upper(btrim(coalesce(p_incident_reference,'')));
  needle text := lower(btrim(coalesce(p_value,'')));
  number text;
begin
  if p_kind is null or p_kind not in ('email','company')
     or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or (p_kind='email' and (char_length(needle) > 254 or needle !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
     or (p_kind='company' and needle !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'invalid_incident_target' using errcode = '22023';
  end if;

  if p_kind='email' then
    select company.business_registration_number into number
    from public.users member join public.companies company on company.id=member.company_id
    where lower(member.email)=needle and company.company_type in ('supplier','buyer');
  else
    select company.business_registration_number into number
    from public.companies company
    where company.id=needle::uuid and company.company_type in ('supplier','buyer');
  end if;

  if number is null then
    if not app.platform_admin_rate_allowed(actor,'platform_incident_lookup',30,null) then
      return jsonb_build_object('error','RATE_LIMITED');
    end if;
    perform app.security_log('platform.incident_target_missed',actor,null,jsonb_build_object(
      'purpose','incident_response','incidentReference',normalized_reference,'lookup',p_kind));
    return null;
  end if;
  perform app.security_log('platform.incident_target_resolved',actor,null,jsonb_build_object(
    'incidentReference',normalized_reference,'lookup',p_kind));
  return public.platform_admin_incident_target(number,normalized_reference);
end $$;
revoke all on function public.platform_admin_incident_lookup(text,text,text) from public, anon, service_role;
grant execute on function public.platform_admin_incident_lookup(text,text,text) to authenticated;

drop index app.security_events_platform_changes;
create index security_events_platform_changes on app.security_events(id desc)
where action in (
  'platform.company_access_suspended','platform.company_access_restored',
  'platform.customer_user_suspended','platform.customer_user_restored',
  'platform.customer_sessions_blocked','platform.admin_access_changed',
  'platform.incident_target_read','platform.notice_published','platform.notice_cleared',
  'platform.lockdown_placed','platform.lockdown_released'
);
create index security_events_request_failures on app.security_events(occurred_at desc)
where action in ('request.denied','request.rate_limited');
create index security_events_live_reads on app.security_events(actor_id, occurred_at desc)
where action = 'platform.live_read';

-- 0065 dashboard body, shared by the dashboard and the live endpoint.
create function app.platform_usage_snapshot() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  first_day date := today - 29;
  first_instant timestamptz := (today - 29)::timestamp at time zone 'Asia/Seoul';
  totals jsonb;
  activity jsonb;
  daily jsonb;
  pages jsonb;
  verification jsonb;
  actions jsonb;
begin
  select jsonb_build_object(
    'companies', count(*)::integer,
    'supplierCompanies', (count(*) filter (where c.company_type::text = 'supplier'))::integer,
    'buyerCompanies', (count(*) filter (where c.company_type::text = 'buyer'))::integer,
    'verifiedCompanies', (count(*) filter (where c.business_verified_at is not null))::integer,
    'users', (select count(*)::integer from public.users u join public.companies uc on uc.id = u.company_id
      where uc.company_type::text in ('supplier','buyer')),
    'activeAccounts', (select count(*)::integer from public.users u join public.companies uc on uc.id = u.company_id
      where uc.company_type::text in ('supplier','buyer') and u.is_active),
    'pendingInvitations', (select count(*)::integer from public.user_invitations i
      where i.accepted_at is null and i.revoked_at is null and i.expires_at > clock_timestamp()),
    'transactions', (select count(*)::integer from app.ledger_events e where e.reason_code = 'initial')
  ) into totals
  from public.companies c
  where c.company_type::text in ('supplier','buyer');

  select jsonb_build_object(
    'today', (count(distinct a.user_id) filter (where a.day = today))::integer,
    'last7Days', (count(distinct a.user_id) filter (where a.day > today - 7))::integer,
    'last30Days', count(distinct a.user_id)::integer,
    'supplierLast7Days', (count(distinct a.user_id) filter (where a.day > today - 7 and c.company_type::text = 'supplier'))::integer,
    'buyerLast7Days', (count(distinct a.user_id) filter (where a.day > today - 7 and c.company_type::text = 'buyer'))::integer
  ) into activity
  from app.user_activity_days a
  left join public.users u on u.id = a.user_id
  left join public.companies c on c.id = u.company_id
  where a.day >= first_day;

  with days as (
    select generate_series(first_day::timestamp, today::timestamp, interval '1 day')::date as day
  ), traffic as (
    select t.day, sum(t.page_views)::integer as views from app.site_traffic_days t
    where t.day >= first_day group by t.day
  ), active as (
    select a.day, count(*)::integer as users, sum(a.sessions)::integer as sessions
    from app.user_activity_days a where a.day >= first_day group by a.day
  ), new_users as (
    select (u.created_at at time zone 'Asia/Seoul')::date as day, count(*)::integer as n
    from public.users u where u.created_at >= first_instant group by 1
  ), new_companies as (
    select (c.created_at at time zone 'Asia/Seoul')::date as day, count(*)::integer as n
    from public.companies c
    where c.created_at >= first_instant and c.company_type::text in ('supplier','buyer') group by 1
  ), records as (
    select (e.created_at at time zone 'Asia/Seoul')::date as day, count(*)::integer as n
    from app.ledger_events e where e.created_at >= first_instant and e.reason_code = 'initial' group by 1
  )
  select jsonb_agg(jsonb_build_object(
    'day', d.day,
    'pageViews', coalesce(t.views, 0),
    'visitors', coalesce(v.visitors, 0),
    'activeUsers', coalesce(a.users, 0),
    'signedInVisits', coalesce(a.sessions, 0),
    'newUsers', coalesce(nu.n, 0),
    'newCompanies', coalesce(nc.n, 0),
    'transactions', coalesce(r.n, 0)
  ) order by d.day) into daily
  from days d
  left join traffic t on t.day = d.day
  left join app.site_visit_totals v on v.day = d.day
  left join active a on a.day = d.day
  left join new_users nu on nu.day = d.day
  left join new_companies nc on nc.day = d.day
  left join records r on r.day = d.day;

  select jsonb_build_object(
    'home', coalesce(sum(t.page_views) filter (where t.page_group = 'home'), 0)::integer,
    'auth', coalesce(sum(t.page_views) filter (where t.page_group = 'auth'), 0)::integer,
    'legal', coalesce(sum(t.page_views) filter (where t.page_group = 'legal'), 0)::integer,
    'workspace', coalesce(sum(t.page_views) filter (where t.page_group = 'workspace'), 0)::integer
  ) into pages
  from app.site_traffic_days t where t.day > today - 7;

  select jsonb_build_object(
    'matched', (count(*) filter (where b.outcome::text = 'matched'))::integer,
    'mismatched', (count(*) filter (where b.outcome::text = 'mismatched'))::integer,
    'apiError', (count(*) filter (where b.outcome::text = 'api_error'))::integer
  ) into verification
  from public.business_verification_attempts b
  where b.attempted_at > clock_timestamp() - interval '7 days';

  select coalesce(jsonb_agg(recent.item order by recent.id desc), '[]'::jsonb) into actions
  from (
    select e.id, jsonb_build_object(
      'action', e.action,
      'occurredAt', e.occurred_at,
      'actorName', coalesce(pa.display_name, '이전 운영자'),
      'reasonCode', e.metadata->>'reasonCode',
      'incidentReference', e.metadata->>'incidentReference',
      'active', case when e.action = 'platform.admin_access_changed' then (e.metadata->>'active')::boolean end
    ) as item
    from app.security_events e
    left join app.platform_admins pa on pa.user_id = e.actor_id
    where e.action in (
      'platform.company_access_suspended','platform.company_access_restored',
      'platform.customer_user_suspended','platform.customer_user_restored',
      'platform.customer_sessions_blocked','platform.admin_access_changed',
      'platform.incident_target_read','platform.notice_published','platform.notice_cleared',
      'platform.lockdown_placed','platform.lockdown_released'
    )
    order by e.id desc
    limit 12
  ) recent;

  return jsonb_build_object(
    'generatedAt', clock_timestamp(),
    'today', today,
    'totals', totals,
    'activity', activity,
    'daily', coalesce(daily, '[]'::jsonb),
    'pageViews7d', pages,
    'businessVerification7d', verification,
    'recentAdminActions', actions,
    'notice', public.platform_notice()
  );
end $$;

revoke all on function app.platform_usage_snapshot() from public, anon, authenticated, service_role;

create or replace function public.platform_admin_dashboard() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  result jsonb;
begin
  if not app.platform_admin_rate_allowed(actor,'platform_console',60,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;
  result := app.platform_usage_snapshot();
  perform app.security_log('platform.usage_dashboard_read',actor,null);
  return result;
end $$;

create function public.platform_admin_live() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  checked_at timestamptz := clock_timestamp();
  day_cutoff timestamptz := clock_timestamp() - interval '24 hours';
  window_start timestamptz := date_bin('5 minutes', clock_timestamp(), timestamptz '2000-01-01') - interval '55 minutes';
  totals record;
  recent jsonb;
  sources jsonb;
  lockdown jsonb;
begin
  if not app.platform_admin_rate_allowed(actor,'platform_console',60,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  select
    count(*)::integer as events,
    (count(*) filter (where action='request.denied'))::integer as denied,
    (count(*) filter (where action='request.rate_limited'))::integer as rate_limited
  into totals
  from app.security_events where occurred_at >= day_cutoff;

  select coalesce(jsonb_agg(jsonb_build_object(
    'at', bucket.at,
    'denied', coalesce(counted.denied, 0),
    'rateLimited', coalesce(counted.rate_limited, 0)
  ) order by bucket.at), '[]'::jsonb) into recent
  from (select window_start + step * interval '5 minutes' as at from generate_series(0, 11) step) bucket
  left join (
    select date_bin('5 minutes', event.occurred_at, timestamptz '2000-01-01') as at,
      (count(*) filter (where event.action='request.denied'))::integer as denied,
      (count(*) filter (where event.action='request.rate_limited'))::integer as rate_limited
    from app.security_events event
    where event.occurred_at >= window_start and event.action in ('request.denied','request.rate_limited')
    group by 1
  ) counted on counted.at = bucket.at;

  -- Where failures concentrate: an opaque company key and counts only.
  select coalesce(jsonb_agg(jsonb_build_object(
    'companyKey', source.company_id,
    'denied', source.denied,
    'rateLimited', source.rate_limited,
    'lastAt', source.last_at
  ) order by source.denied + source.rate_limited desc, source.last_at desc), '[]'::jsonb) into sources
  from (
    select coalesce(event.target_company_id, member.company_id) as company_id,
      (count(*) filter (where event.action='request.denied'))::integer as denied,
      (count(*) filter (where event.action='request.rate_limited'))::integer as rate_limited,
      max(event.occurred_at) as last_at
    from app.security_events event
    left join public.users member on member.id = event.actor_id
    where event.occurred_at >= day_cutoff and event.action in ('request.denied','request.rate_limited')
    group by 1
    order by count(*) desc, max(event.occurred_at) desc
    limit 5
  ) source;

  select case when event.action='placed' then jsonb_build_object(
    'since', event.occurred_at,
    'reasonCode', event.reason_code,
    'incidentReference', event.incident_reference,
    'actorName', coalesce(admin.display_name, '이전 운영자'),
    'sessionsRevoked', event.sessions_revoked
  ) end into lockdown
  from app.platform_lockdown_events event
  left join app.platform_admins admin on admin.user_id = event.actor_id
  order by event.id desc limit 1;

  if not exists (
    select 1 from app.security_events
    where action='platform.live_read' and actor_id=actor and occurred_at > checked_at - interval '10 minutes'
  ) then
    perform app.security_log('platform.live_read',actor,null);
  end if;

  return app.platform_usage_snapshot() || jsonb_build_object(
    'lockdown', lockdown,
    'security', jsonb_build_object(
      'events24h', totals.events,
      'denied24h', totals.denied,
      'rateLimited24h', totals.rate_limited,
      'activeHolds', (select count(*)::integer from (
        select distinct on (hold.company_id) hold.action
        from app.company_security_hold_events hold
        order by hold.company_id, hold.id desc
      ) latest where latest.action='placed'),
      'lastEventAt', (select max(occurred_at) from app.security_events),
      'recent', recent,
      'sources', sources
    )
  );
end $$;
revoke all on function public.platform_admin_live() from public, anon, service_role;
grant execute on function public.platform_admin_live() to authenticated;

comment on function public.platform_admin_live() is 'Polled operator dashboard: counts, 60-minute failures, opaque failure sources and lockdown state. Read logging throttled to 10 minutes per operator.';
comment on function public.platform_admin_set_lockdown(boolean,text,text,text,boolean,boolean) is 'Platform-wide emergency stop with mandatory customer notice and optional session cutoff. Audited, rate-limited, MFA operators only.';
commit;
