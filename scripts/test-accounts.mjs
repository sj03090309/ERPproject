/**
 * 로컬 테스트 서버에서 쓸 수 있는 테스트 계정과 비밀번호를 보여준다.
 *
 *   npm run test:server:accounts
 *
 * 안전장치
 *   - 테스트 프로젝트(mjawogjncaxksgjrxput)만 대상으로 한다. 운영을 고르는 옵션 자체가 없다.
 *   - 접속 정보는 .env.migration.local 의 ERP_TEST_DATABASE_URL 하나만 읽는다(운영 값은 읽지 않는다).
 *   - 접속 대상이 고정된 테스트 프로젝트·지역·호스트와 하나라도 다르면 거부한다.
 *   - 읽기 전용 트랜잭션으로 조회만 한다. 비밀번호 해시는 꺼내지 않고 "일치 여부"만 받는다.
 *
 * 저장된 비밀번호는 bcrypt 해시라 되돌려 읽을 수 없다. 그래서 ERP_TEST_PASSWORD 로 받은 비밀번호가
 * 실제 계정과 지금도 일치하는지를 DB 안에서 대조해, 로그인 가능한 계정만 확실하게 보여준다.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { assertLocalIsolation } from './lib/local-isolation.mjs';
import { pinnedTestDatabaseUrl, TEST_REF } from './lib/test-database-url.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

const COMPANY_TYPE = { supplier: '협력사', buyer: '구매기업', financial_institution: '금융기관' };
const ROLE = { admin: '관리자', staff: '담당자' };

function redact(message) {
  return String(message).replace(/postgresql?:\/\/\S+/g, '[redacted]');
}

async function testPassword() {
  // 저장소에는 비밀번호가 없다. 환경 변수 또는 내 컴퓨터의 .env.local · .env.migration.local 에서 읽는다.
  if (process.env.ERP_TEST_PASSWORD) return process.env.ERP_TEST_PASSWORD;
  for (const name of ['.env.local', '.env.migration.local']) {
    let text;
    try { text = await readFile(join(root, name), 'utf8'); } catch { continue; }
    const line = text.split(/\r?\n/).find((entry) => entry.startsWith('ERP_TEST_PASSWORD='));
    if (line?.slice('ERP_TEST_PASSWORD='.length).trim()) return line.slice('ERP_TEST_PASSWORD='.length).trim();
  }
  throw new Error('테스트 비밀번호를 찾지 못했습니다. .env.local 에 ERP_TEST_PASSWORD=<비밀번호> 를 적어 주세요.');
}

async function testDatabaseUrl() {
  const configPath = join(root, '.env.migration.local');
  let info;
  try {
    info = await stat(configPath);
  } catch {
    throw new Error('.env.migration.local 이 없습니다. 테스트 DB 접속 정보를 먼저 준비하세요.');
  }
  // 비밀번호가 든 파일이므로 다른 사용자가 읽을 수 있으면 쓰지 않는다
  if (!info.isFile() || (info.mode & 0o077) !== 0) {
    throw new Error('.env.migration.local 은 소유자만 읽을 수 있어야 합니다 (chmod 600 .env.migration.local).');
  }

  const values = Object.fromEntries(
    (await readFile(configPath, 'utf8'))
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#') && line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]),
  );

  // 고정된 테스트 프로젝트가 아니면 한 줄도 실행하지 않는다
  return pinnedTestDatabaseUrl(values.ERP_TEST_DATABASE_URL);
}

async function main() {
  await assertLocalIsolation(root);

  const [password, url] = await Promise.all([testPassword(), testDatabaseUrl()]);
  const ca = await readFile(join(root, 'services/security-gateway/certs/supabase-prod-ca-2021.crt'), 'utf8');
  const client = new Client({
    host: url.hostname,
    port: 5432,
    database: 'postgres',
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: { ca, rejectUnauthorized: true, servername: url.hostname },
    connectionTimeoutMillis: 12_000,
    statement_timeout: 20_000,
  });

  await client.connect();
  let rows;
  try {
    // 조회만 한다. 실수로라도 쓰기가 섞이면 DB 가 거부한다.
    await client.query('begin read only');
    ({ rows } = await client.query(
      `select au.email,
              (au.encrypted_password = extensions.crypt($1, au.encrypted_password)) as password_ok,
              (au.email_confirmed_at is not null) as confirmed,
              c.name as company,
              c.company_type,
              u.role,
              coalesce(u.is_active, false) as active
         from auth.users au
         left join public.users u on u.id = au.id
         left join public.companies c on c.id = u.company_id
        where au.email like '%@erp.test'
        order by c.name nulls last, u.role, au.email`,
      [password],
    ));
    await client.query('commit');
  } finally {
    await client.end().catch(() => {});
  }

  const usable = rows.filter((row) => row.password_ok && row.confirmed && row.active && row.company);
  const broken = rows.filter((row) => !usable.includes(row));

  console.log('');
  console.log(`테스트 서버 계정 (테스트 프로젝트 ${TEST_REF})`);
  console.log('주소: http://127.0.0.1:3000  ·  먼저 npm run test:server:start 로 서버를 켜세요.');
  console.log('');

  if (usable.length === 0) {
    console.log('로그인 가능한 테스트 계정이 없습니다. 테스트 DB 에 supabase/seed.sql 을 적용했는지 확인하세요(적용할 때 set app.test_password 필요).');
  } else {
    console.table(
      usable.map((row) => ({
        아이디: row.email,
        비밀번호: password,
        회사: row.company,
        구분: COMPANY_TYPE[row.company_type] ?? row.company_type,
        역할: ROLE[row.role] ?? row.role,
      })),
    );
  }

  if (usable.some((row) => row.company_type === 'financial_institution')) {
    console.log('');
    console.log('금융기관 계정은 로그인만 됩니다. 금융기관 기능은 종료되어(0054) 안내 화면만 나옵니다.');
  }

  if (broken.length > 0) {
    console.log('');
    console.log('아래 계정은 지금 로그인할 수 없습니다:');
    for (const row of broken) {
      const reason = !row.password_ok ? '비밀번호가 ERP_TEST_PASSWORD 와 다름'
        : !row.confirmed ? '이메일 미확인'
        : !row.active ? '접근 중지됨'
        : '소속 회사 없음';
      console.log(`  - ${row.email}: ${reason}`);
    }
  }

  console.log('');
  console.log('플랫폼 관리자(본인 이메일) 계정은 직접 정한 비밀번호라 여기서 보여줄 수 없습니다.');
  console.log('잊었다면 로그인 화면의 "비밀번호를 잊으셨나요?"로 재설정하세요.');
  console.log('');
}

main().catch((error) => {
  console.error(`테스트 계정을 확인하지 못했습니다: ${redact(error instanceof Error ? error.message : error)}`);
  process.exitCode = 1;
});
