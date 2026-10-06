import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFile, readdir } from 'node:fs/promises';

/** Real PostgreSQL engine. Only managed Auth/Storage schemas and external
 * scheduling/email/Vault interfaces are stubbed; SQL/RLS/triggers are real. */
export async function testDatabase({ beforeSecurity = false } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage; create schema extensions;
    create extension pgcrypto with schema extensions;
    create schema vault; create schema net; create schema cron;
    grant usage on schema public,auth,storage to anon,authenticated,service_role;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
    alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
    create table auth.users (
      instance_id uuid,id uuid primary key,aud text,role text,email text,encrypted_password text,
      email_confirmed_at timestamptz,created_at timestamptz,updated_at timestamptz,
      raw_app_meta_data jsonb,raw_user_meta_data jsonb,confirmation_token text,recovery_token text,
      email_change_token_new text,email_change text,email_change_token_current text,email_change_confirm_status integer,
      phone_change text,phone_change_token text,reauthentication_token text,is_sso_user boolean,is_anonymous boolean
    );
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id),created_at timestamptz default clock_timestamp());
    create table auth.mfa_factors(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id),factor_type text not null default 'totp',status text not null default 'unverified',created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,
      owner uuid,owner_id text,metadata jsonb,created_at timestamptz default now(),updated_at timestamptz default now());
    alter table storage.objects enable row level security;
    grant all on storage.objects to authenticated;
    create function storage.foldername(text) returns text[] language sql immutable as
      $$ select (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$;
    create table vault.decrypted_secrets(id uuid default gen_random_uuid(),name text,decrypted_secret text);
    insert into vault.decrypted_secrets(name,decrypted_secret) values('business_verification_hmac_key',repeat('test-only-not-production-',4));
    create table cron.job(jobid bigint generated always as identity,jobname text,schedule text,command text);
    create function cron.schedule(text,text,text) returns bigint language sql as
      $$ insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid $$;
    create function cron.unschedule(bigint) returns boolean language sql as
      $$ delete from cron.job where jobid=$1 returning true $$;
    create table net._http_response(id bigint,status_code integer,content text,timed_out boolean,error_msg text);
    create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds integer default 1000)
      returns bigint language plpgsql as $$ begin raise exception 'External email is disabled in tests'; end $$;
  `);
  for (const file of (await readdir('supabase/migrations')).filter(f=>f.endsWith('.sql')).sort()) {
    if (beforeSecurity && file.startsWith('0044')) break;
    let sql = await readFile(`supabase/migrations/${file}`, 'utf8');
    sql = sql.replace(/^create extension if not exists (pg_net|pg_cron).*;$/gm, '-- managed service stubbed by test harness');
    try { await db.exec(sql); } catch (e) { throw new Error(`Migration ${file}: ${e.message}`, { cause:e }); }
  }
  return db;
}
