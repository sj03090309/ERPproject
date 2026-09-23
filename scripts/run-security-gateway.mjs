import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveGoBinary } from './lib/go-binary.mjs';
import { assertLocalIsolation } from './lib/local-isolation.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const serviceDir = join(root, 'services/security-gateway');
const localEnvPath = join(serviceDir, '.env.local');
const binaryPath = join(serviceDir, 'security-gateway');
const rootCertificatePath = join(serviceDir, 'certs/supabase-prod-ca-2021.crt');
const goBinary = await resolveGoBinary();

function parseEnv(raw) {
  const result = {};
  for (const line of raw.split(/\r?\n/u)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/u);
    if (match) result[match[1]] = match[2];
  }
  return result;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} 종료: ${signal ?? code}`));
    });
  });
}

const gatewayEnv = parseEnv(await readFile(localEnvPath, 'utf8'));
await assertLocalIsolation(root, gatewayEnv.SUPABASE_URL);
for (const name of ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'GATEWAY_SHARED_KEY', 'GATEWAY_DATABASE_URL']) {
  if (!gatewayEnv[name]) throw new Error(`${localEnvPath}에 ${name} 설정이 필요합니다.`);
}
if (gatewayEnv.GATEWAY_SHARED_KEY.length < 32) throw new Error('GATEWAY_SHARED_KEY는 32자 이상이어야 합니다.');

const databaseUrl = new URL(gatewayEnv.GATEWAY_DATABASE_URL);
if (databaseUrl.hostname.endsWith('.pooler.supabase.com')) {
  if (databaseUrl.searchParams.get('sslmode') !== 'verify-full') {
    throw new Error('Supabase pooler는 sslmode=verify-full이 필요합니다.');
  }
  databaseUrl.searchParams.set('sslrootcert', rootCertificatePath);
  gatewayEnv.GATEWAY_DATABASE_URL = databaseUrl.toString();
}

let buildRequired = false;
try {
  const [binary, source, module] = await Promise.all([
    stat(binaryPath),
    stat(join(serviceDir, 'main.go')),
    stat(join(serviceDir, 'go.mod')),
  ]);
  buildRequired = binary.mtimeMs < Math.max(source.mtimeMs, module.mtimeMs);
} catch {
  buildRequired = true;
}
if (buildRequired) {
  console.log('Go 보안 게이트웨이를 빌드합니다.');
  await run(goBinary, ['build', '-trimpath', '-o', binaryPath, '.'], { cwd: serviceDir });
}

const inheritedTlsEnvironment = {};
for (const name of ['SSL_CERT_FILE', 'SSL_CERT_DIR']) {
  if (process.env[name]) inheritedTlsEnvironment[name] = process.env[name];
}

const child = spawn(binaryPath, [], {
  cwd: serviceDir,
  env: {
    PATH: process.env.PATH,
    ...inheritedTlsEnvironment,
    ...gatewayEnv,
    ...(process.env.NAPUM_LOCAL_TEST_MFA_BYPASS === '1'
      && gatewayEnv.SUPABASE_URL === 'https://mjawogjncaxksgjrxput.supabase.co'
      ? { NAPUM_LOCAL_TEST_MFA_BYPASS: '1' }
      : {}),
  },
  stdio: 'inherit',
});

const stop = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.once('SIGINT', () => stop('SIGINT'));
process.once('SIGTERM', () => stop('SIGTERM'));
child.once('error', (error) => {
  console.error('게이트웨이를 시작하지 못했습니다:', error.message);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
