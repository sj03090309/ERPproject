// iOS 시뮬레이터 전용 로컬 스택.
//
// 실제 SQL 마이그레이션을 적용한 PGlite DB + 실제 Go 보안 게이트웨이 + Next.js(/api/workspace)를
// 모두 127.0.0.1 에서 띄우고, Supabase Auth/PostgREST 의 필요한 부분만 시험용 어댑터로 대신한다.
// 외부 Supabase 프로젝트(테스트·운영 모두)에는 접속하지 않는다. tests/browser-flow.mjs 와 같은 방식이다.
//
// 시험용 어댑터는 비밀번호를 검사하지 않고 계정 이메일로만 로그인시킨다. 루프백 밖으로 열지 않는다.
//
// PGlite 는 DB 세션이 하나뿐이라, 게이트웨이가 연결한 뒤에 어댑터가 같은 세션에 끼어들면 게이트웨이 트랜잭션이
// 깨진다. 그래서 게이트웨이 연결 전에 실제 SQL 로 계정별 Auth 세션 묶음을 등록(security_session_touch)하고
// 프로필·권한 응답을 미리 계산해 둔다. 로그인은 등록된 세션을 하나씩 꺼내 쓰며, 세션 활동 기한은 스택
// 수명(최대 8시간, 운영자 4시간) 동안 유지되도록 미리 늘려 둔다. 비활동 만료 자체는 tests/database.test.mjs 가
// 실제 SQL 로 검증한다. 이 스택은 호스팅 MFA·키 회전·인증서를 증명하지 않는다. 업무 SQL·RLS·게이트웨이는 실제 코드다.
import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { testDatabase } from '../tests/helpers/database.mjs';
import { resolveGoBinary } from './lib/go-binary.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const HOST = '127.0.0.1';
const AUTH_PORT = 55329;
const DB_PORT = 55330;
const GATEWAY_PORT = 55331;
const APP_PORT = Number(process.env.MOARC_IOS_STACK_PORT ?? 3109);
const appBase = `http://${HOST}:${APP_PORT}`;
const authBase = `http://${HOST}:${AUTH_PORT}`;
const signingKey = randomUUID() + randomUUID();
const gatewayKey = randomUUID() + randomUUID();
const PUBLISHABLE_KEY = 'test-publishable-key';
const MFA_TEST_CODE = '123456';

function log(message) { process.stdout.write(`[ios-local-stack] ${message}\n`); }

// ---------------------------------------------------------------------------
// 1. DB: 실제 마이그레이션 + 합성 계정
// ---------------------------------------------------------------------------
log('PGlite 에 마이그레이션을 적용하는 중…');
const db = await testDatabase();
const users = {};
const now = () => new Date().toISOString();
function authUser(id, email) {
  return { id, email, aud: 'authenticated', role: 'authenticated', email_confirmed_at: now(), phone: '',
    app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {}, identities: [],
    created_at: now(), updated_at: now(), factors: [] };
}
const companies = [
  { label: 'supplier', name: '(주)한빛정밀', number: '8881112222', type: 'supplier' },
  { label: 'buyer', name: '대성모빌리티(주)', number: '9992223331', type: 'buyer' },
];
for (const company of companies) {
  const id = randomUUID(), companyId = randomUUID(), email = `${company.label}@test.local`;
  users[company.label] = { ...authUser(id, email), companyId };
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [id, email]);
  await db.query("insert into public.companies(id,name,business_registration_number,representative_name,company_type,business_verified_at) values($1,$2,$3,'대표',$4,now())",
    [companyId, company.name, company.number, company.type]);
  await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,$3,$4,'admin')",
    [id, companyId, company.label === 'supplier' ? '김공급' : '이구매', email]);
}
{
  const id = randomUUID(), email = 'staff@test.local';
  users.staff = { ...authUser(id, email), companyId: users.supplier.companyId };
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [id, email]);
  await db.query("insert into public.users(id,company_id,name,email,role) values($1,$2,'박담당',$3,'staff')", [id, users.supplier.companyId, email]);
}
{
  const id = randomUUID(), email = 'operator@test.local';
  users.operator = { ...authUser(id, email) };
  await db.query('insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,$2,now(),false)', [id, email]);
  await db.query("insert into app.platform_admins(user_id,display_name) values($1,'플랫폼 운영자')", [id]);
}
// staff 계정은 추가 인증(TOTP) 등록 화면을 시험하도록 aal1 로 시작한다.
const mfaPending = new Set([users.staff.id]);

