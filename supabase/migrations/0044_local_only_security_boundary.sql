-- Local-only ERP boundary. This migration QUARANTINES existing ERP data; it does
-- not destroy it. See docs/security/MIGRATION.md before production rollout.
-- The only new business-data API is secure_workspace, with fixed field lists.

alter table public.users add column is_active boolean not null default true;

create or replace function app.current_company_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select company_id from public.users
  where id = auth.uid() and is_active and coalesce(auth.jwt()->>'aal', '') = 'aal2'
$$;
create or replace function app.current_user_role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select role from public.users where id = auth.uid() and company_id = app.current_company_id()
$$;
create or replace function app.current_company_type() returns public.company_type
language sql stable security definer set search_path = '' as $$
  select company_type from public.companies where id = app.current_company_id()
$$;

-- No old REST/RPC can receive detail, quantities, prices or original files.
revoke all on all routines in schema public from public, anon, authenticated, service_role;
revoke all on public.items, public.partners, public.inventory_transactions,
  public.delivery_confirmations, public.inventory_balances, public.receivable_summary,
  public.data_hashes, public.access_requests, public.evidence_transfers,
  public.tax_invoices, public.tax_invoice_matches from public, anon, authenticated, service_role;
revoke insert, update, delete, truncate on public.users, public.companies,
  public.audit_logs, public.user_invitations from public, anon, authenticated, service_role;
drop policy if exists audit_logs_insert_self on public.audit_logs;
revoke all on function app.write_audit_log(public.audit_action,text,text,uuid,jsonb,inet,text)
  from public, anon, authenticated, service_role;
-- Existing trusted functions still use this internal logger as the owner.
alter function public.invite_user(text,public.user_role,inet,text) security definer;
-- This routine used to rely on invoker RLS. Replacing that access with a
-- definer requires explicit tenant AND administrator checks before the write.
create or replace function public.revoke_invitation(
  p_invitation_id uuid,p_ip_address inet default null,p_user_agent text default null
) returns public.user_invitations
language plpgsql security definer set search_path='' as $$
declare c uuid:=app.current_company_id(); result public.user_invitations;
begin
  if c is null or not app.is_admin() then
    raise exception 'admin_required' using errcode='42501';
  end if;
  update public.user_invitations set revoked_at=clock_timestamp()
    where id=p_invitation_id and company_id=c and accepted_at is null and revoked_at is null
    returning * into result;
  if not found then raise exception 'invitation_not_found' using errcode='42501'; end if;
  perform app.write_audit_log('user.invitation_revoked','user_invitations',result.id::text,
    c,'{}'::jsonb,p_ip_address,p_user_agent);
  return result;
end $$;

-- Explicit onboarding/member-management allowlist. Everything else stays closed.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as signature from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname = any(array[
      'bootstrap_company_and_owner','record_business_verification_attempt',
      'get_my_invitations','accept_invitation','invite_user','revoke_invitation',
      'notification_delivery_enabled'])
  loop execute format('grant execute on function %s to authenticated', f.signature); end loop;
end $$;

drop policy if exists evidence_insert_own_tenant on storage.objects;
drop policy if exists evidence_select_own_tenant on storage.objects;
drop policy if exists transfers_insert_sender on storage.objects;
drop policy if exists transfers_select_recipient on storage.objects;
-- Export-only access to EXISTING ciphertext for migration, never new uploads.
create policy evidence_legacy_export on storage.objects for select to authenticated
  using (bucket_id='evidence' and app.is_admin()
    and (storage.foldername(name))[1]=app.current_company_id()::text);

