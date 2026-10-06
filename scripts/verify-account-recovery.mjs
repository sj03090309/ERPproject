/**
 * 계정 복구 명령(scripts/recover-member-account.mjs)을 테스트 Supabase 의 실제 인증 서버로 끝까지 검증한다.
 * 운영 프로젝트에는 절대 접속하지 않는다(주소·DB 사용자 고정).
 *
 *   npm run admin:verify-recovery
 *
 * 필요한 값(값은 출력하지 않는다):
 *   .env.migration.local  ERP_TEST_DATABASE_URL, ERP_TEST_SERVICE_ROLE_KEY(테스트 프로젝트 secret/service_role 키)
 *   .env.local            NEXT_PUBLIC_SUPABASE_URL(테스트 프로젝트), NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
 *
 * 순서: 검증용 회원(recovery-check@erp.test, 앱에서는 항상 중지 상태) 준비 → 실제 로그인 → 인증 앱(TOTP) 등록·검증
 *   → 복구 명령 '확인만' → '실행' → 인증 수단 0개, 기존 로그인 갱신 불가, DB 로그인 끊기·감사 기록 확인.
 * 로그인 끊기 기록은 지울 수 없는 기록이라 검증용 회원은 하나만 두고 매번 다시 쓴다(비밀번호는 매번 임의로 바꾼다).
 */
import { createHmac, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const REF = 'mjawogjncaxksgjrxput';
const URL_PINNED = `https://${REF}.supabase.co`;
const FIXTURE_EMAIL = 'recovery-check@erp.test';
const FIXTURE_COMPANY_OWNER = 'staff@erp.test';
const run = promisify(execFile);

async function envFile(name, ownerOnly) {
  const path = join(root, name);
  if (ownerOnly && ((await stat(path)).mode & 0o077) !== 0) throw new Error(`${name} must be owner-only (0600).`);
  return Object.fromEntries((await readFile(path, 'utf8')).split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]));
}
const migration = await envFile('.env.migration.local', true);
const local = await envFile('.env.local', false);
const serviceKey = process.env.ERP_TEST_SERVICE_ROLE_KEY || migration.ERP_TEST_SERVICE_ROLE_KEY;
const publishableKey = local.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (local.NEXT_PUBLIC_SUPABASE_URL !== URL_PINNED) throw new Error('.env.local 이 테스트 프로젝트를 가리키지 않습니다. 멈춥니다.');
if (!serviceKey) {
  throw new Error('테스트 프로젝트 서비스 역할 키가 없습니다. .env.migration.local 에 ERP_TEST_SERVICE_ROLE_KEY=<테스트 프로젝트 secret 키> 한 줄을 넣어 주세요.');
}
if (migration.ERP_PROD_PUBLISHABLE_KEY && serviceKey === migration.ERP_PROD_PUBLISHABLE_KEY) throw new Error('운영 키로 보입니다. 멈춥니다.');

const raw = migration.ERP_TEST_DATABASE_URL;
const dbUrl = raw.includes('://') ? new URL(raw) : new URL(`postgresql://postgres.${REF}:${encodeURIComponent(raw)}@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres`);
if (dbUrl.username !== `postgres.${REF}` || dbUrl.hostname !== 'aws-0-ap-northeast-1.pooler.supabase.com') throw new Error('DB 접속이 테스트 프로젝트가 아닙니다. 멈춥니다.');
const db = new Client({
  host: dbUrl.hostname, port: 5432, database: 'postgres', user: decodeURIComponent(dbUrl.username), password: decodeURIComponent(dbUrl.password),
  ssl: { ca: await readFile(join(root, 'services/security-gateway/certs/supabase-prod-ca-2021.crt'), 'utf8'), rejectUnauthorized: true, servername: dbUrl.hostname },
  statement_timeout: 30_000,
});