// PGlite 소켓은 단일 세션이다. 아래 시드가 끝난 뒤에는 Go 게이트웨이만 DB 를 쓴다.
// 계정별 Auth 세션 묶음과 세션 판정 응답을 실제 SQL 함수로 미리 만든다(게이트웨이 연결 전).
const SESSIONS_PER_USER = 40;
const sessionPool = new Map(); // userId -> 아직 쓰지 않은 세션 ID
const sessionCreatedAt = new Map(); // sessionId -> Date
const responses = new Map(); // userId -> { access, profile, platformAdmin }
async function asUser(user, sessionId, sql) {
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user.id, aal: 'aal2', session_id: sessionId, role: 'authenticated' })]);
  await db.exec('set role authenticated');
  try { return (await db.query(sql)).rows[0]?.value ?? null; } finally { await db.exec('reset role'); }
}
for (const user of Object.values(users)) {
  const ids = [];
  for (let index = 0; index < SESSIONS_PER_USER; index += 1) {
    const sessionId = randomUUID();
    await db.query('insert into auth.sessions(id,user_id) values($1,$2)', [sessionId, user.id]);
    const touched = await asUser(user, sessionId, 'select public.security_session_touch() value');
    if (!touched?.active) throw new Error('시험 세션을 등록하지 못했습니다.');
    sessionCreatedAt.set(sessionId, new Date());
    ids.push(sessionId);
  }
  const admin = user === users.operator;
  // 스택이 켜져 있는 동안 비활동 만료가 일어나지 않게 활동 시각을 절대 기한 직전으로 둔다.
  await db.query(`update app.session_activity set last_active_at = now() + interval '${admin ? '3 hours 45 minutes' : '7 hours 45 minutes'}' where user_id = $1`, [user.id]);
  sessionPool.set(user.id, ids);
  // 실제 함수가 권한 예외(소속 없음 등)를 내면 그대로 403 으로 돌려주도록 기록한다.
  const settle = async sql => { try { return { value: await asUser(user, ids[0], sql) }; } catch (error) { return { error: error.code ?? 'P0001' }; } };
  responses.set(user.id, {
    access: await settle('select public.security_session() value'),
    profile: await settle('select public.security_profile() value'),
    platformAdmin: await settle('select public.platform_admin_session() value'),
  });
}
await db.exec("select set_config('request.jwt.claims','',false)");

// 시드 이후 DB 세션은 비특권 게이트웨이 로그인 역할로 고정한다(tests/browser-flow.mjs 와 같음).
await db.exec('create role napum_gateway_ios login nosuperuser nocreatedb nocreaterole nobypassrls; grant napum_gateway to napum_gateway_ios; set session authorization napum_gateway_ios');
// SQL 예외 뒤 pgx 는 연결을 버리고 다시 연결한다. PGlite 소켓은 끊긴 연결을 늦게 정리해 기본 상한(1)이면
// 새 연결을 거부하므로 상한을 넉넉히 둔다. 게이트웨이 풀은 1개라 동시에 쓰는 연결은 여전히 하나다.
const socket = new PGLiteSocketServer({ db, port: DB_PORT, host: HOST, maxConnections: 8, debug: process.env.MOARC_IOS_STACK_DEBUG_DB === '1' });
await socket.start();

function takeSession(user) {
  const ids = sessionPool.get(user.id) ?? [];
  const sessionId = ids.shift();
  if (!sessionId) throw Object.assign(new Error('pool'), { exhausted: true });
  return sessionId;
}

