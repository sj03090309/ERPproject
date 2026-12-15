/**
 * 저장소의 번호 붙은 마이그레이션 하나를 테스트 또는 운영 DB 에 적용한다(apply-session-lifetime.mjs 를 일반화).
 *
 *   node scripts/apply-migration.mjs test 0063_company_invitations_list.sql            # 확인만(적용 뒤 되돌림)
 *   node scripts/apply-migration.mjs test 0063_company_invitations_list.sql --apply    # 적용
 *
 * - 접속 정보는 .env.migration.local(소유자만 읽기)에서 읽고, 고정된 테스트·운영 프로젝트 주소가 아니면 거부한다.
 * - 바로 앞 번호가 기록돼 있고 이 번호가 없을 때만 적용한다(순서·중복 방지). 같은 잠금으로 동시 적용을 막는다.
 * - 한 트랜잭션에서 실행 → 사후 확인 → 이력 기록. 하나라도 실패하면 되돌린다. 확인만 할 때도 끝에서 되돌린다.
 * - 테스트 DB 는 예전 SQL Editor 적용 때문에 0044~0058 이력이 비어 있지만 0059 부터는 번호로 기록돼 있다.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

/** 마이그레이션별 사후 확인. true 를 돌려주는 SQL 이어야 한다. */
const POSTCHECKS = {
  '0063': `select to_regprocedure('public.list_company_invitations()') is not null
    and has_function_privilege('authenticated','public.list_company_invitations()','execute')
    and not has_function_privilege('anon','public.list_company_invitations()','execute') ok`,
  '0064': `select position('deliveries.exported' in p.prosrc)>0 and position('''history''' in p.prosrc)>0
    and has_function_privilege('napum_gateway','public.secure_workspace(text,jsonb)','execute')
    and not has_function_privilege('authenticated','public.secure_workspace(text,jsonb)','execute')
    and not has_function_privilege('anon','public.secure_workspace(text,jsonb)','execute') ok
    from pg_proc p where p.oid='public.secure_workspace(text,jsonb)'::regprocedure`,
  '0065': `select has_function_privilege('authenticated','public.platform_admin_dashboard()','execute')
    and not has_function_privilege('anon','public.platform_admin_dashboard()','execute')
    and has_function_privilege('anon','public.record_site_visit(text,text)','execute')
    and not has_function_privilege('authenticated','public.record_site_visit(text,text)','execute')
    and has_function_privilege('anon','public.platform_notice()','execute')
    and not has_function_privilege('anon','public.platform_admin_publish_notice(text,text,timestamptz,boolean)','execute')
    and not has_function_privilege('anon','public.platform_admin_clear_notice(boolean)','execute')
    and position('user_activity_days' in p.prosrc)>0
    and (select bool_and(relrowsecurity) from pg_class where oid in ('app.site_visitor_days'::regclass,'app.user_activity_days'::regclass,'app.platform_notices'::regclass)) ok
    from pg_proc p where p.oid='public.security_session_touch()'::regprocedure`,
  '0066': `select has_function_privilege('authenticated','public.platform_admin_live()','execute')
    and not has_function_privilege('anon','public.platform_admin_live()','execute')
    and has_function_privilege('authenticated','public.platform_admin_set_lockdown(boolean,text,text,text,boolean,boolean)','execute')
    and not has_function_privilege('anon','public.platform_admin_set_lockdown(boolean,text,text,text,boolean,boolean)','execute')
    and has_function_privilege('authenticated','public.platform_admin_incident_lookup(text,text,text)','execute')
    and not has_function_privilege('anon','public.platform_admin_incident_lookup(text,text,text)','execute')
    and not has_function_privilege('authenticated','app.company_security_hold_active(uuid)','execute')
    and position('platform_lockdown_active' in p.prosrc)>0
    and not app.platform_lockdown_active()
    and (select relrowsecurity from pg_class where oid='app.platform_lockdown_events'::regclass) ok
    from pg_proc p where p.oid='app.company_security_hold_active(uuid)'::regprocedure`,
  '0067': `select has_function_privilege('authenticated','public.platform_admin_member_directory(text,text,integer)','execute')
    and not has_function_privilege('anon','public.platform_admin_member_directory(text,text,integer)','execute')
    and has_function_privilege('authenticated','public.platform_admin_reveal_member(uuid,text,text,boolean)','execute')
    and not has_function_privilege('anon','public.platform_admin_reveal_member(uuid,text,text,boolean)','execute')
    and has_function_privilege('service_role','public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)','execute')
    and not has_function_privilege('authenticated','public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)','execute')
    and not has_function_privilege('anon','public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)','execute')
    and app.mask_email('alice.kim@hanbit.co.kr')='a******@h*****.co.kr'
    and position('platform.member_revealed' in p.prosrc)>0 ok
    from pg_proc p where p.oid='app.platform_usage_snapshot()'::regprocedure`,
  '0068': `select position('delete from auth.sessions' in p.prosrc)>0
    and has_function_privilege('service_role','public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)','execute')
    and not has_function_privilege('authenticated','public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)','execute')
    and not has_function_privilege('anon','public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)','execute') ok
    from pg_proc p where p.oid='public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)'::regprocedure`,
  '0069': `select position('day < today - 90' in p.prosrc)>0 and position('user_activity_days' in p.prosrc)>0
    and has_function_privilege('authenticated','public.security_session_touch()','execute')
    and not has_function_privilege('anon','public.security_session_touch()','execute') ok
    from pg_proc p where p.oid='public.security_session_touch()'::regprocedure`,
  '0070': `select exists(select 1 from information_schema.columns where table_schema='public' and table_name='users' and column_name='platform_suspended_at')
    and exists(select 1 from pg_constraint where conname='users_platform_suspension_inactive')
    and exists(select 1 from pg_constraint where conname='companies_name_length')
    and position('platform_suspended_at' in pg_get_functiondef('app.current_company_id()'::regprocedure))>0
    and position('platform_suspended_at' in pg_get_functiondef('public.secure_workspace(text,jsonb)'::regprocedure))>0
    and has_function_privilege('napum_gateway','public.secure_workspace(text,jsonb)','execute')
    and not has_function_privilege('authenticated','public.secure_workspace(text,jsonb)','execute')
    and not has_function_privilege('anon','public.secure_workspace(text,jsonb)','execute')
    and has_function_privilege('authenticated','public.invite_user(text,public.user_role,inet,text)','execute')
    and not has_function_privilege('anon','public.invite_user(text,public.user_role,inet,text)','execute')
    and has_function_privilege('authenticated','public.platform_admin_set_lockdown(boolean,text,text,text,boolean,boolean)','execute')
    and not has_function_privilege('anon','public.platform_admin_set_lockdown(boolean,text,text,text,boolean,boolean)','execute')
    and has_function_privilege('anon','public.platform_heartbeat()','execute')
    and has_function_privilege('anon','public.record_site_visit(text,text)','execute')
    and has_function_privilege('anon','public.platform_notice()','execute')
    and has_function_privilege('service_role','public.platform_ops_account_recovery(uuid,text,integer,boolean,boolean)','execute')
    and not has_table_privilege('authenticated','public.unconfirmed_deliveries','select') ok`,
};

