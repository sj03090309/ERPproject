// iOS 앱 빌드 설정(xcconfig)을 만든다. 비밀값은 다루지 않는다.
//
// 앱에 들어가는 값은 웹 브라우저 번들에도 공개되는 세 가지뿐이다.
//   - Supabase 프로젝트 주소, publishable key, 서비스 사이트 주소
// service_role / sb_secret_ 키, 게이트웨이 공유키, DB 비밀번호는 읽지도 쓰지도 않는다.
//
// 사용법:
//   npm run ios:configure                 # Debug = 로컬 iOS 스택(외부 접속 없음)
//   npm run ios:configure -- test-server  # Debug = 로컬 테스트 서버(127.0.0.1) + 테스트 Supabase
// Release 는 항상 운영 값(.vercel/.env.production.local 또는 MOARC_PRODUCTION_* 환경변수)으로 만든다.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_SUPABASE_ORIGIN } from '../lib/security/local-test-server.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'ios/Config/Generated');
const target = process.argv[2] ?? 'local-stack';
if (!['local-stack', 'test-server'].includes(target)) {
  throw new Error('사용법: npm run ios:configure -- [local-stack|test-server]');
}

async function readDotenv(path) {
  const text = await readFile(join(root, path), 'utf8').catch(() => null);
  if (text === null) return null;
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[match[1]] = value;
  }
  return values;
}

/** 브라우저에 공개되는 키만 허용한다. 서버 전용 키가 섞여 들어오면 즉시 중단한다. */
function assertPublishableKey(key, label) {
  if (!key) throw new Error(`${label}: publishable key 가 없습니다.`);
  if (/^sb_secret_/.test(key)) throw new Error(`${label}: 서버 전용 키(sb_secret_)는 앱에 넣을 수 없습니다.`);
  const parts = key.split('.');
  if (parts.length === 3) {
    let role;
    try { role = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role; } catch { role = undefined; }
    if (role !== 'anon') throw new Error(`${label}: anon 이 아닌 JWT 키는 앱에 넣을 수 없습니다.`);
  }
  if (/[\s"'\\$]/.test(key)) throw new Error(`${label}: publishable key 형식이 올바르지 않습니다.`);
}

function origin(value, label, { allowLoopbackHttp }) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${label}: 주소 형식이 올바르지 않습니다.`); }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error(`${label}: 경로나 계정 정보 없이 origin 만 지정해 주세요.`);
  }
  if (url.protocol !== 'https:' && !(allowLoopbackHttp && loopback && url.protocol === 'http:')) {
    throw new Error(`${label}: HTTPS 주소만 사용할 수 있습니다.`);
  }
  return url.origin;
}

// xcconfig 는 `//` 뒤를 주석으로 읽는다. 빈 변수 `$()` 로 끊어 적는다.
const xcconfigValue = value => value.replaceAll('//', '/$()/');
function xcconfig(values) {
  return [
    '// npm run ios:configure 가 생성한 파일입니다. 직접 수정하지 마세요. (Git 제외)',
    ...Object.entries(values).map(([key, value]) => `${key} = ${xcconfigValue(value)}`),
    '',
  ].join('\n');
}

let debug;
if (target === 'local-stack') {
  debug = { environment: 'local-stack', supabase: 'http://127.0.0.1:55329', key: 'test-publishable-key', site: `http://127.0.0.1:${process.env.MOARC_IOS_STACK_PORT ?? 3109}` };
} else {
  const local = await readDotenv('.env.local');
  if (!local) throw new Error('.env.local 이 없습니다. 테스트 Supabase 설정을 먼저 구성해 주세요.');
  const supabase = origin(local.NEXT_PUBLIC_SUPABASE_URL ?? '', '테스트 Supabase', { allowLoopbackHttp: false });
  // 로컬 테스트 서버와 같은 조건: 고정된 테스트 프로젝트가 아니면 Debug 설정을 만들지 않는다.
  if (supabase !== TEST_SUPABASE_ORIGIN) throw new Error('.env.local 의 Supabase 가 테스트 프로젝트가 아닙니다. Debug 앱은 테스트 프로젝트만 사용할 수 있습니다.');
  assertPublishableKey(local.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, '테스트 Supabase');
  debug = { environment: 'test-server', supabase, key: local.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, site: `http://127.0.0.1:${process.env.NAPUM_TEST_SERVER_PORT ?? 3000}` };
}

await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, 'Debug.xcconfig'), xcconfig({
  MOARC_ENVIRONMENT: debug.environment,
  MOARC_SUPABASE_URL: debug.supabase,
  MOARC_SUPABASE_PUBLISHABLE_KEY: debug.key,
  MOARC_SITE_URL: debug.site,
}));
process.stdout.write(`Debug  → ${debug.environment} (${debug.site}, ${debug.supabase})\n`);

const production = await readDotenv('.vercel/.env.production.local') ?? {};
const releaseValues = {
  site: process.env.MOARC_PRODUCTION_SITE_URL ?? production.NEXT_PUBLIC_SITE_URL,
  supabase: process.env.MOARC_PRODUCTION_SUPABASE_URL ?? production.NEXT_PUBLIC_SUPABASE_URL,
  key: process.env.MOARC_PRODUCTION_SUPABASE_PUBLISHABLE_KEY ?? production.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
};
if (releaseValues.site && releaseValues.supabase && releaseValues.key) {
  const site = origin(releaseValues.site, '운영 사이트', { allowLoopbackHttp: false });
  const supabase = origin(releaseValues.supabase, '운영 Supabase', { allowLoopbackHttp: false });
  if (supabase === TEST_SUPABASE_ORIGIN) throw new Error('운영 설정에 테스트 Supabase 가 지정되어 있습니다.');
  assertPublishableKey(releaseValues.key, '운영 Supabase');
  await writeFile(join(outDir, 'Release.xcconfig'), xcconfig({
    MOARC_ENVIRONMENT: 'production',
    MOARC_SUPABASE_URL: supabase,
    MOARC_SUPABASE_PUBLISHABLE_KEY: releaseValues.key,
    MOARC_SITE_URL: site,
  }));
  process.stdout.write(`Release → production (${site}, ${supabase})\n`);
} else {
  process.stdout.write('Release → 운영 값이 없어 만들지 않았습니다. `vercel env pull` 또는 MOARC_PRODUCTION_* 환경변수를 지정해 주세요.\n');
}