create table app.ledger_events (
  id uuid primary key,
  supplier_id uuid not null references public.companies(id),
  buyer_id uuid not null references public.companies(id),
  supplier_number text not null check (supplier_number ~ '^[0-9]{10}$'),
  buyer_number text not null check (buyer_number ~ '^[0-9]{10}$'),
  amount numeric(24,4) not null check (amount >= 0 and amount < 100000000000000000000),
  delivered_on date not null,
  due_on date not null check (due_on >= delivered_on),
  previous_id uuid unique references app.ledger_events(id),
  reason_code text not null check (reason_code in ('initial','correction','cancellation')),
  document_hash text not null check (document_hash ~ '^[0-9a-f]{64}$'),
  evidence_hashes jsonb not null default '[]'::jsonb,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  event_hash text not null,
  check (supplier_id <> buyer_id),
  check ((previous_id is null) = (reason_code='initial')),
  check (reason_code <> 'cancellation' or amount=0)
);
create index ledger_supplier on app.ledger_events(supplier_id, created_at);
create index ledger_buyer on app.ledger_events(buyer_id, created_at);
create table app.ledger_decisions (
  event_id uuid primary key references app.ledger_events(id),
  company_id uuid not null references public.companies(id),
  actor_id uuid not null,
  decision text not null check (decision in ('confirmed','disputed')),
  reason_code text not null check (reason_code in ('accepted','amount','date','not_received','other')),
  decided_at timestamptz not null default clock_timestamp(),
  event_hash text not null
);
-- Financial institution identity requires operator due diligence, not self-signup.
create table app.approved_institutions (
  company_id uuid primary key references public.companies(id),
  reviewed_at timestamptz not null default now(),
  review_reference text not null check (length(btrim(review_reference))>0)
);
create table app.disclosure_grants (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references app.ledger_events(id),
  supplier_id uuid not null references public.companies(id),
  recipient_id uuid not null references public.companies(id),
  purpose text not null check (purpose='receivable_evidence_review'),
  fields_version text not null default 'minimum-v1',
  consent_version text not null default '2026-09-20',
  granted_by uuid not null,
  granted_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null
);
create table app.disclosure_revocations (
  grant_id uuid primary key references app.disclosure_grants(id),
  revoked_by uuid not null,
  revoked_at timestamptz not null default clock_timestamp()
);
create table app.security_events (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_company_id uuid,
  target_company_id uuid,
  action text not null,
  resource_id uuid,
  metadata jsonb not null default '{}',
  occurred_at timestamptz not null,
  previous_hash text not null,
  canonical_body text not null,
  event_hash text not null
);
create index security_events_actor on app.security_events(actor_company_id,id);
create index security_events_target on app.security_events(target_company_id,id);
create table app.rate_windows (
  actor_id uuid not null, bucket text not null, window_start timestamptz not null,
  count integer not null, primary key(actor_id,bucket,window_start)
);
create table app.legacy_exports (
  id uuid primary key default gen_random_uuid(), company_id uuid not null,
  actor_id uuid not null, payload_hash text not null,
  exported_at timestamptz not null default clock_timestamp()
);
create table app.legacy_receipts (
  export_id uuid primary key references app.legacy_exports(id), company_id uuid not null,
  actor_id uuid not null, backup_hash text not null check(backup_hash ~ '^[0-9a-f]{64}$'),
  acknowledged_at timestamptz not null default clock_timestamp()
);

create function app.reject_mutation() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'immutable_record' using errcode='42501'; end $$;
do $$ declare t text; begin
  foreach t in array array['ledger_events','ledger_decisions','disclosure_grants','disclosure_revocations',
    'security_events','legacy_exports','legacy_receipts'] loop
    execute format('create trigger immutable before update or delete or truncate on app.%I for each statement execute function app.reject_mutation()',t);
    execute format('alter table app.%I enable row level security',t);
  end loop;
end $$;
alter table app.approved_institutions enable row level security;
alter table app.rate_windows enable row level security;
revoke all on all tables in schema app from public,anon,authenticated,service_role;
revoke all on all sequences in schema app from public,anon,authenticated,service_role;

