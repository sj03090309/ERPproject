import { spawn, spawnSync } from 'node:child_process';
import { chmod, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const runtimeDir = join(root, '.napum-local');
const statePath = join(runtimeDir, 'test-server.json');
const logPath = join(runtimeDir, 'test-server.log');
const command = process.argv[2];

function localPort() {
  const value = process.env.NAPUM_TEST_SERVER_PORT?.trim() || '3000';
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
    throw new Error('NAPUM_TEST_SERVER_PORT는 1024~65535 사이의 포트여야 합니다.');
  }
  return port;
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'EPERM') return true;
    return false;
  }
}

function processCommand(pid) {
  if (process.platform === 'win32') {
    const script = `(Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}').CommandLine`;
    return spawnSync('powershell.exe', ['-NoProfile', '-Command', script], {
      encoding: 'utf8', windowsHide: true,
    }).stdout?.trim() || '';
  }
  return spawnSync('ps', ['-p', String(pid), '-o', 'command='], {
    encoding: 'utf8',
  }).stdout?.trim() || '';
}

function isOwnedServer(state) {
  return Boolean(
    state
      && Number.isInteger(state.pid)
      && state.pid > 1
      && processAlive(state.pid)
      && processCommand(state.pid).includes('scripts/run-local-stack.mjs'),
  );
}

async function readState() {
  try {
    return JSON.parse(await readFile(statePath, 'utf8'));
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') return null;
    throw new Error('로컬 테스트 서버 상태 파일을 읽을 수 없습니다.');
  }
}

async function writeState(state) {
  const temporaryPath = `${statePath}.new`;
  await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: 'utf8', mode: 0o600,
  });
  await chmod(temporaryPath, 0o600);
  await rename(temporaryPath, statePath);
}

async function sleep(milliseconds) {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function health(port, timeout = 1_000) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(timeout),
      redirect: 'error',
    });
    const payload = await response.json();
    return response.ok && payload?.status === 'ok';
  } catch {
    return false;
  }
}

async function waitUntilReady(state) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (!isOwnedServer(state)) return false;
    if (await health(state.port)) return true;
    await sleep(250);
  }
  return false;
}

async function stopOwnedServer(state) {
  if (!isOwnedServer(state)) return false;
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/pid', String(state.pid), '/t', '/f'], { windowsHide: true });
  } else {
    process.kill(-state.pid, 'SIGTERM');
  }
  for (let attempt = 0; attempt < 32 && processAlive(state.pid); attempt += 1) {
    await sleep(250);
  }
  if (processAlive(state.pid) && process.platform !== 'win32') {
    process.kill(-state.pid, 'SIGKILL');
  }
  for (let attempt = 0; attempt < 8 && processAlive(state.pid); attempt += 1) {
    await sleep(250);
  }
  return !processAlive(state.pid);
}

async function start() {
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  await chmod(runtimeDir, 0o700);
  const previous = await readState();
  if (isOwnedServer(previous)) {
    console.log(`로컬 테스트 서버가 이미 실행 중입니다: http://127.0.0.1:${previous.port}`);
    return;
  }
  if (previous) await rm(statePath, { force: true });

  const port = localPort();
  const log = await open(logPath, 'a', 0o600);
  await chmod(logPath, 0o600);
  const child = spawn(process.execPath, ['scripts/run-local-stack.mjs'], {
    cwd: root,
    detached: true,
    stdio: ['ignore', log.fd, log.fd],
    env: {
      ...process.env,
      NAPUM_LOCAL_WEB_HOST: '127.0.0.1',
      NAPUM_LOCAL_WEB_PORT: String(port),
      NAPUM_LOCAL_TEST_MFA_BYPASS: '1',
      NEXT_PUBLIC_SITE_URL: `http://127.0.0.1:${port}`,
    },
    windowsHide: true,
  });
  child.unref();
  await log.close();

  const state = { pid: child.pid, port, startedAt: new Date().toISOString() };
  await writeState(state);
  if (await waitUntilReady(state)) {
    console.log(`로컬 테스트 서버를 시작했습니다: http://127.0.0.1:${port}`);
    return;
  }
  const stillRunning = isOwnedServer(state);
  if (!stillRunning) await rm(statePath, { force: true });
  process.exitCode = 1;
  console.error(stillRunning
    ? `20초 안에 준비되지 않았습니다. 로그를 확인하세요: ${logPath}`
    : `시작하지 못했습니다. 로그를 확인하세요: ${logPath}`);
}

async function stop() {
  const state = await readState();
  if (!state) {
    console.log('실행 중인 로컬 테스트 서버가 없습니다.');
    return;
  }
  if (!isOwnedServer(state)) {
    await rm(statePath, { force: true });
    console.log('이전 로컬 테스트 서버 상태를 정리했습니다.');
    return;
  }
  if (await stopOwnedServer(state)) {
    await rm(statePath, { force: true });
    console.log('로컬 테스트 서버를 중지했습니다.');
    return;
  }
  process.exitCode = 1;
  console.error(`로컬 테스트 서버를 종료하지 못했습니다. 로그를 확인하세요: ${logPath}`);
}

async function status() {
  const state = await readState();
  if (!state || !isOwnedServer(state)) {
    console.log('로컬 테스트 서버: 중지됨');
    return;
  }
  const ready = await health(state.port, 2_000);
  console.log(`로컬 테스트 서버: 실행 중 (${ready ? '준비됨' : '준비 중 또는 장애'})`);
  console.log(`주소: http://127.0.0.1:${state.port}`);
  console.log(`로그: ${logPath}`);
}

if (command === 'start') await start();
else if (command === 'stop') await stop();
else if (command === 'status') await status();
else if (command === 'logs') console.log(`로그 파일: ${logPath}`);
else throw new Error('사용법: npm run test:server:<start|stop|status|logs>');
