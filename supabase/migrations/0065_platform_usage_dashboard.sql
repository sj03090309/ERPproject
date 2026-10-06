-- Platform usage dashboard: privacy-preserving visit counts, daily active
-- users, operator notices and a recent operator-action feed.
--
-- Boundaries kept from 0053~0060:
-- - Operators receive counts only. No company name, business number, email,
--   amount or record content leaves these functions.
-- - Visits are counted without cookies. The web server sends a SHA-256 of
--   (IP, user agent); the database mixes it with a random salt that exists for
--   one day only. Raw IPs are never stored, yesterday's salt and fingerprints
--   are deleted on the first visit of a new day, so a visitor is counted once
--   per day but can never be linked across days.
-- - Signed-in activity is recorded inside security_session_touch (real user
--   activity on a valid session), once per session per day. Operators are
--   excluded so the numbers describe customers.
begin;

create table app.site_traffic_days (
  day date not null,
  page_group text not null check (page_group in ('home','auth','legal','workspace')),
  page_views integer not null default 0 check (page_views >= 0),
  primary key (day, page_group)
);
create table app.site_visit_totals (
  day date primary key,
  visitors integer not null default 0 check (visitors >= 0)
);
create table app.site_visit_salts (
  day date primary key,
  salt bytea not null check (octet_length(salt) = 32)
);
create table app.site_visitor_days (
  day date not null,
  visitor_hash text not null check (visitor_hash ~ '^[0-9a-f]{64}$'),
  primary key (day, visitor_hash)
);
create table app.user_activity_days (
  day date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  sessions integer not null default 1 check (sessions between 1 and 1000000),
  primary key (day, user_id)
);
create index user_activity_days_user on app.user_activity_days(user_id);

create table app.platform_notices (
  id bigint generated always as identity primary key,
  message text not null check (char_length(message) between 5 and 200 and message !~ '[[:cntrl:]]'),
  tone text not null check (tone in ('info','warning')),
  starts_at timestamptz not null default clock_timestamp(),
  ends_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  cleared_at timestamptz,
  cleared_by uuid references auth.users(id) on delete restrict,
  check (ends_at is null or ends_at > starts_at),
  check ((cleared_at is null) = (cleared_by is null))
);
-- At most one notice is open; publishing closes the previous one first.
create unique index platform_notices_one_open on app.platform_notices((true)) where cleared_at is null;

alter table app.site_traffic_days enable row level security;
alter table app.site_visit_totals enable row level security;
alter table app.site_visit_salts enable row level security;
alter table app.site_visitor_days enable row level security;
alter table app.user_activity_days enable row level security;
alter table app.platform_notices enable row level security;
revoke all on app.site_traffic_days, app.site_visit_totals, app.site_visit_salts,
  app.site_visitor_days, app.user_activity_days, app.platform_notices
  from public, anon, authenticated, service_role;

create index if not exists ledger_events_created_at on app.ledger_events(created_at);
-- The operator feed reads a handful of rare actions out of a chain where
-- every read is also logged; keep it an index range, not a table scan.
create index security_events_platform_changes on app.security_events(id desc)
where action in (
  'platform.company_access_suspended','platform.company_access_restored',
  'platform.customer_user_suspended','platform.customer_user_restored',
  'platform.customer_sessions_blocked','platform.admin_access_changed',
  'platform.incident_target_read','platform.notice_published','platform.notice_cleared'
);

-- Called by the web server (/api/visit) with the publishable key. Inflating
-- counts needs no account, so storage stays bounded: page views are a fixed
-- set of counters, and fingerprints exist for today only with a daily cap.
create function public.record_site_visit(p_page_group text, p_fingerprint text) returns void
language plpgsql security definer set search_path='' as $$
declare
  today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  day_salt bytea;
  added integer := 0;