create function app.security_log(p_action text,p_resource uuid default null,
  p_target uuid default null,p_metadata jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare prev text; ts timestamptz:=clock_timestamp(); body jsonb;
begin
  -- Serialize chain append so concurrent writers cannot fork it.
  perform pg_advisory_xact_lock(7044401);
  select event_hash into prev from app.security_events order by id desc limit 1;
  prev:=coalesce(prev,repeat('0',64));
  body:=jsonb_build_object('actor',auth.uid(),'company',app.current_company_id(),
    'target',p_target,'action',p_action,'resource',p_resource,'metadata',p_metadata,'at',ts);
  insert into app.security_events(actor_id,actor_company_id,target_company_id,action,resource_id,
    metadata,occurred_at,previous_hash,canonical_body,event_hash)
  values(auth.uid(),app.current_company_id(),p_target,p_action,p_resource,p_metadata,ts,prev,body::text,
    encode(sha256(convert_to(prev || body::text,'UTF8')),'hex'));
end $$;

create function app.require_active_session() returns uuid
language plpgsql stable security definer set search_path='' as $$
declare c uuid;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode='42501'; end if;
  if coalesce(auth.jwt()->>'aal','')<>'aal2' then raise exception 'mfa_required' using errcode='42501'; end if;
  c:=app.current_company_id();
  if c is null then raise exception 'inactive_or_unprovisioned' using errcode='42501'; end if;
  return c;
end $$;

-- Separate minimal status endpoint lets a suspended user reach the sign-out UI.
create function public.security_session() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('suspended',coalesce((select not is_active from public.users where id=auth.uid()),false))
$$;
revoke all on function public.security_session() from public,anon,service_role;
grant execute on function public.security_session() to authenticated;

create function app.check_payload(p jsonb, allowed text[]) returns void
language plpgsql set search_path='' as $$
begin
  if jsonb_typeof(p)<>'object' or octet_length(p::text)>16384
    or exists(select 1 from jsonb_object_keys(p) k where not(k=any(allowed))) then
    raise exception 'invalid_payload' using errcode='22023';
  end if;
end $$;

create function app.legacy_snapshot(p_company_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare payload jsonb;
begin
    payload:=jsonb_build_object('companyId',p_company_id,'version',1,
      'items',coalesce((select jsonb_agg(x order by id) from public.items x where company_id=p_company_id),'[]'),
      'partners',coalesce((select jsonb_agg(x order by id) from public.partners x where company_id=p_company_id),'[]'),
      'transactions',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('quantity',x.quantity::text,'unit_price',x.unit_price::text,'amount',x.amount::text) order by id) from public.inventory_transactions x where company_id=p_company_id),'[]'),
      'taxInvoices',coalesce((select jsonb_agg(x order by id) from public.tax_invoices x where company_id=p_company_id),'[]'),
      'hashes',coalesce((select jsonb_agg(x order by id) from public.data_hashes x where company_id=p_company_id),'[]'),
      'confirmations',coalesce((select jsonb_agg(x order by x.id) from public.delivery_confirmations x join public.inventory_transactions it on it.id=x.inventory_transaction_id where it.company_id=p_company_id),'[]'));
  return payload;
end $$;
revoke all on function app.legacy_snapshot(uuid) from public,anon,authenticated,service_role;

