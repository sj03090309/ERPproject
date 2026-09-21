-- NOT A MIGRATION. Destructive, operator-controlled final cleanup only.
-- Run docs/security/MIGRATION.md first. No application role may run this file.
-- In the same owner session, set app.legacy_purge_ticket and
-- app.legacy_restore_verified to an approved ticket ID and 'yes'.
begin;
lock table public.items, public.partners, public.inventory_transactions,
  public.delivery_confirmations, public.tax_invoices, public.data_hashes,
  public.access_requests, public.evidence_transfers in access exclusive mode;

do $$ begin
  if coalesce(current_setting('app.legacy_purge_ticket',true),'') !~ '^[A-Z][A-Z0-9_-]{2,63}$'
    or current_setting('app.legacy_restore_verified',true) is distinct from 'yes' then
    raise exception 'An approved change ticket and independent restore verification are required';
  end if;
  if exists(
    select 1 from (
      select company_id from public.items union select company_id from public.partners
      union select company_id from public.inventory_transactions union select company_id from public.tax_invoices
      union select company_id from public.data_hashes
    ) c where not exists(select 1 from app.legacy_receipts r join app.legacy_exports e on e.id=r.export_id
      where r.company_id=c.company_id and e.payload_hash=encode(sha256(convert_to(app.legacy_snapshot(c.company_id)::text,'UTF8')),'hex'))
  ) then raise exception 'Some companies do not have a verified backup receipt'; end if;
  if exists(select 1 from storage.objects where bucket_id in ('evidence','transfers')) then
    raise exception 'Export and remove all legacy objects through the Storage API first (including orphan objects)';
  end if;
end $$;

-- Preserve the old ledger's permitted metadata and original confirmation lineage.
-- Detailed exports are on company devices; the server only retains this minimum.
create table app.legacy_lineage as
select it.id,it.company_id as supplier_id,p.business_registration_number as buyer_number,
  it.amount,it.transaction_date,(it.transaction_date+p.payment_term_days)::date as due_on,
  it.created_by,it.created_at,dc.status as confirmation_status,
  (select a.actor_id from public.audit_logs a where a.target_id=dc.id::text
    and a.action='delivery.confirmed' order by a.id desc limit 1) as confirmed_by,dc.confirmed_at,
  coalesce((select jsonb_agg(jsonb_build_object('hash',h.hash_value,'created_at',h.created_at,'created_by',h.created_by))
    from public.data_hashes h where h.source_type='inventory_transaction' and h.source_id=it.id),'[]'::jsonb) as evidence_hashes
from public.inventory_transactions it left join public.partners p on p.id=it.partner_id
left join public.delivery_confirmations dc on dc.inventory_transaction_id=it.id
where it.transaction_type='outbound';
alter table app.legacy_lineage add primary key(id);
alter table app.legacy_lineage enable row level security;
revoke all on app.legacy_lineage from public,anon,authenticated,service_role;
create trigger immutable before update or delete or truncate on app.legacy_lineage
  for each statement execute function app.reject_mutation();

select app.security_log('legacy.purged',null,null,jsonb_build_object(
  'ticket',current_setting('app.legacy_purge_ticket'),
  'minimal_records',(select count(*) from app.legacy_lineage)));
select cron.unschedule(jobid) from cron.job where jobname='expire-access-requests';
drop policy if exists evidence_legacy_export on storage.objects;

-- CASCADE removes old views/RPC return types, not the new app ledger or audit log.
-- This exact script is exercised against the full migration chain in tests.
drop table public.evidence_transfers, public.access_requests, public.data_hashes,
  public.tax_invoice_matches, public.tax_invoices, public.delivery_confirmations,
  public.inventory_transactions, public.partners, public.items cascade;
commit;