begin
  if p_page_group is null or p_page_group not in ('home','auth','legal','workspace')
     or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_site_visit' using errcode = '22023';
  end if;

  select salt into day_salt from app.site_visit_salts where day = today;
  if day_salt is null then
    perform pg_advisory_xact_lock(7065001);
    select salt into day_salt from app.site_visit_salts where day = today;
    if day_salt is null then
      day_salt := decode(replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''), 'hex');
      insert into app.site_visit_salts(day, salt) values (today, day_salt);
      delete from app.site_visit_salts where day < today;
      delete from app.site_visitor_days where day < today;
      delete from app.site_traffic_days where day < today - 400;
      delete from app.site_visit_totals where day < today - 400;
      delete from app.user_activity_days where day < today - 90;
    end if;
  end if;

  insert into app.site_traffic_days(day, page_group, page_views) values (today, p_page_group, 1)
  on conflict (day, page_group) do update
    set page_views = app.site_traffic_days.page_views + 1
    where app.site_traffic_days.page_views < 2000000000;

  if coalesce((select visitors from app.site_visit_totals where day = today), 0) < 50000 then
    insert into app.site_visitor_days(day, visitor_hash)
    values (today, encode(sha256(day_salt || convert_to(p_fingerprint, 'UTF8')), 'hex'))
    on conflict do nothing;
    get diagnostics added = row_count;
    if added > 0 then
      insert into app.site_visit_totals(day, visitors) values (today, 1)
      on conflict (day) do update set visitors = app.site_visit_totals.visitors + 1;
    end if;
  end if;