-- Gateway serializes per-actor calls and counts before doing work. Rate failures
-- return a value (not an exception), so the throttle transaction can commit.
create function public.secure_workspace(p_operation text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  c uuid:=app.require_active_session(); u uuid:=auth.uid();
  n integer; w timestamptz:=date_trunc('minute',clock_timestamp());
  e app.ledger_events; old_event app.ledger_events; g app.disclosure_grants;
  other public.companies; me public.companies; member public.users;
  result jsonb; payload jsonb; previous_hash text:='';
  rid uuid; hours integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(u::text,70444));
  c:=app.require_active_session();
  insert into app.rate_windows values(u,'workspace',w,1)
    on conflict(actor_id,bucket,window_start) do update set count=app.rate_windows.count+1 returning count into n;
  if n>120 then
    if n=121 then perform app.security_log('request.rate_limited',null,c); end if;
    return jsonb_build_object('error','RATE_LIMITED'); end if;
  -- Bounded housekeeping, no personal data in windows beyond an actor identifier.
  delete from app.rate_windows where actor_id=u and window_start < w-interval '1 day';
  select * into me from public.companies where id=c;

  begin
  case p_operation
  when 'state' then
    perform app.check_payload(p_payload,array[]::text[]);
    select jsonb_build_object(
      'events',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('amount',x.amount::text)) from (select * from app.ledger_events
        where supplier_id=c or buyer_id=c order by created_at desc limit 1000) x),'[]'::jsonb),
      'decisions',coalesce((select jsonb_agg(d) from app.ledger_decisions d join app.ledger_events le on le.id=d.event_id
        where le.supplier_id=c or le.buyer_id=c),'[]'::jsonb),
      'grants',coalesce((select jsonb_agg(x) from (select dg.*, exists(select 1 from app.disclosure_revocations r where r.grant_id=dg.id) revoked
        from app.disclosure_grants dg where supplier_id=c or recipient_id=c order by granted_at desc limit 1000) x),'[]'::jsonb)
    ) into result;
    perform app.security_log('workspace.read',null,c);
  when 'record' then
    perform app.check_payload(p_payload,array['id','buyerNumber','amount','deliveredOn','dueOn','previousId','reasonCode','documentHash','evidenceHashes']);
    if me.company_type='financial_institution' then raise exception 'tenant_mismatch' using errcode='42501'; end if;
    if not (p_payload ?& array['id','buyerNumber','amount','deliveredOn','dueOn','reasonCode','documentHash','evidenceHashes'])
      or coalesce(p_payload->>'amount','')!~ '^(0|[1-9][0-9]{0,19})(\.[0-9]{1,4})?$'
      or coalesce(p_payload->>'deliveredOn','') !~ '^\d{4}-\d{2}-\d{2}$'
      or coalesce(p_payload->>'dueOn','') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'invalid_payload' using errcode='22023'; end if;
    if jsonb_typeof(p_payload->'evidenceHashes')<>'array' or jsonb_array_length(p_payload->'evidenceHashes')>20
      or exists(select 1 from jsonb_array_elements_text(p_payload->'evidenceHashes') h where h!~'^[0-9a-f]{64}$') then
      raise exception 'invalid_evidence_hashes' using errcode='22023'; end if;
    select * into other from public.companies where business_registration_number=p_payload->>'buyerNumber'
      and company_type<>'financial_institution' and business_verified_at is not null and id<>c;
    if not found then raise exception 'counterparty_not_verified' using errcode='22023'; end if;
    rid:=(p_payload->>'id')::uuid;
    select * into e from app.ledger_events where id=rid;
    if found then
      -- Idempotency must match every committed field, never just a supplied hash.
      if e.supplier_id=c and e.buyer_id=other.id and e.amount=(p_payload->>'amount')::numeric
        and e.delivered_on=(p_payload->>'deliveredOn')::date and e.due_on=(p_payload->>'dueOn')::date
        and e.previous_id is not distinct from (p_payload->>'previousId')::uuid
        and e.reason_code=p_payload->>'reasonCode' and e.document_hash=p_payload->>'documentHash'
        and e.evidence_hashes=p_payload->'evidenceHashes' then
        perform app.security_log('ledger.replayed',rid,c);
        return to_jsonb(e)||jsonb_build_object('amount',e.amount::text); end if;
      raise exception 'idempotency_conflict' using errcode='23505';
    end if;
    if p_payload->>'previousId' is not null then
      select * into old_event from app.ledger_events where id=(p_payload->>'previousId')::uuid for update;
      if not found or old_event.supplier_id<>c or old_event.buyer_id<>other.id
        or old_event.reason_code='cancellation' then raise exception 'invalid_predecessor' using errcode='42501'; end if;
      if exists(select 1 from app.ledger_events where previous_id=old_event.id) then
        raise exception 'already_superseded' using errcode='23505'; end if;
      previous_hash:=old_event.event_hash;
    end if;
    payload:=jsonb_build_object('id',rid,'supplier',c,'buyer',other.id,
      'supplier_number',me.business_registration_number,'buyer_number',other.business_registration_number,
      'amount',(p_payload->>'amount')::numeric,'delivered_on',(p_payload->>'deliveredOn')::date,
      'due_on',(p_payload->>'dueOn')::date,'previous',(p_payload->>'previousId')::uuid,
      'reason',p_payload->>'reasonCode','document_hash',p_payload->>'documentHash',
      'evidence_hashes',p_payload->'evidenceHashes','actor',u);
    insert into app.ledger_events(id,supplier_id,buyer_id,supplier_number,buyer_number,amount,delivered_on,due_on,
      previous_id,reason_code,document_hash,evidence_hashes,created_by,event_hash)
    values(rid,c,other.id,me.business_registration_number,other.business_registration_number,
      (p_payload->>'amount')::numeric,(p_payload->>'deliveredOn')::date,(p_payload->>'dueOn')::date,
      (p_payload->>'previousId')::uuid,p_payload->>'reasonCode',p_payload->>'documentHash',
      p_payload->'evidenceHashes',u,encode(sha256(convert_to(previous_hash || payload::text,'UTF8')),'hex')) returning * into e;
    perform app.security_log('ledger.recorded',rid,other.id,jsonb_build_object('event_hash',e.event_hash,'previous_id',e.previous_id));
    result:=to_jsonb(e)||jsonb_build_object('amount',e.amount::text);
  when 'decide' then
    perform app.check_payload(p_payload,array['eventId','decision','reasonCode']);
    select * into e from app.ledger_events where id=(p_payload->>'eventId')::uuid for update;
    if not found or e.buyer_id<>c then raise exception 'tenant_mismatch' using errcode='42501'; end if;
    if exists(select 1 from app.ledger_events where previous_id=e.id) then raise exception 'already_superseded' using errcode='23505'; end if;
    if (p_payload->>'decision'='confirmed') is distinct from (p_payload->>'reasonCode'='accepted') then
      raise exception 'invalid_decision' using errcode='22023'; end if;
    insert into app.ledger_decisions(event_id,company_id,actor_id,decision,reason_code,event_hash)
      values(e.id,c,u,p_payload->>'decision',p_payload->>'reasonCode',e.event_hash);
    perform app.security_log('ledger.decided',e.id,e.supplier_id,jsonb_build_object('decision',p_payload->>'decision','event_hash',e.event_hash));
    result:=jsonb_build_object('ok',true);
  when 'grant' then
    perform app.check_payload(p_payload,array['eventId','recipientNumber','hours','consentVersion']);
    if not app.is_admin() then raise exception 'admin_required' using errcode='42501'; end if;
    if p_payload->>'consentVersion' is distinct from '2026-09-20' then raise exception 'consent_required' using errcode='22023'; end if;
    hours:=(p_payload->>'hours')::integer;
    if hours is null or hours<1 or hours>168 then raise exception 'invalid_expiry' using errcode='22023'; end if;
    select * into e from app.ledger_events where id=(p_payload->>'eventId')::uuid for update;
    if not found or e.supplier_id<>c or e.reason_code='cancellation' then raise exception 'tenant_mismatch' using errcode='42501'; end if;
    if exists(select 1 from app.ledger_events where previous_id=e.id)
      or not exists(select 1 from app.ledger_decisions where event_id=e.id and decision='confirmed') then
      raise exception 'confirmed_current_event_required' using errcode='42501'; end if;
    select co.* into other from public.companies co join app.approved_institutions ai on ai.company_id=co.id
      where co.business_registration_number=p_payload->>'recipientNumber' and co.company_type='financial_institution';
    if not found then raise exception 'institution_not_approved' using errcode='42501'; end if;
    insert into app.disclosure_grants(event_id,supplier_id,recipient_id,purpose,granted_by,expires_at)
      values(e.id,c,other.id,'receivable_evidence_review',u,clock_timestamp()+make_interval(hours=>hours)) returning * into g;
    perform app.security_log('disclosure.granted',g.id,other.id,jsonb_build_object('event_id',e.id,'expires_at',g.expires_at,'fields_version',g.fields_version,'consent_version',g.consent_version));
    result:=to_jsonb(g);
  when 'revoke' then
    perform app.check_payload(p_payload,array['grantId']);
    if not app.is_admin() then raise exception 'admin_required' using errcode='42501'; end if;
    select * into g from app.disclosure_grants where id=(p_payload->>'grantId')::uuid for update;
    if not found or g.supplier_id<>c then raise exception 'tenant_mismatch' using errcode='42501'; end if;
    insert into app.disclosure_revocations(grant_id,revoked_by) values(g.id,u) on conflict do nothing;
    perform app.security_log('disclosure.revoked',g.id,g.recipient_id);
    result:=jsonb_build_object('ok',true);
  when 'read_grant', 'export_grant' then
    perform app.check_payload(p_payload,array['grantId']);
    select * into g from app.disclosure_grants where id=(p_payload->>'grantId')::uuid for update;
    if not found or g.recipient_id<>c or g.expires_at<=clock_timestamp()
      or exists(select 1 from app.disclosure_revocations where grant_id=g.id)
      or not exists(select 1 from app.approved_institutions where company_id=c) then
      raise exception 'access_expired_or_denied' using errcode='42501'; end if;
    select * into e from app.ledger_events where id=g.event_id for update;
    if exists(select 1 from app.ledger_events where previous_id=e.id) then raise exception 'already_superseded' using errcode='42501'; end if;
    -- Explicit whitelist; detail, local IDs, quantities, unit prices never exist here.
    select jsonb_build_object('consent',to_jsonb(g),'event',to_jsonb(e)||jsonb_build_object('amount',e.amount::text),
      'confirmation',(select to_jsonb(d) from app.ledger_decisions d where event_id=e.id),
      'lineage', (with recursive history as (
        select * from app.ledger_events where id=e.id
        union all select p.* from app.ledger_events p join history h on h.previous_id=p.id
      ) select jsonb_agg(to_jsonb(h)||jsonb_build_object('amount',h.amount::text) order by h.created_at) from history h)) into result;
    perform app.security_log(case when p_operation='export_grant' then 'disclosure.downloaded' else 'disclosure.read' end,
      g.id,g.supplier_id,jsonb_build_object('event_id',e.id,'event_hash',e.event_hash));
  when 'audit' then
    perform app.check_payload(p_payload,array['beforeId']);
    select coalesce(jsonb_agg(x),'[]'::jsonb) into result from (
      select * from app.security_events where (actor_company_id=c or target_company_id=c)
        and (p_payload->>'beforeId' is null or id<(p_payload->>'beforeId')::bigint)
        order by id desc limit 200) x;
    perform app.security_log('audit.read',null,c);
  when 'members' then
    perform app.check_payload(p_payload,array[]::text[]);
    if not app.is_admin() then raise exception 'admin_required' using errcode='42501'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'email',email,'role',role,'is_active',is_active)),'[]') into result
      from public.users where company_id=c;
    perform app.security_log('members.read',null,c);
  when 'member_access' then
    perform app.check_payload(p_payload,array['userId','role','active']);
    if not app.is_admin() then raise exception 'admin_required' using errcode='42501'; end if;
    -- Company lock prevents concurrent admins disabling/demoting each other.
    perform 1 from public.companies where id=c for update;
    select * into member from public.users where id=(p_payload->>'userId')::uuid and company_id=c for update;
    perform pg_advisory_xact_lock(hashtextextended(coalesce(member.id,u)::text,70444));
    if member.id is null or member.id=u then raise exception 'invalid_member_change' using errcode='42501'; end if;
    if jsonb_typeof(p_payload->'active') is distinct from 'boolean'
      or coalesce(p_payload->>'role','') not in ('admin','staff') then raise exception 'invalid_payload' using errcode='22023'; end if;
    update public.users set role=(p_payload->>'role')::public.user_role,is_active=(p_payload->>'active')::boolean where id=member.id;
    perform app.security_log('member.access_changed',member.id,c,jsonb_build_object('old_role',member.role,'new_role',p_payload->>'role','old_active',member.is_active,'new_active',p_payload->'active'));
    result:=jsonb_build_object('ok',true);
  when 'client_event' then
    perform app.check_payload(p_payload,array['action']);
    if coalesce(p_payload->>'action','') not in ('vault.unlocked','vault.backup','vault.restored','vault.download','session.started','session.ended') then
      raise exception 'invalid_action' using errcode='22023'; end if;
    perform app.security_log('client.reported',null,c,jsonb_build_object('action',p_payload->>'action','attestation','client_reported'));
    result:=jsonb_build_object('ok',true);
  when 'legacy_export' then
    perform app.check_payload(p_payload,array[]::text[]);
    if not app.is_admin() then raise exception 'admin_required' using errcode='42501'; end if;
    payload:=app.legacy_snapshot(c);
    if octet_length(payload::text)>20000000 then raise exception 'operator_export_required' using errcode='54000'; end if;
    previous_hash:=encode(sha256(convert_to(payload::text,'UTF8')),'hex');
    insert into app.legacy_exports(company_id,actor_id,payload_hash) values(c,u,previous_hash) returning id into rid;
    perform app.security_log('legacy.exported',rid,c);
    result:=jsonb_build_object('exportId',rid,'payloadHash',previous_hash,'payload',payload);
  when 'legacy_receipt' then
    perform app.check_payload(p_payload,array['exportId','payloadHash','backupHash']);
    if not app.is_admin() then raise exception 'admin_required' using errcode='42501'; end if;
    if not exists(select 1 from app.legacy_exports where id=(p_payload->>'exportId')::uuid and company_id=c
      and actor_id=u and payload_hash=p_payload->>'payloadHash') then raise exception 'invalid_export_receipt' using errcode='42501'; end if;
    insert into app.legacy_receipts(export_id,company_id,actor_id,backup_hash) values((p_payload->>'exportId')::uuid,c,u,p_payload->>'backupHash') on conflict do nothing;
    perform app.security_log('legacy.backup_acknowledged',(p_payload->>'exportId')::uuid,c);
    result:=jsonb_build_object('ok',true);
  else raise exception 'invalid_operation' using errcode='22023';
  end case;
  return result;
  exception when others then
    perform app.security_log('request.denied',null,c,jsonb_build_object('operation',
      case when p_operation in ('state','record','decide','grant','revoke','read_grant','export_grant','audit','members','member_access','client_event','legacy_export','legacy_receipt') then p_operation else 'unknown' end,
      'sqlstate',sqlstate));
    return jsonb_build_object('error',case
      when sqlerrm in ('counterparty_not_verified','institution_not_approved','confirmed_current_event_required','already_superseded','access_expired_or_denied','admin_required') then sqlerrm
      when sqlstate='23505' then 'CONFLICT'
      when sqlstate='42501' then 'FORBIDDEN'
      else 'INVALID_REQUEST' end);
  end;
end $$;
revoke all on function public.secure_workspace(text,jsonb) from public,anon,service_role;
grant execute on function public.secure_workspace(text,jsonb) to authenticated;
revoke all on function app.security_log(text,uuid,uuid,jsonb),app.require_active_session(),
  app.check_payload(jsonb,text[]),app.reject_mutation() from public,anon,authenticated,service_role;

-- Default-deny applies to future migrations, not just current tables.
alter default privileges in schema public revoke execute on functions from public,anon,authenticated,service_role;
alter default privileges in schema app revoke all on tables from public,anon,authenticated,service_role;
alter default privileges in schema app revoke execute on functions from public,anon,authenticated,service_role;
