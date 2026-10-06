-- Account recovery must end the member's Auth sessions, not only block them in
-- the app. Verified on the test project (scripts/verify-account-recovery.mjs):
-- deleting a verified factor through the Auth admin API left the previous
-- refresh token usable. The app-level cutoff already blocked business data;
-- this also removes the sessions (and with them the refresh tokens) the same
-- way sign-out does.
begin;

create or replace function public.platform_ops_account_recovery(
  p_user_id uuid,
  p_incident_reference text,
  p_factors_removed integer,
  p_password_reset_sent boolean,
  p_apply boolean
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  normalized_reference text := upper(btrim(coalesce(p_incident_reference,'')));
  member public.users;
  changed_at timestamptz := clock_timestamp();
  ended integer := 0;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_user_id is null or p_apply is null or normalized_reference !~ '^[A-Z0-9][A-Z0-9._/-]{2,63}$'
     or coalesce(p_factors_removed, -1) not between 0 and 50 then
    raise exception 'invalid_account_recovery' using errcode = '22023';
  end if;
  select * into member from public.users where id = p_user_id;
  if not found then raise exception 'incident_user_not_found' using errcode = '22023'; end if;
  if not p_apply then
    return jsonb_build_object('userId', member.id, 'email', app.mask_email(member.email),
      'companyName', (select app.mask_company_name(name) from public.companies where id = member.company_id));
  end if;
  insert into app.session_access_cutoffs(user_id, blocked_at) values (member.id, changed_at);
  -- Removing the Auth sessions is what sign-out does; their refresh tokens go with them.
  delete from auth.sessions where user_id = member.id;
  get diagnostics ended = row_count;
  perform app.security_log('platform.member_mfa_reset', member.id, member.company_id, jsonb_build_object(
    'incidentReference', normalized_reference, 'factorsRemoved', p_factors_removed,
    'passwordResetSent', coalesce(p_password_reset_sent, false), 'authSessionsEnded', ended, 'via', 'ops-cli'));
  return jsonb_build_object('userId', member.id, 'sessionsCutAt', changed_at, 'authSessionsEnded', ended);
end $$;
revoke all on function public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean) from public, anon, authenticated;
grant execute on function public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean) to service_role;
commit;