end $$;
revoke all on function public.record_site_visit(text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_site_visit(text, text) to anon;

-- 0062 body, plus one activity row per session per Korean calendar day.
create or replace function public.security_session_touch() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  session_key text := auth.jwt()->>'session_id';
  auth_session auth.sessions%rowtype;
  activity app.session_activity%rowtype;
  checked_at timestamptz := clock_timestamp();
  absolute_limit interval;
  idle_limit interval;
  is_operator boolean;
  first_touch_today boolean;
  today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
begin
  if actor is null or session_key is null or
     session_key !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return jsonb_build_object('active',false);
  end if;
  select * into auth_session from auth.sessions
    where id=session_key::uuid and user_id=actor;
  if not found then return jsonb_build_object('active',false); end if;
  is_operator := exists(select 1 from app.platform_admins where user_id=actor);
  if is_operator then
    absolute_limit := interval '4 hours';
    idle_limit := interval '15 minutes';
  else
    absolute_limit := interval '8 hours';
    idle_limit := interval '30 minutes';
  end if;
  if auth_session.created_at + absolute_limit <= checked_at or exists(
    select 1 from app.session_access_cutoffs
    where user_id=actor and blocked_at >= auth_session.created_at
  ) then return jsonb_build_object('active',false); end if;

  select * into activity from app.session_activity where session_id=auth_session.id for update;
  if not found then
    if auth_session.created_at + interval '2 minutes' <= checked_at then
      return jsonb_build_object('active',false);
    end if;
    insert into app.session_activity(session_id,user_id,last_active_at)
      values(auth_session.id,actor,checked_at);
    first_touch_today := true;
  else
    if activity.user_id <> actor or activity.last_active_at + idle_limit <= checked_at then
      return jsonb_build_object('active',false);
    end if;
    update app.session_activity set last_active_at=checked_at where session_id=auth_session.id;
    first_touch_today := (activity.last_active_at at time zone 'Asia/Seoul')::date < today;
  end if;

  if first_touch_today and not is_operator then
    insert into app.user_activity_days(day,user_id,sessions) values(today,actor,1)
    on conflict(day,user_id) do update set sessions=least(app.user_activity_days.sessions+1,1000000);
  end if;

  return jsonb_build_object(
    'active',true,
    'serverNow',checked_at,
    'idleExpiresAt',checked_at+idle_limit,
    'absoluteExpiresAt',auth_session.created_at+absolute_limit
  );
exception when invalid_text_representation then return jsonb_build_object('active',false);
end $$;
revoke all on function public.security_session_touch() from public,anon,service_role;
grant execute on function public.security_session_touch() to authenticated;

-- Readable by everyone, including the login screen: operator-written text only.
create function public.platform_notice() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',id,'message',message,'tone',tone,'startsAt',starts_at,'endsAt',ends_at)
  from app.platform_notices
  where cleared_at is null and starts_at <= clock_timestamp()
    and (ends_at is null or ends_at > clock_timestamp())
  order by id desc limit 1
$$;
revoke all on function public.platform_notice() from public, anon, authenticated, service_role;
grant execute on function public.platform_notice() to anon, authenticated;

create function public.platform_admin_publish_notice(
  p_message text,
  p_tone text,
  p_ends_at timestamptz,
  p_confirmed boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  normalized text := btrim(regexp_replace(coalesce(p_message,''), '\s+', ' ', 'g'));
  published app.platform_notices;
begin
  if p_confirmed is distinct from true
     or char_length(normalized) not between 5 and 200
     or normalized ~ '[[:cntrl:]]'
     or p_tone is null or p_tone not in ('info','warning')
     or (p_ends_at is not null and (p_ends_at < clock_timestamp() + interval '5 minutes'
       or p_ends_at > clock_timestamp() + interval '30 days')) then
    raise exception 'invalid_platform_notice' using errcode = '22023';
  end if;
  if not app.platform_admin_rate_allowed(actor,'platform_admin_change',6,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

  perform pg_advisory_xact_lock(7065002);
  update app.platform_notices set cleared_at=clock_timestamp(), cleared_by=actor where cleared_at is null;
  insert into app.platform_notices(message,tone,ends_at,created_by)
  values(normalized,p_tone,p_ends_at,actor)
  returning * into published;
  perform app.security_log('platform.notice_published',null,null,jsonb_build_object(
    'noticeId',published.id,'tone',published.tone,'endsAt',published.ends_at,'message',published.message
  ));
  return jsonb_build_object('id',published.id,'message',published.message,'tone',published.tone,
    'startsAt',published.starts_at,'endsAt',published.ends_at);
end $$;
revoke all on function public.platform_admin_publish_notice(text,text,timestamptz,boolean) from public, anon, service_role;
grant execute on function public.platform_admin_publish_notice(text,text,timestamptz,boolean) to authenticated;

create function public.platform_admin_clear_notice(p_confirmed boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
  closed bigint;
begin
  if p_confirmed is distinct from true then
    raise exception 'invalid_platform_notice' using errcode = '22023';
  end if;
  if not app.platform_admin_rate_allowed(actor,'platform_admin_change',6,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;
  perform pg_advisory_xact_lock(7065002);
  update app.platform_notices set cleared_at=clock_timestamp(), cleared_by=actor
  where cleared_at is null returning id into closed;
  if closed is not null then
    perform app.security_log('platform.notice_cleared',null,null,jsonb_build_object('noticeId',closed));
  end if;
  return jsonb_build_object('cleared',closed is not null);
end $$;
revoke all on function public.platform_admin_clear_notice(boolean) from public, anon, service_role;
grant execute on function public.platform_admin_clear_notice(boolean) to authenticated;

create function public.platform_admin_dashboard() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := app.require_platform_admin();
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
  if not app.platform_admin_rate_allowed(actor,'platform_console',60,null) then
    return jsonb_build_object('error','RATE_LIMITED');
  end if;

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
      'platform.incident_target_read','platform.notice_published','platform.notice_cleared'
    )
    order by e.id desc
    limit 12
  ) recent;

  perform app.security_log('platform.usage_dashboard_read',actor,null);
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
revoke all on function public.platform_admin_dashboard() from public, anon, service_role;
grant execute on function public.platform_admin_dashboard() to authenticated;

comment on table app.site_visitor_days is 'Today''s salted visitor fingerprints only. Deleted with the salt on the next day; never linkable across days.';
comment on table app.user_activity_days is 'One row per customer user per active Korean calendar day (90-day retention). Operators read counts only.';
comment on function public.record_site_visit(text,text) is 'Cookie-free page view and daily unique visitor counter. Raw IP is never stored.';
comment on function public.platform_admin_dashboard() is 'Counts-only usage dashboard for MFA-bound platform operators. No customer identifiers or amounts.';
commit;
