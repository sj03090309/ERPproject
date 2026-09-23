import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalIsolation } from './lib/local-isolation.mjs';
import { resolveGoBinary } from './lib/go-binary.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const action = process.argv[2];
if (action !== 'check' && action !== 'apply') {
  throw new Error('사용법: npm run test:server:mfa:<check|apply>');
}
await assertLocalIsolation(root);
const go = await resolveGoBinary();
const child = spawn(go, ['run', './cmd/migrate-platform-admin', '-phase', `test-mfa-${action}`], {
  cwd: join(root, 'services/security-gateway'),
  stdio: 'inherit',
});
const code = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', (exitCode) => resolve(exitCode ?? 1));
});
process.exitCode = code;
