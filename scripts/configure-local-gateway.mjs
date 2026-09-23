import { randomBytes } from 'node:crypto';
import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appEnvPath = join(root, '.env.local');
const gatewayEnvPath = join(root, 'services/security-gateway/.env.local');
const bootstrapSqlPath = join(root, 'services/security-gateway/.env.local.sql');
const rootCertificatePath = join(root, 'services/security-gateway/certs/supabase-prod-ca-2021.crt');

function parseEnv(raw) {
  const values = new Map();
  for (const line of raw.split(/\r?\n/u)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/u);
    if (match) values.set(match[1], match[2]);
  }
  return values;
}

function setEnv(raw, name, value) {
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, 'mu');
  return pattern.test(raw)
    ? raw.replace(pattern, line)
    : `${raw.replace(/\s*$/u, '')}\n${line}\n`;
}

async function atomicSecretFile(path, contents) {
  const temporary = `${path}.new`;
  await writeFile(temporary, contents, { encoding: 'utf8', mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
}

const appEnv = await readFile(appEnvPath, 'utf8');
const values = parseEnv(appEnv);
const supabaseUrl = values.get('NEXT_PUBLIC_SUPABASE_URL')?.trim();
const publishableKey = values.get('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')?.trim();
if (!supabaseUrl || !publishableKey) {
  throw new Error('.env.local의 Supabase 공개 설정이 필요합니다.');
}

const endpoint = new URL(supabaseUrl);
const projectRef = endpoint.hostname.match(/^([a-z0-9]+)\.supabase\.co$/u)?.[1];
if (!projectRef) throw new Error('관리형 Supabase 프로젝트 주소만 로컬 자동 설정을 지원합니다.');
const poolerHost = process.argv[2]?.trim();
if (!poolerHost || !/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/u.test(poolerHost)) {
  throw new Error('Supabase Connect 화면의 Session pooler 호스트를 첫 번째 인수로 전달해 주세요.');
}

const gatewayKey = randomBytes(32).toString('hex');
const databasePassword = randomBytes(32).toString('base64url');
const databaseUrl = new URL(`postgres://napum_gateway_login.${projectRef}@${poolerHost}:5432/postgres`);
databaseUrl.password = databasePassword;
databaseUrl.searchParams.set('sslmode', 'verify-full');
databaseUrl.searchParams.set('sslrootcert', rootCertificatePath);

let nextAppEnv = setEnv(appEnv, 'SECURITY_GATEWAY_URL', 'http://127.0.0.1:8081');
nextAppEnv = setEnv(nextAppEnv, 'GATEWAY_SHARED_KEY', gatewayKey);
await atomicSecretFile(appEnvPath, nextAppEnv);

await atomicSecretFile(gatewayEnvPath, [
  `SUPABASE_URL=${supabaseUrl}`,
  `SUPABASE_PUBLISHABLE_KEY=${publishableKey}`,
  `GATEWAY_SHARED_KEY=${gatewayKey}`,
  `GATEWAY_DATABASE_URL=${databaseUrl.toString()}`,
  'GATEWAY_LISTEN=127.0.0.1:8081',
  'GATEWAY_DB_MAX_CONNS=4',
  '',
].join('\n'));

await atomicSecretFile(bootstrapSqlPath, [
  'do $bootstrap$',
  'begin',
  "  if not exists (select 1 from pg_roles where rolname='napum_gateway_login') then",
  "    execute 'create role napum_gateway_login login noinherit nosuperuser nocreatedb nocreaterole nobypassrls';",
  '  end if;',
  "  if exists (select 1 from pg_roles where rolname='napum_gateway_login' and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb)) then",
  "    raise exception 'gateway_login_not_least_privileged';",
  '  end if;',
  'end',
  '$bootstrap$;',
  `alter role napum_gateway_login with login password '${databasePassword}' valid until 'infinity';`,
  'grant napum_gateway to napum_gateway_login with inherit true, set true;',
  "select rolname, rolcanlogin, not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb as least_privileged, pg_has_role('napum_gateway_login','napum_gateway','MEMBER') as gateway_member, pg_has_role('napum_gateway_login','napum_gateway','USAGE') as gateway_privileges_inherited, has_function_privilege('napum_gateway_login','public.secure_workspace(text,jsonb)','EXECUTE') as can_execute_gateway_function from pg_roles where rolname='napum_gateway_login';",
  '',
].join('\n'));

console.log('로컬 게이트웨이 비밀 설정을 생성했습니다. 값은 출력하지 않았습니다.');
console.log('다음 SQL 파일을 프로젝트 SQL 편집기에 적용해야 합니다: services/security-gateway/.env.local.sql');