// ---------------------------------------------------------------------------
// 2. Go 게이트웨이: 최신 빌드가 있으면 그대로, 없으면 Go 로 임시 빌드
// ---------------------------------------------------------------------------
async function gatewayBinary() {
  const serviceDir = join(root, 'services/security-gateway');
  const prebuilt = join(serviceDir, 'security-gateway');
  try {
    const [binary, source, module] = await Promise.all([stat(prebuilt), stat(join(serviceDir, 'main.go')), stat(join(serviceDir, 'go.mod'))]);
    if (binary.mtimeMs >= Math.max(source.mtimeMs, module.mtimeMs)) return prebuilt;
  } catch { /* 빌드한 적 없음 */ }
  const out = join(await mkdtemp(join(tmpdir(), 'moarc-ios-gateway-')), 'gateway');
  try {
    await promisify(execFile)(await resolveGoBinary(), ['build', '-trimpath', '-o', out, '.'], { cwd: serviceDir });
  } catch {
    throw new Error('Go 게이트웨이 빌드가 필요합니다. Go 1.27.5 이상을 설치하거나 GO_BINARY 를 지정한 뒤 다시 실행해 주세요.');
  }
  return out;
}
const gateway = spawn(await gatewayBinary(), [], {
  env: { ...process.env, SUPABASE_URL: authBase, SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY, GATEWAY_SHARED_KEY: gatewayKey,
    GATEWAY_LISTEN: `${HOST}:${GATEWAY_PORT}`, GATEWAY_DB_MAX_CONNS: '1',
    GATEWAY_DATABASE_URL: `postgres://napum_gateway_ios@${HOST}:${DB_PORT}/postgres?sslmode=disable` },
  stdio: ['ignore', 'pipe', 'pipe'],
});
gateway.stdout.on('data', chunk => process.stdout.write(`[gateway] ${chunk}`));
gateway.stderr.on('data', chunk => process.stderr.write(`[gateway] ${chunk}`));

