-- The initial page needs recent records and their decisions, not every
-- historical decision or the retired bank disclosure table.
begin;
create index if not exists ledger_events_supplier_recent on app.ledger_events(supplier_id,created_at desc,id desc);
create index if not exists ledger_events_buyer_recent on app.ledger_events(buyer_id,created_at desc,id desc);

create or replace function public.secure_workspace(p_operation text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; actor uuid; n integer; w timestamptz; result jsonb;
begin
  if p_operation in ('grant','revoke','read_grant','export_grant') or exists(
    select 1 from public.users u join public.companies c on c.id=u.company_id
      where u.id=auth.uid() and c.company_type='financial_institution'
  ) then return jsonb_build_object('error','FEATURE_RETIRED'); end if;
  if p_operation is distinct from 'state' then
    if p_operation='member_access' then
      c:=app.require_active_session();
      perform 1 from public.companies where id=c for update;
      -- Another administrator may have removed this actor while it waited.
      c:=app.require_active_session();
      if not app.is_admin() then raise exception 'admin_required' using errcode='42501'; end if;
    end if;
    return public.secure_workspace_legacy(p_operation,p_payload);
  end if;
  c:=app.require_active_session(); actor:=auth.uid();
  if p_payload is distinct from '{}'::jsonb then
    raise exception 'invalid_payload' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,70444));
  c:=app.require_active_session(); w:=date_trunc('minute',clock_timestamp());
  insert into app.rate_windows values(actor,'workspace',w,1)
    on conflict(actor_id,bucket,window_start) do update set count=app.rate_windows.count+1 returning count into n;
  if n>120 then
    if n=121 then perform app.security_log('request.rate_limited',null,c); end if;
    return jsonb_build_object('error','RATE_LIMITED');
  end if;
  delete from app.rate_windows where actor_id=actor and window_start<w-interval '1 day';
  with recent as materialized (
    select * from app.ledger_events where supplier_id=c or buyer_id=c
      order by created_at desc,id desc limit 1001
  ), visible as materialized (
    select * from recent order by created_at desc,id desc limit 1000
  ) select jsonb_build_object(
    'events',coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('amount',e.amount::text)
      order by e.created_at desc,e.id desc) from visible e),'[]'::jsonb),
    'decisions',coalesce((select jsonb_agg(d order by d.decided_at,d.event_id)
      from app.ledger_decisions d join visible e on e.id=d.event_id),'[]'::jsonb),
    'truncated',(select count(*)>1000 from recent)
  ) into result;
  perform app.security_log('workspace.read',null,c);
  return result;
end $$;
revoke all on function public.secure_workspace(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.secure_workspace(text,jsonb) to napum_gateway;
commit;
