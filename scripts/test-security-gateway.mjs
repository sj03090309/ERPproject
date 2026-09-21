import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveGoBinary } from './lib/go-binary.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const goBinary = await resolveGoBinary();
const child = spawn(goBinary, ['test', '-race', './...'], {
  cwd: join(root, 'services/security-gateway'),
  stdio: 'inherit',
});

child.once('error', (error) => {
  console.error('Go 테스트를 시작하지 못했습니다:', error.message);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