// ---------------------------------------------------------------------------
// 3. Supabase Auth / PostgREST 시험용 어댑터
// ---------------------------------------------------------------------------
const factors = new Map(); // userId -> factor
function jwt(user, sessionId) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const issuedAt = Math.floor(Date.now() / 1000);
  const aal = mfaPending.has(user.id) ? 'aal1' : 'aal2';
  const amr = aal === 'aal2' ? [{ method: 'totp', timestamp: issuedAt }, { method: 'password', timestamp: issuedAt }] : [{ method: 'password', timestamp: issuedAt }];
  const data = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, iss: `${authBase}/auth/v1`, aud: 'authenticated', role: 'authenticated', email: user.email, aal, amr, session_id: sessionId, exp: issuedAt + 3600, iat: issuedAt })}`;
  return `${data}.${createHmac('sha256', signingKey).update(data).digest('base64url')}`;
}
function publicUser(user) {
  const factor = factors.get(user.id);
  const rest = { ...user };
  delete rest.companyId;
  return { ...rest, factors: factor ? [factor] : [] };
}
function session(user, sessionId) {
  const expiresIn = 3600;
  return { access_token: jwt(user, sessionId), token_type: 'bearer', expires_in: expiresIn, expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    refresh_token: `ios-refresh-${user.id}-${randomUUID()}`, user: publicUser(user) };
}
const refreshTokens = new Map();
function issue(user, sessionId) { const value = session(user, sessionId); refreshTokens.set(value.refresh_token, { userId: user.id, sessionId }); return value; }
function claimsOf(header) {
  try {
    const token = header?.replace(/^Bearer /, '') ?? '';
    const parts = token.split('.');
    if (parts.length !== 3) return {};
    const expected = createHmac('sha256', signingKey).update(`${parts[0]}.${parts[1]}`).digest();
    const actual = Buffer.from(parts[2], 'base64url');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return {};
    return JSON.parse(Buffer.from(parts[1], 'base64url'));
  } catch { return {}; }
}
function reply(res, status, body) { res.statusCode = status; res.end(JSON.stringify(body)); }

const adapter = createServer((req, res) => {
  void (async () => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.apikey !== PUBLISHABLE_KEY) { reply(res, 401, { message: 'Invalid API key' }); return; }
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 16384) { reply(res, 413, { message: 'too large' }); return; } }
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url, authBase);
    const claims = claimsOf(req.headers.authorization);
    const user = Object.values(users).find(candidate => candidate.id === claims.sub);
    const path = url.pathname;

    if (path === '/auth/v1/token' && req.method === 'POST') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        const found = Object.values(users).find(candidate => candidate.email === String(body.email ?? '').toLowerCase());
        if (!found || typeof body.password !== 'string' || !body.password) { reply(res, 400, { code: 'invalid_credentials', message: 'Invalid login credentials' }); return; }
        let sessionId;
        try { sessionId = takeSession(found); } catch {
          reply(res, 429, { code: 'over_request_rate_limit', message: 'test session pool exhausted' });
          log(`${found.email} 의 시험 세션 ${SESSIONS_PER_USER}개를 모두 썼습니다. 스택을 다시 시작해 주세요.`);
          return;
        }
        reply(res, 200, issue(found, sessionId)); return;
      }
      if (grant === 'refresh_token') {
        const stored = refreshTokens.get(body.refresh_token);
        refreshTokens.delete(body.refresh_token);
        const found = Object.values(users).find(candidate => candidate.id === stored?.userId);
        if (!found) { reply(res, 400, { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' }); return; }
        reply(res, 200, issue(found, stored.sessionId)); return;
      }
      reply(res, 400, { code: 'validation_failed', message: 'unsupported grant' }); return;
    }
    if (path === '/auth/v1/recover' && req.method === 'POST') { reply(res, 200, {}); return; }
    // 서비스 공지(0065 platform_notice): 로그인 없이 apikey 만으로 부른다. 실제 Supabase 처럼
    // publishable 키를 Authorization: Bearer 로 보내면 거절한다. MOARC_STACK_NOTICE 로 화면 확인용 공지를 띄울 수 있다.
    if (path === '/rest/v1/rpc/platform_notice' && req.method === 'POST') {
      const bearer = req.headers.authorization;
      if (bearer && (bearer.startsWith('Bearer sb_') || bearer === `Bearer ${PUBLISHABLE_KEY}`)) { reply(res, 401, { code: 'PGRST301', message: 'Expected a JWT' }); return; }
      const message = process.env.MOARC_STACK_NOTICE?.trim();
      reply(res, 200, message ? { id: 1, message, tone: process.env.MOARC_STACK_NOTICE_TONE === 'info' ? 'info' : 'warning', startsAt: new Date().toISOString(), endsAt: null } : null);
      return;
    }
    if (!user) { reply(res, 401, { code: 'no_authorization', message: 'not authenticated' }); return; }
    if (path === '/auth/v1/user' && req.method === 'GET') { reply(res, 200, publicUser(user)); return; }
    if (path === '/auth/v1/logout' && req.method === 'POST') { reply(res, 204, {}); return; }
    if (path === '/auth/v1/factors' && req.method === 'POST') {
      const factor = { id: randomUUID(), factor_type: 'totp', status: 'unverified', friendly_name: body.friendly_name ?? null, created_at: now(), updated_at: now() };
      factors.set(user.id, factor);
      reply(res, 200, { id: factor.id, type: 'totp', friendly_name: factor.friendly_name, totp: { secret: 'JBSWY3DPEHPK3PXP', uri: `otpauth://totp/MOARC:${user.email}?secret=JBSWY3DPEHPK3PXP&issuer=MOARC`,
        qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="184" height="184"><rect width="184" height="184" fill="white"/><path d="M10 10h40v40H10z" fill="black"/></svg>' } });
      return;
    }
    const factorMatch = path.match(/^\/auth\/v1\/factors\/([0-9a-f-]{36})(\/challenge|\/verify)?$/);
    if (factorMatch) {
      const factor = factors.get(user.id);
      if (!factor || factor.id !== factorMatch[1]) { reply(res, 404, { code: 'mfa_factor_not_found', message: 'Factor not found' }); return; }
      if (req.method === 'DELETE' && !factorMatch[2]) { factors.delete(user.id); reply(res, 200, { id: factor.id }); return; }
      if (factorMatch[2] === '/challenge') { reply(res, 200, { id: randomUUID(), type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 }); return; }
      if (factorMatch[2] === '/verify') {
        if (body.code !== MFA_TEST_CODE) { reply(res, 422, { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' }); return; }
        factor.status = 'verified';
        mfaPending.delete(user.id);
        reply(res, 200, issue(user, claims.session_id)); return;
      }
    }
    if (path.startsWith('/rest/v1/rpc/') && req.method === 'POST') {
      const name = path.slice('/rest/v1/rpc/'.length);
      const ready = responses.get(user.id);
      const createdAt = sessionCreatedAt.get(claims.session_id);
      if (!ready || !createdAt) { reply(res, 401, { code: 'session_not_found', message: 'session not found' }); return; }
      const admin = user === users.operator;
      if (name === 'security_session_touch') {
        const at = Date.now();
        reply(res, 200, { active: true, serverNow: new Date(at).toISOString(), idleExpiresAt: new Date(at + (admin ? 15 : 30) * 60_000).toISOString(),
          absoluteExpiresAt: new Date(createdAt.getTime() + (admin ? 4 : 8) * 3_600_000).toISOString() });
        return;
      }
      const settled = result => result.error
        ? reply(res, result.error === '42501' ? 403 : 400, { code: result.error, message: 'request failed' })
        : reply(res, 200, result.value);
      if (name === 'security_session') { settled(ready.access); return; }
      if (name === 'security_profile') { settled(ready.profile); return; }
      if (name === 'platform_admin_session') {
        // 실제 함수와 같이 추가 인증 전(aal1)에는 권한 예외를 낸다.
        if (claims.aal !== 'aal2') { reply(res, 403, { code: '42501', message: 'permission denied' }); return; }
        settled(ready.platformAdmin); return;
      }
      reply(res, 404, { code: 'PGRST202', message: 'function not found' }); return;
    }
    reply(res, 404, { message: 'not found' });
  })().catch(() => { if (!res.headersSent) reply(res, 500, { message: 'adapter error' }); });
});
await new Promise(resolve => adapter.listen(AUTH_PORT, HOST, resolve));

