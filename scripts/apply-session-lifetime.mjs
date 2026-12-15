import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = process.argv[2];
const apply = process.argv.includes('--apply');
if (!['test', 'prod'].includes(target)) {
  throw new Error('Usage: node scripts/apply-session-lifetime.mjs test|prod [--apply]');
}

const configPath = join(root, '.env.migration.local');
const info = await stat(configPath);
if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error('Credential file must be owner-only (0600).');
const values = Object.fromEntries((await readFile(configPath, 'utf8')).split(/\r?\n/)
  .filter((line) => line && !line.startsWith('#'))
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
const client = new Client({
  host: url.hostname, port: 5432, database: 'postgres',
  user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
  ssl: { ca, rejectUnauthorized: true, servername: url.hostname },
  connectionTimeoutMillis: 12_000,
  statement_timeout: 60_000,
});

try {
  await client.connect();
  const { rows: history } = await client.query("select version,name from supabase_migrations.schema_migrations where version in ('0061','0062') order by version");
  const { rows: functions } = await client.query("select p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app' and p.proname='session_access_allowed'");
  const { rows: counts } = await client.query('select (select count(*) from auth.users)::int users,(select count(*) from auth.sessions)::int sessions');
  if (history.length !== 1 || history[0].version !== '0061') {
    if (history.some((entry) => entry.version === '0062')) {
      const checked = await client.query("select to_regprocedure('public.security_session_touch()') is not null ready");
      if (!checked.rows[0].ready) throw new Error('0062 history exists but session RPC is missing.');
      console.log(`${target}: 0062 already recorded; no changes made.`);
      process.exitCode = 0;
    } else throw new Error('Expected migration 0061; refusing to apply out of order.');
  } else {
    console.log(`${target}: 0061 present, 0062 absent; ${counts[0].users} users, ${counts[0].sessions} Auth sessions.`);
    if (apply) {
      const backupDir = join(root, '.napum-local', 'backups');
      await mkdir(backupDir, { recursive: true, mode: 0o700 });
      const backupPath = join(backupDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${target}-pre-0062.json`);
      await writeFile(backupPath, JSON.stringify({ target, at: new Date().toISOString(), history, functions }), { mode: 0o600, flag: 'wx' });
      const sql = (await readFile(join(root, 'supabase/migrations/0062_session_lifetime.sql'), 'utf8'))
        .replace(/^begin;\s*/m, '').replace(/commit;\s*$/, '');
      await client.query('begin');
      try {
        await client.query("select pg_advisory_xact_lock(70610924); set local lock_timeout='5s'");
        const recheck = await client.query("select count(*)::int count from supabase_migrations.schema_migrations where version='0062'");
        if (recheck.rows[0].count) throw new Error('0062 was applied concurrently.');
        await client.query(sql);
        await client.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3)', ['0062','session_lifetime',[sql]]);
        const verified = await client.query("select to_regprocedure('public.security_session_touch()') is not null ready");
        if (!verified.rows[0].ready) throw new Error('Session RPC postcheck failed.');
        await client.query('commit');
        console.log(`${target}: 0062 committed; previous function definition saved in private backup.`);
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    }
  }
} catch (error) {
  console.error(`${target}: session migration stopped: ${error instanceof Error ? error.message.replace(/postgresql?:\/\/\S+/g, '[redacted]') : 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
