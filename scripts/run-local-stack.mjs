import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalIsolation } from './lib/local-isolation.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
await assertLocalIsolation(root);
const webArgs = [join(root, 'node_modules/next/dist/bin/next'), 'dev'];
const localHost = process.env.NAPUM_LOCAL_WEB_HOST?.trim();
const localPort = process.env.NAPUM_LOCAL_WEB_PORT?.trim();

if (localHost) webArgs.push('--hostname', localHost);
if (localPort) {
  const port = Number(localPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
    throw new Error('NAPUM_LOCAL_WEB_PORT는 1024~65535 사이의 포트여야 합니다.');
  }
  webArgs.push('--port', String(port));
}

const processes = [
  spawn(process.execPath, ['scripts/run-security-gateway.mjs'], { cwd: root, stdio: 'inherit' }),
  spawn(process.execPath, webArgs, { cwd: root, stdio: 'inherit' }),
];

let stopping = false;
function stop(signal = 'SIGTERM') {
  if (stopping) return;
  stopping = true;
  for (const child of processes) if (!child.killed) child.kill(signal);
}

for (const child of processes) {
  child.once('error', (error) => {
    console.error('로컬 서비스를 시작하지 못했습니다:', error.message);
    process.exitCode = 1;
    stop();
  });
  child.once('exit', (code, signal) => {
    if (!stopping) {
      process.exitCode = code ?? (signal ? 1 : 0);
      stop();
    }
  });
}
process.once('SIGINT', () => stop('SIGINT'));
process.once('SIGTERM', () => stop('SIGTERM'));