// ---------------------------------------------------------------------------
// 4. Next.js (/api/workspace 프록시)
// ---------------------------------------------------------------------------
const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', HOST, '--port', String(APP_PORT)], {
  env: { ...process.env, SECURITY_GATEWAY_URL: `http://${HOST}:${GATEWAY_PORT}`, GATEWAY_SHARED_KEY: gatewayKey,
    NAPUM_TEST_DIST_DIR: '.next-ios-local', NEXT_PUBLIC_SUPABASE_URL: authBase,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY, NEXT_PUBLIC_SITE_URL: appBase },
  stdio: ['ignore', 'pipe', 'pipe'],
});
app.stdout.on('data', chunk => process.stdout.write(`[next] ${chunk}`));
app.stderr.on('data', chunk => process.stderr.write(`[next] ${chunk}`));

async function shutdown(code = 0) {
  for (const child of [app, gateway]) if (child.exitCode === null) child.kill('SIGTERM');
  await new Promise(resolve => adapter.close(resolve));
  await socket.stop().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
gateway.once('exit', code => { log(`게이트웨이가 종료되었습니다 (code ${code}).`); void shutdown(1); });
app.once('exit', code => { log(`Next.js 가 종료되었습니다 (code ${code}).`); void shutdown(1); });

for (let attempt = 0; attempt < 240; attempt += 1) {
  try { if ((await fetch(`${appBase}/api/health`)).ok) break; } catch { /* 기동 중 */ }
  await new Promise(resolve => setTimeout(resolve, 500));
}
// Next dev 는 첫 요청에서 라우트를 컴파일한다. 앱의 첫 업무 요청이 시간 초과되지 않게 미리 연다.
await fetch(`${appBase}/api/workspace`, { method: 'POST' }).catch(() => {});
log(`준비 완료: 앱 ${appBase} · 인증 어댑터 ${authBase}`);
log('계정 (비밀번호는 아무 값이나 입력, 시험용 어댑터가 검사하지 않음)');
log('  supplier@test.local  (주)한빛정밀 · 협력사 관리자');
log('  staff@test.local     (주)한빛정밀 · 협력사 담당자 · 추가 인증 등록 시험(인증번호 123456)');
log('  buyer@test.local     대성모빌리티(주) · 구매기업 관리자');
log('  operator@test.local  플랫폼 관리자 (앱에서는 웹 이용 안내)');
