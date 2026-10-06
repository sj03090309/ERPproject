-- Keep the 90-day retention of per-user activity days even on days with no web
-- visit (0065 pruned only on the first web visit of a day; iOS-only usage
-- never reached that path). Same body as 0065 plus an indexed range delete on
-- the first activity of each session per day.
begin;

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
  if first_touch_today then
    -- 90-day retention promised in the privacy policy, independent of web visits (iOS-only days included).
    delete from app.user_activity_days where day < today - 90;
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
commit;