const admin = createClient(URL_PINNED, serviceKey, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
let failed = 0;
const check = (label, condition, detail = '') => {
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'} ${label}${detail ? ` · ${detail}` : ''}\n`);
  if (!condition) failed += 1;
};

function base32(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
}
function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const digest = createHmac('sha1', base32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0xf;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
async function cli(...args) {
  try {
    const { stdout } = await run(process.execPath, [join(root, 'scripts/recover-member-account.mjs'), ...args], {
      env: { ...process.env, SUPABASE_URL: URL_PINNED, SUPABASE_SERVICE_ROLE_KEY: serviceKey },
    });
    return { code: 0, out: stdout };
  } catch (error) {
    return { code: error.code ?? 1, out: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

await db.connect();
try {
  // 1. 검증용 회원: 없으면 만들고, 있으면 비밀번호만 새로 정한다. 앱에서는 항상 중지 상태(is_active=false).
  const password = `${randomBytes(18).toString('base64url')}!9a`;
  let { rows: [fixture] } = await db.query('select id from auth.users where lower(email)=$1', [FIXTURE_EMAIL]);
  if (!fixture) {
    const created = await admin.auth.admin.createUser({ email: FIXTURE_EMAIL, password, email_confirm: true, user_metadata: { purpose: 'account-recovery verification' } });
    if (created.error) throw new Error(`검증용 계정을 만들지 못했습니다: ${created.error.message}`);
    fixture = { id: created.data.user.id };
  } else {
    const updated = await admin.auth.admin.updateUserById(fixture.id, { password });
    if (updated.error) throw new Error(`검증용 계정 비밀번호를 바꾸지 못했습니다: ${updated.error.message}`);
  }
  const { rows: [member] } = await db.query('select id from public.users where id=$1', [fixture.id]);
  if (!member) {
    const { rows: [owner] } = await db.query('select company_id from public.users where email=$1', [FIXTURE_COMPANY_OWNER]);
    await db.query("insert into public.users(id,company_id,name,email,role,is_active) values($1,$2,'복구 검증용',$3,'staff',false)", [fixture.id, owner.company_id, FIXTURE_EMAIL]);
  }
  check('검증용 회원 준비', true, '앱 접근은 중지 상태');

  // 2. 실제 로그인 + 실제 인증 앱(TOTP) 등록·검증
  const user = createClient(URL_PINNED, publishableKey, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
  const signedIn = await user.auth.signInWithPassword({ email: FIXTURE_EMAIL, password });
  if (signedIn.error) throw new Error(`검증용 계정으로 로그인하지 못했습니다: ${signedIn.error.message}`);
  const enrolled = await user.auth.mfa.enroll({ factorType: 'totp', friendlyName: `verify-${Date.now()}` });
  if (enrolled.error) throw new Error(`인증 앱을 등록하지 못했습니다: ${enrolled.error.message}`);
  let verified = await user.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code: totp(enrolled.data.totp.secret) });
  if (verified.error) {
    // 30초 경계에 걸렸을 수 있다. 다음 칸으로 넘어간 뒤 한 번만 다시 한다.
    await new Promise((resolve) => setTimeout(resolve, 30_000 - (Date.now() % 30_000) + 1_000));
    verified = await user.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code: totp(enrolled.data.totp.secret) });
  }
  check('실제 인증 서버에 인증 앱 등록·검증', !verified.error, verified.error?.message ?? 'TOTP 검증 통과');
  const beforeRefresh = verified.data?.refresh_token ?? signedIn.data.session.refresh_token;

  // 3. 확인만: 바뀌는 것이 없어야 한다
  const reference = `VERIFY-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}`;
  const dry = await cli('--email', FIXTURE_EMAIL, '--reference', reference);
  check('확인만 실행: 대상과 인증 수단 1개 표시', dry.code === 0 && /등록된 인증 수단: 1개 \(totp\/verified\)/.test(dry.out) && /바꾼 것은 없습니다/.test(dry.out));
  check('확인만 실행: 이메일 원문을 출력하지 않음', !dry.out.includes(FIXTURE_EMAIL));
  const stillThere = await admin.auth.admin.mfa.listFactors({ userId: fixture.id });
  check('확인만 실행 뒤 인증 수단 그대로', stillThere.data?.factors?.filter((factor) => factor.status === 'verified').length === 1);

  // 4. 거부 경로: 본인 확인 표시 없이 실행, 운영자 계정
  const noIdentity = await cli('--email', FIXTURE_EMAIL, '--reference', reference, '--apply');
  check('본인 확인 표시 없으면 실행 거부', noIdentity.code !== 0 && /identity-verified/.test(noIdentity.out));
  const { rows: [operator] } = await db.query('select au.email from app.platform_admins pa join auth.users au on au.id=pa.user_id where pa.is_active limit 1');
  if (operator) {
    const refused = await cli('--email', operator.email, '--reference', reference);
    check('운영자 계정은 확인 단계에서 거부', refused.code !== 0 && /고객 회원으로 확인되지 않아/.test(refused.out));
  }

  // 5. 실행
  const { rows: [{ n: cutsBefore }] } = await db.query('select count(*)::int n from app.session_access_cutoffs where user_id=$1', [fixture.id]);
  const applied = await cli('--email', FIXTURE_EMAIL, '--reference', reference, '--apply', '--identity-verified');
  check('실행: 완료 메시지', applied.code === 0 && /완료: 인증 수단 1개 삭제, 기존 로그인 끊음, 감사 기록 남김/.test(applied.out), applied.code === 0 ? '' : applied.out.trim());

  // 6. 결과 확인(실제 인증 서버 + DB)
  const after = await admin.auth.admin.mfa.listFactors({ userId: fixture.id });
  check('인증 서버: 인증 수단 0개', (after.data?.factors ?? []).length === 0);
  const refresh = await user.auth.refreshSession({ refresh_token: beforeRefresh });
  check('인증 서버: 이전 로그인 갱신 불가', Boolean(refresh.error), refresh.error?.message ?? '갱신됨');
  const { rows: [{ n: liveSessions }] } = await db.query('select count(*)::int n from auth.sessions where user_id=$1', [fixture.id]);
  check('인증 서버: 남은 로그인 세션 0개', liveSessions === 0, `${liveSessions}개`);
  const { rows: [{ n: cutsAfter }] } = await db.query('select count(*)::int n from app.session_access_cutoffs where user_id=$1', [fixture.id]);
  check('DB: 로그인 끊기 기록 1건 추가', cutsAfter === cutsBefore + 1);
  const { rows: [event] } = await db.query("select metadata from app.security_events where action='platform.member_mfa_reset' and resource_id=$1 order by id desc limit 1", [fixture.id]);
  check('DB: 감사 기록', event?.metadata?.incidentReference === reference && event.metadata.factorsRemoved === 1 && event.metadata.via === 'ops-cli');

  // 7. 정리: 검증용 회원은 앱에서 중지 상태 유지, 비밀번호는 다시 임의 값으로 바꾼다.
  await db.query('update public.users set is_active=false where id=$1 and is_active', [fixture.id]);
  await admin.auth.admin.updateUserById(fixture.id, { password: `${randomBytes(24).toString('base64url')}!7b` });
} finally {
  await db.end();
}
process.stdout.write(failed ? `\n${failed}개 실패\n` : '\n모두 통과: 실제 인증 서버에서 확인만 → 거부 경로 → 실행 → 결과까지 확인했습니다.\n');
process.exitCode = failed ? 1 : 0;