const root = fileURLToPath(new URL('../', import.meta.url));
const [target, file] = process.argv.slice(2);
const apply = process.argv.includes('--apply');
if (!['test', 'prod'].includes(target) || !/^\d{4}_[a-z0-9_]+\.sql$/.test(file ?? '')) {
  throw new Error('Usage: node scripts/apply-migration.mjs test|prod NNNN_name.sql [--apply]');
}
const version = file.slice(0, 4);
const previous = String(Number(version) - 1).padStart(4, '0');
const name = file.slice(5, -4);
const postcheck = POSTCHECKS[version];
if (!postcheck) throw new Error(`No post-check registered for ${version}; add one to POSTCHECKS first.`);

const configPath = join(root, '.env.migration.local');
const info = await stat(configPath);
if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error('Credential file must be owner-only (0600).');
const values = Object.fromEntries((await readFile(configPath, 'utf8')).split(/\r?\n/)
  .filter((line) => line && !line.startsWith('#') && line.includes('='))
  .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]));
// 운영 프로젝트 주소는 저장소에 두지 않는다. .env.migration.local 의 NAPUM_PROD_SUPABASE_REF 에서 읽는다.
const ref = target === 'test' ? 'mjawogjncaxksgjrxput' : values.NAPUM_PROD_SUPABASE_REF;
if (!/^[a-z0-9]{20}$/.test(ref ?? '')) throw new Error('.env.migration.local 에 NAPUM_PROD_SUPABASE_REF=<운영 프로젝트 ref 20자> 를 적어 주세요.');
const region = target === 'test' ? 'ap-northeast-1' : 'ap-northeast-2';
const raw = values[target === 'test' ? 'ERP_TEST_DATABASE_URL' : 'ERP_PROD_DATABASE_URL'];
if (!raw || raw.includes('[YOUR-PASSWORD]')) throw new Error('Database password is missing.');
const url = raw.includes('://') ? new URL(raw) : new URL(`postgresql://postgres.${ref}:${encodeURIComponent(raw)}@aws-0-${region}.pooler.supabase.com:5432/postgres`);
if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.username !== `postgres.${ref}` ||
    !url.password || url.hostname !== `aws-0-${region}.pooler.supabase.com` ||
    url.port !== '5432' || url.pathname !== '/postgres') {
  throw new Error('Connection does not match the pinned Supabase project.');
}
const ca = await readFile(join(root, 'services/security-gateway/certs/supabase-prod-ca-2021.crt'), 'utf8');
const sql = (await readFile(join(root, 'supabase/migrations', file), 'utf8')).replace(/^begin;\s*/m, '').replace(/commit;\s*$/, '');
const client = new Client({
  host: url.hostname, port: 5432, database: 'postgres',
  user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
  ssl: { ca, rejectUnauthorized: true, servername: url.hostname },
  connectionTimeoutMillis: 12_000, statement_timeout: 60_000,
});

try {
  await client.connect();
  await client.query('begin');
  try {
    await client.query("select pg_advisory_xact_lock(70610924); set local lock_timeout='5s'");
    const { rows } = await client.query('select version from supabase_migrations.schema_migrations where version = any($1)', [[previous, version]]);
    const recorded = new Set(rows.map((row) => row.version));
    if (recorded.has(version)) throw new Error(`${version} is already recorded; no changes made.`);
    if (!recorded.has(previous)) throw new Error(`Expected ${previous} before ${version}; refusing to apply out of order.`);
    await client.query(sql);
    const checked = await client.query(postcheck);
    if (!checked.rows[0]?.ok) throw new Error(`Post-check for ${version} failed.`);
    await client.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3)', [version, name, [sql]]);
    if (apply) {
      await client.query('commit');
      console.log(`${target}: ${version} ${name} committed and recorded; post-check passed.`);
    } else {
      await client.query('rollback');
      console.log(`${target}: ${version} ${name} dry run passed (post-check ok) and was rolled back. Add --apply to commit.`);
    }
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  }
} catch (error) {
  console.error(`${target}: migration stopped: ${error instanceof Error ? error.message.replace(/postgresql?:\/\/\S+/g, '[redacted]') : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
